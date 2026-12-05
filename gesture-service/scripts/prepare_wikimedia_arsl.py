"""
Download Armenian Sign Language (ArSL) videos from Wikimedia Commons
(Category:Videos_of_Armenian_Sign_Language), extract 54 MediaPipe Holistic
landmarks matching the live web pipeline, apply SPOTER normalization + raw-space
augmentations, and build ready-to-train `.pt` datasets and `label_map.json`.

Usage examples (run from `gesture-service/`):

  # 1. Recommended: enrich the 115 core Armenian classes with real ArSL videos + Slovo
  ./venv/bin/python scripts/prepare_wikimedia_arsl.py --vocab core --output_dir data/arsl_core

  # 2. Expand vocabulary: keep 115 core classes (0..114) + add all Wikimedia ArSL words
  ./venv/bin/python scripts/prepare_wikimedia_arsl.py --vocab extended --output_dir data/arsl_extended

  # 3. Quick smoke test on first 15 matching videos
  ./venv/bin/python scripts/prepare_wikimedia_arsl.py --vocab core --max_videos 15 --output_dir data/arsl_smoke
"""

from __future__ import annotations

import argparse
import hashlib
import json
import logging
import os
import random
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Dict, List, Optional, Tuple

# Ensure writable Matplotlib cache directory and quiet LiteRT C++ logs before importing mediapipe
os.environ.setdefault("MPLCONFIGDIR", "/tmp/matplotlib-signum")
os.environ.setdefault("GLOG_minloglevel", "2")
os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")

import cv2
import mediapipe as mp
import torch
from mediapipe.tasks import python as mp_python
from mediapipe.tasks.python import vision as mp_vision

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from spoter.augmentations import augment_raw_spoter_tensor, trim_idle_frames
from spoter.label_map import RUSSIAN_TO_ARMENIAN_CORE, GlossLabelMap
from spoter.normalization import normalize_spoter_tensor
from spoter.preprocessing import frames_to_spoter_tensor

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("prepare_wikimedia_arsl")

WIKIMEDIA_API = "https://commons.wikimedia.org/w/api.php"
WIKIMEDIA_CATEGORY = "Category:Videos_of_Armenian_Sign_Language"
USER_AGENT = (
    "SIGNUM-ArSL-Trainer/1.0 (https://github.com/signum; educational sign language research)"
)

HOLISTIC_TASK_URL = (
    "https://storage.googleapis.com/mediapipe-models/"
    "holistic_landmarker/holistic_landmarker/float16/latest/holistic_landmarker.task"
)

# Map numeric Wikimedia video titles to canonical hy-AM glosses in label_map.py
NUMERIC_GLOSS_MAP: Dict[str, str] = {
    "1": "ՄԵԿ",
    "2": "ԵՐԿՈՒ",
    "3": "ԵՐԵՔ",
    "4": "ՉՈՐՍ",
    "5": "ՀԻՆԳ",
    "6": "ՎԵՑ",
    "7": "ՅՈԹ",
    "8": "ՈՒԹ",
    "9": "ԻՆՆԸ",
    "10": "ՏԱՍԸ",
    "100": "ՀԱՐՅՈՒՐ",
    "1000": "ՀԱԶԱՐ",
}

# Exact lexical synonyms mapping Wikimedia ArSL dictionary entries to canonical core glosses
CORE_SYNONYM_MAP: Dict[str, str] = {
    "ԻՆԸ": "ԻՆՆԸ",
    "ՏԱՍ": "ՏԱՍԸ",
    "ՊԱՏՈՒՀԱՆ": "ԼՈՒՍԱՄՈՒՏ",
    "ԱՎՏՈՄԵՔԵՆԱ": "ՄԵՔԵՆԱ",
    "ԲԱՐԵՎԵԼ": "ԲԱՐԵՎ",
    "ՇՆՈՐՀԱԿԱԼ ԵՄ": "ՇՆՈՐՀԱԿԱԼՈՒԹՅՈՒՆ",
    "ՆԵՐՈՂՈՒԹՅՈՒՆ ԽՆԴՐԵԼ": "ՆԵՐՈՂՈՒԹՅՈՒՆ",
    "ԳՈՒՄԱՐ": "ՓՈՂ",
}


def canonicalize_armenian_gloss(raw_title: str) -> Optional[str]:
    """
    Extract and normalize the Armenian gloss from a Wikimedia Commons filename.
    Follows KAN-43 canonical reformed Eastern Armenian (hy-AM) uppercase format:
    - Converts `և` -> `ԵՎ` (Python's `.upper()` produces classical `ԵՒ`).
    - Maps core numbers (`1` -> `ՄԵԿ`, etc.).
    - Removes parenthetical disambiguations (`աղմուկ (գոռգոռոց)` -> `ԱՂՄՈՒԿ`).
    """
    s = re.sub(r"^File:Armenian Sign Language \(ArSL\)\s*-\s*", "", raw_title, flags=re.I)
    s = re.sub(r"\.(webm|mp4|ogv|mkv)$", "", s, flags=re.I).strip()
    if not s:
        return None

    parts = [p.strip() for p in s.split(" - ")]
    hy_raw = parts[0]

    # Remove parenthetical notes like "(գոռգոռոց)" or "(1)"
    hy_clean = re.sub(r"\s*\(.*?\)", "", hy_raw).strip()
    # Strip Armenian and ASCII punctuation
    hy_clean = re.sub(r"[՞՜՛։?!.,;:«»\"']", "", hy_clean).strip()
    hy_clean = re.sub(r"\s+", " ", hy_clean)

    if not hy_clean:
        return None

    if hy_clean in NUMERIC_GLOSS_MAP:
        return NUMERIC_GLOSS_MAP[hy_clean]

    # Skip unmapped pure multi-digit numbers unless explicitly desired
    if hy_clean.isdigit():
        return None

    # Convert Armenian ligature `և` to `եվ` before uppercasing for hy-AM canonical orthography
    canonical = hy_clean.replace("և", "եվ").upper()
    canonical = CORE_SYNONYM_MAP.get(canonical, canonical)
    return canonical


def _http_get_json(url: str, retries: int = 4) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    for attempt in range(retries):
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception as exc:
            if attempt + 1 == retries:
                raise
            wait_s = 1.5 * (2**attempt)
            logger.warning("HTTP request failed (%s), retrying in %.1fs...", exc, wait_s)
            time.sleep(wait_s)
    return {}


def _download_file(url: str, dest: Path, retries: int = 6) -> bool:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 0:
        return True

    tmp_path = dest.with_suffix(dest.suffix + ".part")
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    for attempt in range(retries):
        try:
            time.sleep(0.12)
            with urllib.request.urlopen(req, timeout=60) as resp:
                data = resp.read()
            if not data:
                raise ValueError("Empty response body")
            tmp_path.write_bytes(data)
            tmp_path.replace(dest)
            return True
        except urllib.error.HTTPError as exc:
            if attempt + 1 == retries:
                logger.error("Failed to download %s: %s", url, exc)
                if tmp_path.exists():
                    tmp_path.unlink(missing_ok=True)
                return False
            retry_after = exc.headers.get("Retry-After") if exc.headers else None
            if exc.code == 429:
                wait_s = (
                    float(retry_after)
                    if (retry_after and retry_after.isdigit())
                    else (4.0 * (attempt + 1))
                )
            else:
                wait_s = 1.5 * (2**attempt)
            time.sleep(min(wait_s, 30.0))
        except Exception as exc:
            if attempt + 1 == retries:
                logger.error("Failed to download %s: %s", url, exc)
                if tmp_path.exists():
                    tmp_path.unlink(missing_ok=True)
                return False
            time.sleep(1.5 * (2**attempt))
    return False


def ensure_holistic_model(model_path: Path) -> Path:
    """Ensure the MediaPipe HolisticLandmarker `.task` bundle is downloaded locally."""
    if model_path.exists() and model_path.stat().st_size > 1_000_000:
        return model_path
    logger.info("Downloading MediaPipe HolisticLandmarker task model to %s ...", model_path)
    ok = _download_file(HOLISTIC_TASK_URL, model_path)
    if not ok:
        raise RuntimeError(f"Could not download HolisticLandmarker model from {HOLISTIC_TASK_URL}")
    return model_path


def fetch_wikimedia_video_entries(cache_json: Optional[Path] = None) -> List[dict]:
    """
    Fetch all file titles and direct video URLs from Category:Videos_of_Armenian_Sign_Language.
    Caches the catalog JSON locally so subsequent runs don't re-query MediaWiki.
    """
    if cache_json and cache_json.exists():
        logger.info("Loading cached Wikimedia ArSL catalog from %s", cache_json)
        return json.loads(cache_json.read_text(encoding="utf-8"))

    logger.info("Querying Wikimedia Commons category: %s ...", WIKIMEDIA_CATEGORY)
    titles: List[str] = []
    cmcontinue: Optional[str] = None

    while True:
        params = {
            "action": "query",
            "list": "categorymembers",
            "cmtitle": WIKIMEDIA_CATEGORY,
            "cmtype": "file",
            "cmlimit": "500",
            "format": "json",
        }
        if cmcontinue:
            params["cmcontinue"] = cmcontinue
        data = _http_get_json(f"{WIKIMEDIA_API}?{urllib.parse.urlencode(params)}")
        for member in data.get("query", {}).get("categorymembers", []):
            if member.get("ns") == 6 and "title" in member:
                titles.append(member["title"])
        if "continue" in data and "cmcontinue" in data["continue"]:
            cmcontinue = data["continue"]["cmcontinue"]
        else:
            break

    logger.info("Found %d video files in Wikimedia Commons. Resolving URLs...", len(titles))

    entries: List[dict] = []
    batch_size = 50
    for i in range(0, len(titles), batch_size):
        batch = titles[i : i + batch_size]
        params = {
            "action": "query",
            "titles": "|".join(batch),
            "prop": "videoinfo",
            "viprop": "url|size|derivatives",
            "format": "json",
        }
        data = _http_get_json(f"{WIKIMEDIA_API}?{urllib.parse.urlencode(params)}")
        pages = data.get("query", {}).get("pages", {})
        for page in pages.values():
            title = page.get("title", "")
            info_list = page.get("videoinfo") or page.get("imageinfo") or []
            if not title or not info_list:
                continue
            info = info_list[0]
            url = info.get("url")
            if not url:
                continue

            # Prefer 360p/480p WebM/MP4 transcode (~15x smaller, MediaPipe resizes to 256x256)
            best_deriv_url = None
            best_height = 99999
            for deriv in info.get("derivatives", []):
                dtype = str(deriv.get("type", "")).lower()
                dsrc = deriv.get("src")
                h = int(deriv.get("height") or 0)
                if dsrc and ("webm" in dtype or "mp4" in dtype) and 320 <= h <= 540:
                    if h < best_height:
                        best_height = h
                        best_deriv_url = dsrc

            gloss = canonicalize_armenian_gloss(title)
            if not gloss:
                continue
            entries.append(
                {
                    "title": title,
                    "gloss": gloss,
                    "url": best_deriv_url or url,
                    "size": info.get("size", 0),
                }
            )

    entries.sort(key=lambda x: (x["gloss"], x["title"]))
    if cache_json:
        cache_json.parent.mkdir(parents=True, exist_ok=True)
        cache_json.write_text(json.dumps(entries, ensure_ascii=False, indent=2), encoding="utf-8")
        logger.info("Cached %d resolved Wikimedia video entries to %s", len(entries), cache_json)

    return entries


def _safe_stem(title: str) -> str:
    digest = hashlib.sha1(title.encode("utf-8")).hexdigest()[:10]
    ext_match = re.search(r"\.(webm|mp4|ogv|mkv)$", title, flags=re.I)
    ext = ext_match.group(0).lower() if ext_match else ".webm"
    return f"arsl_{digest}{ext}"


def extract_video_raw_spoter_tensor(
    video_path: Path,
    landmarker: mp_vision.HolisticLandmarker,
    start_ts_ms: int,
    target_fps: float = 25.0,
    max_frames: int = 90,
) -> Tuple[Optional[torch.Tensor], int]:
    """
    Decode a video and run MediaPipe HolisticLandmarker in VIDEO mode (matching
    `web/lib/useHolisticLandmarks.ts`) to produce a raw (T, 54, 2) tensor.
    Uses monotonically increasing `start_ts_ms` (+5000ms gap between videos) so a
    single HolisticLandmarker instance can be reused without re-loading LiteRT weights.
    """
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        logger.warning("OpenCV could not open video: %s", video_path)
        return None, start_ts_ms

    src_fps = cap.get(cv2.CAP_PROP_FPS)
    if not src_fps or src_fps <= 1.0 or src_fps > 120.0:
        src_fps = 25.0

    frame_step = max(1, int(round(src_fps / target_fps)))
    effective_fps = src_fps / frame_step

    frames_data: List[dict] = []
    frame_idx = 0
    sampled_idx = 0
    last_ts_ms = start_ts_ms

    try:
        while len(frames_data) < max_frames:
            ok, bgr = cap.read()
            if not ok:
                break

            if frame_idx % frame_step != 0:
                frame_idx += 1
                continue

            ts_ms = start_ts_ms + int(round((sampled_idx * 1000.0) / effective_fps))
            if ts_ms <= last_ts_ms:
                ts_ms = last_ts_ms + 1
            last_ts_ms = ts_ms

            rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
            mp_img = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
            result = landmarker.detect_for_video(mp_img, ts_ms)

            left_hand = (
                [{"x": float(p.x), "y": float(p.y)} for p in result.left_hand_landmarks]
                if result.left_hand_landmarks and len(result.left_hand_landmarks) == 21
                else None
            )
            right_hand = (
                [{"x": float(p.x), "y": float(p.y)} for p in result.right_hand_landmarks]
                if result.right_hand_landmarks and len(result.right_hand_landmarks) == 21
                else None
            )
            pose = (
                [{"x": float(p.x), "y": float(p.y)} for p in result.pose_landmarks]
                if result.pose_landmarks and len(result.pose_landmarks) >= 17
                else None
            )

            if pose is not None or left_hand is not None or right_hand is not None:
                frames_data.append(
                    {
                        "left_hand": left_hand,
                        "right_hand": right_hand,
                        "pose": pose,
                    }
                )

            sampled_idx += 1
            frame_idx += 1
    finally:
        cap.release()

    next_ts_ms = last_ts_ms + 5000  # 5-second gap resets cross-video temporal state

    if len(frames_data) < 5:
        return None, next_ts_ms

    raw_tensor = frames_to_spoter_tensor(frames_data)  # (T, 54, 2)
    raw_tensor = trim_idle_frames(raw_tensor, min_frames=8)

    # Require at least a few frames with visible hands
    hands = raw_tensor[:, :42, :]
    hand_frames = int(((hands.abs().sum(dim=(1, 2))) > 1e-4).sum().item())
    if hand_frames < 3:
        return None, next_ts_ms

    return raw_tensor, next_ts_ms


def build_target_label_map(
    vocab_mode: str,
    entries: List[dict],
    base_core_map_path: Path,
    min_gloss_videos: int = 1,
) -> GlossLabelMap:
    """
    Construct the target GlossLabelMap:
    - `core`: Uses existing `data/core/label_map.json` (or `RUSSIAN_TO_ARMENIAN_CORE`).
    - `extended`: Preserves `core` indices 0..K-1, then appends new Wikimedia ArSL glosses.
    - `wikimedia_only`: Builds label map solely from Wikimedia ArSL glosses.
    """
    gloss_counts: Dict[str, int] = defaultdict(int)
    for e in entries:
        gloss_counts[e["gloss"]] += 1

    eligible_wiki_glosses = sorted(g for g, cnt in gloss_counts.items() if cnt >= min_gloss_videos)

    if vocab_mode in ("core", "extended"):
        if base_core_map_path.exists():
            base_map = GlossLabelMap.load(base_core_map_path)
            idx_to_gloss = dict(base_map.idx_to_gloss)
            ru_to_idx = dict(base_map.russian_to_idx)
        else:
            core_glosses = sorted(set(RUSSIAN_TO_ARMENIAN_CORE.values()))
            idx_to_gloss = {i: g for i, g in enumerate(core_glosses)}
            gloss_to_i = {g: i for i, g in idx_to_gloss.items()}
            ru_to_idx = {ru: gloss_to_i[arm] for ru, arm in RUSSIAN_TO_ARMENIAN_CORE.items()}

        if vocab_mode == "extended":
            existing = set(idx_to_gloss.values())
            next_idx = max(idx_to_gloss.keys(), default=-1) + 1
            for g in eligible_wiki_glosses:
                if g not in existing:
                    idx_to_gloss[next_idx] = g
                    existing.add(g)
                    next_idx += 1

        return GlossLabelMap(idx_to_gloss=idx_to_gloss, russian_to_idx=ru_to_idx)

    if vocab_mode == "wikimedia_only":
        idx_to_gloss = {i: g for i, g in enumerate(eligible_wiki_glosses)}
        gloss_to_i = {g: i for i, g in idx_to_gloss.items()}
        ru_to_idx = {
            ru: gloss_to_i[arm] for ru, arm in RUSSIAN_TO_ARMENIAN_CORE.items() if arm in gloss_to_i
        }
        return GlossLabelMap(idx_to_gloss=idx_to_gloss, russian_to_idx=ru_to_idx)

    raise ValueError(f"Unsupported vocab_mode: {vocab_mode}")


def _remap_slovo_split(
    pt_path: Path,
    source_map_path: Path,
    target_map: GlossLabelMap,
) -> List[Tuple[torch.Tensor, int]]:
    """Load an existing `.pt` dataset and remap its label indices by Armenian gloss string."""
    if not pt_path.exists() or not source_map_path.exists():
        return []
    src_map = GlossLabelMap.load(source_map_path)
    samples: List[Tuple[torch.Tensor, int]] = torch.load(pt_path, weights_only=False)
    remapped: List[Tuple[torch.Tensor, int]] = []
    for tensor, old_idx in samples:
        gloss = src_map.decode(int(old_idx))
        if gloss in target_map.gloss_to_idx:
            remapped.append((tensor, target_map.encode(gloss)))
    return remapped


def _to_flattened_normalized(raw_tensor: torch.Tensor) -> torch.Tensor:
    norm = normalize_spoter_tensor(raw_tensor)
    return norm.view(norm.shape[0], -1).contiguous()


def _extract_worker_chunk(
    chunk: List[Tuple[str, str, str]],
    model_asset_str: str,
    target_fps: float,
) -> List[Tuple[str, bool]]:
    """
    Worker process: initializes one HolisticLandmarker and extracts raw (T, 54, 2)
    landmark tensors for its assigned slice of downloaded videos.
    Returns list of (raw_pt_path_str, success_bool).
    """
    os.environ.setdefault("MPLCONFIGDIR", "/tmp/matplotlib-signum")
    os.environ.setdefault("GLOG_minloglevel", "2")
    os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")

    options = mp_vision.HolisticLandmarkerOptions(
        base_options=mp_python.BaseOptions(model_asset_path=model_asset_str),
        running_mode=mp_vision.RunningMode.VIDEO,
    )
    results: List[Tuple[str, bool]] = []
    current_ts_ms = 0

    with mp_vision.HolisticLandmarker.create_from_options(options) as landmarker:
        for video_path_str, raw_pt_path_str, _gloss in chunk:
            raw_pt = Path(raw_pt_path_str)
            if raw_pt.exists():
                results.append((raw_pt_path_str, True))
                continue
            raw_tensor, current_ts_ms = extract_video_raw_spoter_tensor(
                video_path=Path(video_path_str),
                landmarker=landmarker,
                start_ts_ms=current_ts_ms,
                target_fps=target_fps,
            )
            if raw_tensor is None:
                results.append((raw_pt_path_str, False))
            else:
                torch.save(raw_tensor, raw_pt)
                results.append((raw_pt_path_str, True))

    return results


def run_pipeline(args: argparse.Namespace) -> None:
    rng = random.Random(args.seed)
    cache_root = Path(args.cache_dir)
    videos_dir = cache_root / "videos"
    raw_lm_dir = cache_root / "raw_landmarks"
    videos_dir.mkdir(parents=True, exist_ok=True)
    raw_lm_dir.mkdir(parents=True, exist_ok=True)

    model_asset = ensure_holistic_model(cache_root / "holistic_landmarker.task")
    catalog_path = cache_root / "catalog.json"
    if args.refresh_catalog and catalog_path.exists():
        catalog_path.unlink()
    all_entries = fetch_wikimedia_video_entries(cache_json=catalog_path)

    base_core_map_path = Path(args.base_core_label_map)
    label_map = build_target_label_map(
        vocab_mode=args.vocab,
        entries=all_entries,
        base_core_map_path=base_core_map_path,
        min_gloss_videos=args.min_gloss_videos,
    )
    logger.info("Target label map (%s): %d classes.", args.vocab, label_map.num_classes)

    selected_entries = [e for e in all_entries if e["gloss"] in label_map.gloss_to_idx]
    if args.max_videos is not None:
        selected_entries = selected_entries[: args.max_videos]

    logger.info(
        "Selected %d Wikimedia ArSL videos matching target vocabulary.", len(selected_entries)
    )

    # 1. Resolve file paths and download missing videos concurrently
    tasks_meta: List[Tuple[dict, Path, Path]] = []
    to_download: List[Tuple[str, Path]] = []
    for entry in selected_entries:
        stem = _safe_stem(entry["title"])
        video_path = videos_dir / stem
        raw_pt_path = raw_lm_dir / f"{Path(stem).stem}.pt"
        tasks_meta.append((entry, video_path, raw_pt_path))
        if not raw_pt_path.exists() and (not video_path.exists() or video_path.stat().st_size == 0):
            to_download.append((entry["url"], video_path))

    if to_download:
        logger.info(
            "Downloading %d uncached Wikimedia ArSL videos (%d threads)...",
            len(to_download),
            args.download_threads,
        )
        dl_done = 0
        dl_ok = 0
        with ThreadPoolExecutor(max_workers=args.download_threads) as pool:
            futs = [pool.submit(_download_file, url, vpath) for url, vpath in to_download]
            for fut in as_completed(futs):
                dl_done += 1
                if fut.result():
                    dl_ok += 1
                if dl_done % 100 == 0 or dl_done == len(to_download):
                    logger.info("Downloaded %d/%d videos (%d ok)", dl_done, len(to_download), dl_ok)

    # 2. Extract MediaPipe Holistic landmarks (parallel across worker processes if needed)
    to_extract: List[Tuple[str, str, str]] = []
    for entry, video_path, raw_pt_path in tasks_meta:
        if not raw_pt_path.exists() and video_path.exists() and video_path.stat().st_size > 0:
            to_extract.append((str(video_path), str(raw_pt_path), entry["gloss"]))

    if to_extract:
        num_workers = max(1, min(args.workers, len(to_extract)))
        logger.info(
            "Extracting MediaPipe Holistic landmarks for %d videos using %d worker(s)...",
            len(to_extract),
            num_workers,
        )
        if num_workers == 1:
            _extract_worker_chunk(to_extract, str(model_asset), args.target_fps)
        else:
            # Split into balanced contiguous chunks so each worker loads HolisticLandmarker once
            chunks: List[List[Tuple[str, str, str]]] = [[] for _ in range(num_workers)]
            for i, item in enumerate(to_extract):
                chunks[i % num_workers].append(item)
            done_chunks = 0
            with ProcessPoolExecutor(max_workers=num_workers) as pool:
                extract_futs = [
                    pool.submit(_extract_worker_chunk, chunk, str(model_asset), args.target_fps)
                    for chunk in chunks
                    if chunk
                ]
                for extract_fut in as_completed(extract_futs):
                    res = extract_fut.result()
                    done_chunks += 1
                    ok_cnt = sum(1 for _, ok in res if ok)
                    logger.info(
                        "Worker %d/%d finished (%d/%d valid videos in chunk).",
                        done_chunks,
                        len(extract_futs),
                        ok_cnt,
                        len(res),
                    )

    # 3. Collect all cached raw tensors by gloss
    raw_by_gloss: Dict[str, List[torch.Tensor]] = defaultdict(list)
    extracted_count = 0
    skipped_count = 0
    for entry, _video_path, raw_pt_path in tasks_meta:
        if raw_pt_path.exists():
            raw_tensor = torch.load(raw_pt_path, weights_only=False)
            raw_by_gloss[entry["gloss"]].append(raw_tensor)
            extracted_count += 1
        else:
            skipped_count += 1

    logger.info(
        "Landmark collection complete: %d valid videos, %d skipped.",
        extracted_count,
        skipped_count,
    )

    # Build ArSL train and (leak-free) validation splits
    arsl_train: List[Tuple[torch.Tensor, int]] = []
    arsl_val: List[Tuple[torch.Tensor, int]] = []

    for gloss, clip_list in sorted(raw_by_gloss.items()):
        label_idx = label_map.encode(gloss)
        if len(clip_list) >= 2:
            # Hold out the last distinct video unaugmented for validation (zero data leakage)
            val_clip = clip_list[-1]
            arsl_val.append((_to_flattened_normalized(val_clip), label_idx))
            train_clips = clip_list[:-1]
        else:
            train_clips = clip_list

        for raw_clip in train_clips:
            # Original normalized clip (oversampled by arsl_repeat)
            base_norm = _to_flattened_normalized(raw_clip)
            for _ in range(max(1, args.arsl_repeat)):
                arsl_train.append((base_norm.clone(), label_idx))

            # Pre-normalization synthetic camera/speed variations
            for _ in range(args.aug_copies):
                aug_raw = augment_raw_spoter_tensor(raw_clip, rng=rng)
                arsl_train.append((_to_flattened_normalized(aug_raw), label_idx))

    logger.info(
        "Built ArSL samples: %d train (from %d unique glosses), %d held-out multi-video ArSL val.",
        len(arsl_train),
        len(raw_by_gloss),
        len(arsl_val),
    )

    # Optionally merge Slovo samples for shared classes
    slovo_train: List[Tuple[torch.Tensor, int]] = []
    slovo_val: List[Tuple[torch.Tensor, int]] = []
    if not args.no_merge_slovo:
        slovo_dir = Path(args.slovo_dir)
        slovo_train = _remap_slovo_split(
            slovo_dir / "train.pt", slovo_dir / "label_map.json", label_map
        )
        slovo_val = _remap_slovo_split(
            slovo_dir / "test.pt", slovo_dir / "label_map.json", label_map
        )
        logger.info(
            "Merged Slovo samples from %s: %d train, %d test.",
            slovo_dir,
            len(slovo_train),
            len(slovo_val),
        )

    combined_train = slovo_train + arsl_train
    rng.shuffle(combined_train)
    combined_test = slovo_val + arsl_val

    # Fallback validation set when running wikimedia_only with mostly single-video classes
    if len(combined_test) == 0 and len(raw_by_gloss) > 0:
        logger.info(
            "No multi-video or Slovo test split available; creating clean unaugmented ArSL eval set."
        )
        for gloss, clip_list in sorted(raw_by_gloss.items()):
            combined_test.append((_to_flattened_normalized(clip_list[0]), label_map.encode(gloss)))

    out_dir = Path(args.output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    label_map.save(out_dir / "label_map.json")
    torch.save(combined_train, out_dir / "train.pt")
    torch.save(combined_test, out_dir / "test.pt")
    if arsl_val:
        torch.save(arsl_val, out_dir / "test_arsl_only.pt")

    logger.info("Saved prepared dataset to %s:", out_dir)
    logger.info("  - label_map.json (%d classes)", label_map.num_classes)
    logger.info("  - train.pt       (%d samples)", len(combined_train))
    logger.info("  - test.pt        (%d samples)", len(combined_test))


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Download Wikimedia Commons ArSL videos and build SPOTER training tensors"
    )
    parser.add_argument(
        "--vocab",
        type=str,
        default="core",
        choices=["core", "extended", "wikimedia_only"],
        help=(
            "'core': match existing 115 core Armenian glosses; "
            "'extended': 115 core + all new Wikimedia ArSL glosses; "
            "'wikimedia_only': only Wikimedia ArSL glosses"
        ),
    )
    parser.add_argument(
        "--output_dir",
        type=str,
        default="data/arsl_core",
        help="Output directory for train.pt, test.pt, and label_map.json",
    )
    parser.add_argument(
        "--cache_dir",
        type=str,
        default="data/wikimedia-arsl",
        help="Directory to cache downloaded videos, MediaPipe model, and raw landmarks",
    )
    parser.add_argument(
        "--base_core_label_map",
        type=str,
        default="data/core/label_map.json",
        help="Path to base core label_map.json",
    )
    parser.add_argument(
        "--slovo_dir",
        type=str,
        default="data/core",
        help="Directory with existing Slovo train.pt/test.pt/label_map.json to merge",
    )
    parser.add_argument(
        "--no_merge_slovo",
        action="store_true",
        help="Do not merge existing Slovo samples; train solely on Wikimedia ArSL clips",
    )
    parser.add_argument(
        "--aug_copies",
        type=int,
        default=20,
        help="Number of pre-normalization augmented variations per ArSL training video",
    )
    parser.add_argument(
        "--arsl_repeat",
        type=int,
        default=3,
        help="Number of clean unaugmented copies per ArSL training video (upweights real ArSL)",
    )
    parser.add_argument(
        "--min_gloss_videos",
        type=int,
        default=1,
        help="Minimum Wikimedia videos required for a gloss in extended/wikimedia_only modes",
    )
    parser.add_argument(
        "--max_videos",
        type=int,
        default=None,
        help="Optional cap on number of videos to download/process (for quick testing)",
    )
    parser.add_argument(
        "--target_fps",
        type=float,
        default=25.0,
        help="Target FPS when sampling frames from Wikimedia videos",
    )
    parser.add_argument(
        "--download_threads",
        type=int,
        default=8,
        help="Number of concurrent HTTP download threads",
    )
    parser.add_argument(
        "--workers",
        type=int,
        default=4,
        help="Number of parallel MediaPipe extraction worker processes",
    )
    parser.add_argument(
        "--refresh_catalog",
        action="store_true",
        help="Re-query Wikimedia Commons API even if catalog.json cache exists",
    )
    parser.add_argument("--seed", type=int, default=42, help="Random seed")
    return parser.parse_args()


if __name__ == "__main__":
    run_pipeline(parse_args())
