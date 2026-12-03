"""
One-time export of the Armenian Sign Language dictionary (KAN-44).

For every gloss of the vocabulary (`spoter/label_map.py`, hy-AM and hy-WM) it picks one
clean MediaPipe landmark sequence from `karinversan/slovo-full-landmarks` and writes a
compact JSON animation file for the web dictionary (`/dictionary`):

    web/public/dictionary/<id>.json   one skeleton animation per gloss
    web/public/dictionary/manifest.json   ids that have an animation
    web/lib/dictionary/catalog.json   the searchable catalog (ids, hy-AM / hy-WM, category)

Only the standard library is needed (no torch, no numpy). Run it from `gesture-service/`:

    python scripts/download_dataset.py                  # once: saves data/slovo-landmarks
    python scripts/export_dictionary.py                 # uses data/slovo-landmarks if present
                                                        # (else the slow Hugging Face API)
    python scripts/export_dictionary.py --catalog-only  # only (re)write the catalog
    python scripts/export_dictionary.py --dataset_dir data/slovo-landmarks   # local copy
    python scripts/export_dictionary.py --only privet,spasibo                # a few signs

Animation file format (version 1), all coordinates are integers (x1000) in units of the
shoulder width, centered on the neck, y pointing down:

    {"v": 1, "id": "privet", "gloss": "ԲԱՐԵՎ", "fps": 25,
     "frames": [[left_hand, right_hand, pose], ...]}

    left_hand / right_hand: 42 numbers (21 MediaPipe hand landmarks, x then y) or null
    pose: 24 numbers = 12 upper-body points (nose, neck, right eye, left eye, right ear,
          left ear, right shoulder, left shoulder, right elbow, left elbow, right wrist,
          left wrist), the same order as the SPOTER tensors.
"""

from __future__ import annotations

import argparse
import difflib
import json
import logging
import math
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Callable, Iterable, Optional, Sequence

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from spoter.label_map import (  # noqa: E402  (needs the sys.path entry above)
    LANGUAGE_AM,
    LANGUAGE_WM,
    RUSSIAN_TO_ARMENIAN_CORE,
    localize_gloss,
)

logger = logging.getLogger("export_dictionary")

FORMAT_VERSION = 1
FPS = 25
MAX_FRAMES = 75  # about 3 seconds
MIN_FRAMES = 8
SCALE = 1000  # coordinates are stored as integers (x1000)
HAND_POINTS = 21
POSE_POINTS = 12
DATASET = "karinversan/slovo-full-landmarks"
API = "https://datasets-server.huggingface.co"

DEFAULT_ANIMATIONS_DIR = ROOT.parent / "web" / "public" / "dictionary"
DEFAULT_DATASET_DIR = ROOT / "data" / "slovo-landmarks"
DEFAULT_CATALOG_PATH = ROOT.parent / "web" / "lib" / "dictionary" / "catalog.json"

# --------------------------------------------------------------------------- catalog

CATEGORIES = (
    "greetings",
    "family",
    "people",
    "body",
    "food",
    "numbers",
    "time",
    "questions",
    "actions",
    "places",
    "everyday",
)

_CATEGORY_WORDS: dict[str, tuple[str, ...]] = {
    "greetings": (
        "ԲԱՐԵՎ",
        "ԲԱՐԵՎ ՁԵԶ",
        "ՑՏԵՍՈՒԹՅՈՒՆ",
        "ՇՆՈՐՀԱԿԱԼՈՒԹՅՈՒՆ",
        "ԽՆԴՐԵՄ",
        "ՆԵՐԵՑԵՔ",
        "ՆԵՐՈՂՈՒԹՅՈՒՆ",
        "ԱՅՈ",
        "ՈՉ",
        "ԼԱՎ",
        "ՎԱՏ",
    ),
    "family": (
        "ՀԱՅՐ",
        "ՀԱՅՐԻԿ",
        "ՄԱՅՐ",
        "ՄԱՅՐԻԿ",
        "ԾՆՈՂՆԵՐ",
        "ԸՆՏԱՆԻՔ",
        "ԵՂԲԱՅՐ",
        "ՔՈՒՅՐ",
        "ՈՐԴԻ",
        "ԴՈՒՍՏՐ",
        "ՊԱՊԻԿ",
        "ՏԱՏԻԿ",
    ),
    "people": (
        "ԵՍ",
        "ԴՈՒ",
        "ՆԱ",
        "ՄԵՆՔ",
        "ԴՈՒՔ",
        "ՆՐԱՆՔ",
        "ՄԱՐԴ",
        "ՄԱՐԴԻԿ",
        "ԸՆԿԵՐ",
        "ԸՆԿԵՐՈՒՀԻ",
        "ԵՐԵԽԱ",
        "ԵՐԵԽԱՆԵՐ",
    ),
    "body": (
        "ԳԼՈՒԽ",
        "ՁԵՌՔ",
        "ՈՏՔ",
        "ԱՉՔ",
        "ԱՉՔԵՐ",
        "ԱԿԱՆՋ",
        "ԱԿԱՆՋՆԵՐ",
        "ՍԻՐՏ",
        "ԼԵԶՈՒ",
        "ՑԱՎ",
        "ԲԺԻՇԿ",
        "ԴԵՂ",
        "ԴԵՂԱՏՈՒՆ",
        "ՀԻՎԱՆԴԱՆՈՑ",
        "ՕԳՆՈՒԹՅՈՒՆ",
    ),
    "food": (
        "ՃԱՇ",
        "ՆԱԽԱՃԱՇ",
        "ՀԱՑ",
        "ՋՈՒՐ",
        "ՇԱՔԱՐ",
        "ՈՒՏԵԼԻՔ",
        "ԿԵՐԱԿՈՒՐ",
        "ՁՈՒԿ",
        "ԱՂ",
        "ԿԱԹ",
    ),
    "numbers": (
        "ՄԵԿ",
        "ԵՐԿՈՒ",
        "ԵՐԵՔ",
        "ՉՈՐՍ",
        "ՀԻՆԳ",
        "ՎԵՑ",
        "ՅՈԹ",
        "ՈՒԹ",
        "ԻՆՆԸ",
        "ՏԱՍԸ",
        "ՀԱԶԱՐ",
        "ՔԱՆԻ",
    ),
    "time": (
        "ԱՅՍՕՐ",
        "ՀԻՄԱ",
        "ՀԵՏՈ",
        "ԵՐԲ",
        "ԵՐԵԿՈ",
        "ԳԻՇԵՐ",
        "ԱՌԱՎՈՏ",
        "ՕՐ",
        "ԱՄԻՍ",
        "ՏԱՐԻ",
        "ԺԱՄ",
        "ԺԱՄԱՆԱԿ",
        "ՇԱԲԱԹ",
        "ԿԻՐԱԿԻ",
        "ԵՐԿՈՒՇԱԲԹԻ",
        "ԵՐԵՔՇԱԲԹԻ",
        "ՉՈՐԵՔՇԱԲԹԻ",
        "ՀԻՆԳՇԱԲԹԻ",
        "ՈՒՐԲԱԹ",
        "ՄԻՇՏ",
        "ՎԱՂԸ",
    ),
    "questions": (
        "ԻՆՉ",
        "ԻՆՉՈՒ",
        "ԻՆՉՊԵՍ",
        "ՈՎ",
        "ՈՒՐ",
        "ՈՐՏԵՂ",
        "ՈՐՏԵՂԻՑ",
        "ՈՒՄ",
        "ԻՆՉԻ ՀԱՄԱՐ",
        "ԻՆՉՊԻՍԻ",
    ),
    "places": (
        "ՏՈՒՆ",
        "ԲՆԱԿԱՐԱՆ",
        "ԴՊՐՈՑ",
        "ՀԱՄԱԼՍԱՐԱՆ",
        "ՔԱՂԱՔ",
        "ԽԱՆՈՒԹ",
        "ՓՈՂՈՑ",
        "ԱՎՏՈԲՈՒՍ",
        "ՄԵՔԵՆԱ",
        "ԻՆՔՆԱԹԻՌ",
    ),
}

_CATEGORY_BY_WORD = {word: cat for cat, words in _CATEGORY_WORDS.items() for word in words}


def categorize(am_gloss: str) -> str:
    """Category of a gloss (hy-AM spelling). Verbs (infinitives) are "actions"."""
    category = _CATEGORY_BY_WORD.get(am_gloss)
    if category:
        return category
    if " " not in am_gloss and am_gloss.endswith(("ԵԼ", "ԱԼ")):
        return "actions"
    return "everyday"


_TRANSLIT = {
    "а": "a",
    "б": "b",
    "в": "v",
    "г": "g",
    "д": "d",
    "е": "e",
    "ё": "e",
    "ж": "zh",
    "з": "z",
    "и": "i",
    "й": "y",
    "к": "k",
    "л": "l",
    "м": "m",
    "н": "n",
    "о": "o",
    "п": "p",
    "р": "r",
    "с": "s",
    "т": "t",
    "у": "u",
    "ф": "f",
    "х": "h",
    "ц": "ts",
    "ч": "ch",
    "ш": "sh",
    "щ": "sch",
    "ъ": "",
    "ы": "y",
    "ь": "",
    "э": "e",
    "ю": "yu",
    "я": "ya",
}


def slugify(russian: str) -> str:
    """ASCII file id of a Russian dataset gloss: "до свидания" -> "do-svidaniya"."""
    out: list[str] = []
    for ch in russian.strip().lower():
        if ch in _TRANSLIT:
            out.append(_TRANSLIT[ch])
        elif ch.isascii() and ch.isalnum():
            out.append(ch)
        elif out and out[-1] != "-":
            out.append("-")
    return "".join(out).strip("-")


def build_catalog() -> list[dict[str, Any]]:
    """One entry per Armenian gloss: id, hy-AM and hy-WM spelling, category and the
    Russian dataset glosses that map to it (the animation is searched under them)."""
    entries: dict[str, dict[str, Any]] = {}
    for russian, am in RUSSIAN_TO_ARMENIAN_CORE.items():
        entry = entries.get(am)
        if entry is None:
            entries[am] = {
                "id": slugify(russian),
                "am": localize_gloss(am, LANGUAGE_AM),
                "wm": localize_gloss(am, LANGUAGE_WM),
                "category": categorize(am),
                "russian": [russian],
            }
        else:
            entry["russian"].append(russian)
    catalog = sorted(entries.values(), key=lambda e: e["am"])
    ids = [e["id"] for e in catalog]
    if len(set(ids)) != len(ids):
        raise ValueError("Dictionary ids are not unique")
    return catalog


def catalog_json(catalog: Sequence[dict[str, Any]]) -> list[dict[str, str]]:
    """The public catalog: the Russian glosses stay in the export tooling."""
    return [{k: e[k] for k in ("id", "am", "wm", "category")} for e in catalog]


# ------------------------------------------------------------------------ sequences


def _num(value: Any) -> Optional[float]:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _point(landmark: Any) -> Optional[tuple[float, float]]:
    try:
        x, y = _num(landmark[0]), _num(landmark[1])
    except (TypeError, IndexError, KeyError):
        return None
    if x is None or y is None:
        return None
    return x, y


def _hand(
    frames: Sequence[Any], mask: Optional[Sequence[Any]], t: int
) -> Optional[list[tuple[float, float]]]:
    """The 21 points of a hand in frame t, or None when the hand is not visible."""
    if mask is not None and (t >= len(mask) or not mask[t]):
        return None
    if t >= len(frames) or not frames[t] or len(frames[t]) < HAND_POINTS:
        return None
    points = [_point(frames[t][i]) for i in range(HAND_POINTS)]
    if any(p is None for p in points):
        return None
    result = [p for p in points if p is not None]
    if all(x == 0 and y == 0 for x, y in result):  # an all-zero hand means "not detected"
        return None
    return result


# MediaPipe pose indices of the 12 stored points (the SPOTER order).
_POSE_INDICES = (0, None, 5, 2, 8, 7, 12, 11, 14, 13, 16, 15)


def _pose(frames: Sequence[Any], t: int) -> Optional[list[tuple[float, float]]]:
    if t >= len(frames) or not frames[t] or len(frames[t]) < 17:
        return None
    raw = frames[t]
    shoulder_l, shoulder_r = _point(raw[11]), _point(raw[12])
    if shoulder_l is None or shoulder_r is None or shoulder_l == shoulder_r:
        return None
    neck = ((shoulder_l[0] + shoulder_r[0]) / 2, (shoulder_l[1] + shoulder_r[1]) / 2)
    points: list[tuple[float, float]] = []
    for index in _POSE_INDICES:
        point = neck if index is None else _point(raw[index])
        if point is None:
            return None
        points.append(point)
    return points


def _smooth(
    track: list[Optional[list[tuple[float, float]]]],
) -> list[Optional[list[tuple[float, float]]]]:
    """A 3-frame moving average over the frames where the part is visible."""
    out: list[Optional[list[tuple[float, float]]]] = []
    for t, current in enumerate(track):
        if current is None:
            out.append(None)
            continue
        neighbours = [
            track[i] for i in (t - 1, t, t + 1) if 0 <= i < len(track) and track[i] is not None
        ]
        count = len(neighbours)
        out.append(
            [
                (
                    sum(n[k][0] for n in neighbours if n) / count,
                    sum(n[k][1] for n in neighbours if n) / count,
                )
                for k in range(len(current))
            ]
        )
    return out


def _flat(points: Optional[list[tuple[float, float]]], center: tuple[float, float], unit: float):
    if points is None:
        return None
    flat: list[int] = []
    for x, y in points:
        flat.append(round((x - center[0]) / unit * SCALE))
        flat.append(round((y - center[1]) / unit * SCALE))
    return flat


def assess_sequence(sample: dict[str, Any]) -> tuple[Optional[float], str]:
    """(score, reason): a score for how clean a sample is (higher is better), or None and the
    reason when it is not usable. The upper body has to be tracked in nearly every frame and a
    hand has to be visible."""
    pose = sample.get("pose") or []
    frames = len(pose)
    if frames < MIN_FRAMES:
        return None, "too short"
    pose_ok = sum(1 for t in range(frames) if _pose(pose, t) is not None) / frames
    left, right = sample.get("hand_0") or [], sample.get("hand_1") or []
    left_mask, right_mask = sample.get("hand_0_mask"), sample.get("hand_1_mask")
    hands = (
        sum(
            1
            for t in range(frames)
            if _hand(left, left_mask, t) is not None or _hand(right, right_mask, t) is not None
        )
        / frames
    )
    if pose_ok < 0.9:
        return None, "upper body not tracked"
    if hands < 0.3:
        return None, "hands not visible"
    length_penalty = 0.0 if 15 <= frames <= 100 else 0.5
    return hands * 2 + pose_ok - length_penalty, "ok"


def sequence_quality(sample: dict[str, Any]) -> Optional[float]:
    return assess_sequence(sample)[0]


def sequence_to_animation(sample: dict[str, Any], entry_id: str, gloss: str) -> dict[str, Any]:
    """Converts a dataset sample to the compact animation format (see the module docstring)."""
    pose_raw = sample.get("pose") or []
    left_raw, right_raw = sample.get("hand_0") or [], sample.get("hand_1") or []
    left_mask, right_mask = sample.get("hand_0_mask"), sample.get("hand_1_mask")
    total = len(pose_raw)

    pose = [_pose(pose_raw, t) for t in range(total)]
    left = [_hand(left_raw, left_mask, t) for t in range(total)]
    right = [_hand(right_raw, right_mask, t) for t in range(total)]

    # Keep the signing part: from the first to the last frame with a visible hand.
    active = [t for t in range(total) if left[t] is not None or right[t] is not None]
    if not active:
        raise ValueError("No visible hand in the sequence")
    start, end = max(0, active[0] - 2), min(total, active[-1] + 3)
    pose, left, right = pose[start:end], left[start:end], right[start:end]

    # A frame without a tracked upper body repeats the last good one.
    last_good: Optional[list[tuple[float, float]]] = next((p for p in pose if p is not None), None)
    if last_good is None:
        raise ValueError("No tracked upper body in the sequence")
    filled: list[list[tuple[float, float]]] = []
    for p in pose:
        last_good = p if p is not None else last_good
        assert last_good is not None
        filled.append(last_good)

    # Evenly thin out long sequences.
    count = len(filled)
    if count > MAX_FRAMES:
        keep = [round(i * (count - 1) / (MAX_FRAMES - 1)) for i in range(MAX_FRAMES)]
        filled = [filled[i] for i in keep]
        left = [left[i] for i in keep]
        right = [right[i] for i in keep]

    pose_s: list[Optional[list[tuple[float, float]]]] = _smooth(list(filled))  # type: ignore[arg-type]
    left, right = _smooth(left), _smooth(right)

    # Normalise: center on the mean neck, 1 unit = the mean shoulder width.
    neck_x = sum(p[1][0] for p in filled) / len(filled)
    neck_y = sum(p[1][1] for p in filled) / len(filled)
    widths = [math.dist(p[6], p[7]) for p in filled]
    unit = sum(widths) / len(widths)
    if unit <= 0:
        raise ValueError("Degenerate shoulder width")
    center = (neck_x, neck_y)

    frames = [
        [
            _flat(left[i], center, unit),
            _flat(right[i], center, unit),
            _flat(pose_s[i], center, unit),
        ]
        for i in range(len(filled))
    ]
    return {"v": FORMAT_VERSION, "id": entry_id, "gloss": gloss, "fps": FPS, "frames": frames}


# ------------------------------------------------------------------------ data source

Fetch = Callable[[str], Any]


def _http_json(url: str) -> Any:
    request = urllib.request.Request(url, headers={"User-Agent": "SIGNUM-dictionary/1.0"})
    last: Exception | None = None
    for attempt in range(4):
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                return json.loads(response.read().decode("utf-8"))
        except Exception as exc:  # network and API errors are retried, then re-raised
            last = exc
            logger.warning("Request failed (%s), retry %d", exc, attempt + 1)
            time.sleep(2**attempt)
    assert last is not None
    raise last


def samples_from_api(russian: str, fetch: Fetch = _http_json, limit: int = 8) -> list[dict]:
    """Rows of one gloss from the Hugging Face datasets server (`/filter`)."""
    last: Exception | None = None
    for column in ("gloss", "text"):
        where = f"\"{column}\"='{russian.replace(chr(39), chr(39) * 2)}'"
        query = urllib.parse.urlencode(
            {
                "dataset": DATASET,
                "config": "default",
                "split": "train",
                "where": where,
                "offset": 0,
                "length": limit,
            }
        )
        try:
            data = fetch(f"{API}/filter?{query}")
        except Exception as exc:
            last = exc
            continue
        rows = [r["row"] for r in data.get("rows", [])]
        if rows:
            return rows
    if last is not None:
        logger.warning("Could not read '%s': %s", russian, last)
    return []


def _name_key(name: Any) -> str:
    """Compares dataset glosses ("Привет!", "привет") regardless of case, ё and punctuation."""
    text = str(name or "").strip().lower().replace("ё", "е")
    return "".join(ch for ch in text if ch.isalnum() or ch == " ").strip()


_LABEL_COLUMNS = ("gloss", "text", "label", "name", "word")


def _label_column(schema: Any) -> tuple[str, Optional[list[str]]]:
    """The label column of a dataset shard and, for an integer class label, its class names."""
    features: dict[str, Any] = {}
    metadata = (schema.metadata or {}).get(b"huggingface")
    if metadata:
        try:
            features = json.loads(metadata).get("info", {}).get("features", {})
        except ValueError:
            features = {}
    names = list(schema.names)
    column = next((n for n in _LABEL_COLUMNS if n in names), None)
    if column is None:
        column = next(
            (n for n in names if str(schema.field(n).type) in ("string", "large_string")), None
        )
    if column is None:
        raise ValueError(f"No label column among {names}")
    classes = (
        features.get(column, {}).get("names") if isinstance(features.get(column), dict) else None
    )
    return column, classes


def samples_from_disk(dataset_dir: str) -> Callable[[str], list[dict]]:
    """Rows from a dataset saved by download_dataset.py. It reads the Arrow files directly with
    pyarrow (the `datasets` package pulls in pandas, which Windows App Control can block)."""
    import glob

    import pyarrow as pa  # imported late: only this mode needs it

    tables: list[Any] = []
    index: dict[str, list[tuple[int, int]]] = {}
    for path in sorted(glob.glob(str(Path(dataset_dir) / "*" / "*.arrow"))):
        reader = pa.ipc.open_stream(pa.memory_map(path))
        table = reader.read_all()
        if "pose" not in table.schema.names:
            continue  # not a data shard (e.g. the "indices" file of a filtered dataset)
        column, classes = _label_column(table.schema)
        if not tables:
            logger.info("Dataset columns: %s (labels in '%s')", table.schema.names, column)
        for row, value in enumerate(table.column(column).to_pylist()):
            name = classes[value] if classes and isinstance(value, int) else value
            index.setdefault(_name_key(name), []).append((len(tables), row))
        tables.append(table)
    if not tables:
        raise FileNotFoundError(f"No Arrow files in {dataset_dir}")
    logger.info("Dataset: %d glosses in %d files", len(index), len(tables))

    def samples(russian: str, limit: int = 30) -> list[dict]:
        found = index.get(_name_key(russian), [])[:limit]
        return [tables[t].slice(r, 1).to_pylist()[0] for t, r in found]

    samples.names = sorted(index)  # type: ignore[attr-defined]  # for the diagnostics
    return samples


# Signs that the dataset has under another name: a close inflection or synonym of the same sign.
# A sign is only listed here when it is the same sign; review before adding more.
DATASET_ALIASES: dict[str, tuple[str, ...]] = {
    "глаза": ("глаз",),
    "раньше": ("ранее",),
    "понимать": ("понять",),
    "помогать": ("помочь",),
    "помоги": ("помочь",),
    "помощь": ("помочь",),
}


def _dataset_names(entry: dict[str, Any]) -> list[str]:
    """The dataset glosses to search for a sign: its Russian names and the known aliases."""
    names = list(entry["russian"])
    for russian in entry["russian"]:
        names += [alias for alias in DATASET_ALIASES.get(russian, ()) if alias not in names]
    return names


def best_animation(
    entry: dict[str, Any], samples_for: Callable[[str], Iterable[dict]]
) -> Optional[dict[str, Any]]:
    """The cleanest sequence among the samples of the gloss's Russian names, as an animation."""
    best: Optional[tuple[float, dict]] = None
    for russian in _dataset_names(entry):
        for sample in samples_for(russian):
            score = sequence_quality(sample)
            if score is not None and (best is None or score > best[0]):
                best = (score, sample)
    if best is None:
        return None
    return sequence_to_animation(best[1], entry["id"], entry["am"])


# -------------------------------------------------------------------------------- main


def explain_missing(entry: dict[str, Any], samples_for: Callable[[str], Iterable[dict]]) -> str:
    """Why a sign has no animation: no rows in the dataset (with similar names), or the rows
    that exist are not clean enough (with the reasons)."""
    rows = 0
    reasons: dict[str, int] = {}
    for russian in _dataset_names(entry):
        for sample in samples_for(russian):
            rows += 1
            reason = assess_sequence(sample)[1]
            reasons[reason] = reasons.get(reason, 0) + 1
    if rows:
        return f"{rows} rows, all unusable: {reasons}"
    names = getattr(samples_for, "names", None)
    if names:
        close: list[str] = []
        for russian in entry["russian"]:
            close += difflib.get_close_matches(_name_key(russian), names, n=3, cutoff=0.6)
        return f"not in the dataset under {entry['russian']}, similar names: {close or '-'}"
    return "no rows"


def write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def export(
    animations_dir: Path,
    catalog_path: Path,
    samples_for: Optional[Callable[[str], Iterable[dict]]],
    only: Optional[set[str]] = None,
    force: bool = False,
) -> tuple[int, list[str]]:
    catalog = build_catalog()
    write_json(catalog_path, catalog_json(catalog))
    logger.info("Catalog: %d signs -> %s", len(catalog), catalog_path)
    if samples_for is None:
        return 0, []

    # Signs that already have a file are skipped, so an interrupted run can be continued
    # (use force to export them again).
    missing: list[str] = []
    for entry in catalog:
        target = animations_dir / f"{entry['id']}.json"
        if (only and entry["id"] not in only) or (target.exists() and not force):
            continue
        animation = best_animation(entry, samples_for)
        if animation is None:
            logger.warning(
                "No animation for %s (%s): %s",
                entry["id"],
                entry["am"],
                explain_missing(entry, samples_for),
            )
            missing.append(entry["id"])
            continue
        write_json(target, animation)
        logger.info("%s: %d frames", entry["id"], len(animation["frames"]))

    # The manifest lists the files on disk.
    done: dict[str, int] = {}
    for entry in catalog:
        target = animations_dir / f"{entry['id']}.json"
        if target.exists():
            done[entry["id"]] = len(json.loads(target.read_text(encoding="utf-8"))["frames"])
    write_json(animations_dir / "manifest.json", done)
    # The dictionary lists the signs that can be played: the catalog keeps those with an
    # animation. (Run with --catalog-only to list every sign of the vocabulary.)
    if done:
        playable = [e for e in catalog if e["id"] in done]
        write_json(catalog_path, catalog_json(playable))
        logger.info("Catalog: %d of %d signs have an animation", len(playable), len(catalog))
    return len(done), missing


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
    parser = argparse.ArgumentParser(description="Export the sign dictionary (KAN-44)")
    parser.add_argument("--out_dir", type=Path, default=DEFAULT_ANIMATIONS_DIR)
    parser.add_argument("--catalog", type=Path, default=DEFAULT_CATALOG_PATH)
    parser.add_argument(
        "--catalog-only", action="store_true", help="only write the catalog of all signs"
    )
    parser.add_argument("--dataset_dir", help="dataset saved by download_dataset.py")
    parser.add_argument("--only", help="comma-separated ids to export, e.g. privet,spasibo")
    parser.add_argument("--force", action="store_true", help="export existing files again")
    args = parser.parse_args()

    samples_for: Optional[Callable[[str], Iterable[dict]]] = None
    if not args.catalog_only:
        # A dataset saved by download_dataset.py is much faster and more reliable than the API.
        dataset_dir = args.dataset_dir or (
            str(DEFAULT_DATASET_DIR) if DEFAULT_DATASET_DIR.exists() else None
        )
        if dataset_dir:
            logger.info("Reading the local dataset %s", dataset_dir)
        else:
            logger.warning("No local dataset: using the Hugging Face API (slow, may fail)")
        samples_for = samples_from_disk(dataset_dir) if dataset_dir else samples_from_api
    only = set(args.only.split(",")) if args.only else None
    exported, missing = export(args.out_dir, args.catalog, samples_for, only, args.force)
    if not args.catalog_only:
        logger.info("Exported %d animations to %s", exported, args.out_dir)
        if missing:
            logger.info("No animation for %d signs: %s", len(missing), ", ".join(missing))


if __name__ == "__main__":
    main()
