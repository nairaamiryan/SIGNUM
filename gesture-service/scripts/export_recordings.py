"""
Export the landmark recordings of the guided data collection (KAN-50) as SPOTER splits.

The website stores every recording as compact frames (`web/lib/collection.ts`):
    {"l": 21 x [x, y] | null, "r": 21 x [x, y] | null, "p": 17 x [x, y] | null}
This script turns them into exactly what `train_spoter.py` reads, built the same way as the
live recognition and `prepare_dataset.py` do (54 landmarks, SPOTER normalization, 108
values per frame):
    train.pt / test.pt   list of (tensor of shape (T, 108), class index)
    label_map.json       the class indices

Read the recordings from the website (page by page with the service key) or from a JSON file
(a list of recordings, or the `{"recordings": [...]}` that the endpoint returns):

    python scripts/export_recordings.py --api_url https://<site> --api_key $SERVICE_API_KEY
    python scripts/export_recordings.py --input recordings.json --output_dir data/collected

Signs with fewer than --min_per_gloss recordings (default 5) are left out. To keep the class
indices of an already trained model, pass its label map with --label_map; then signs that
are not in it are skipped. --merge_dir adds the splits of another folder (for example the
Slovo data from prepare_dataset.py) in front of the collected ones.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import random
import sys
import urllib.parse
import urllib.request
from collections import defaultdict
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

import torch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from spoter.label_map import GlossLabelMap, to_canonical_gloss
from spoter.normalization import normalize_spoter_tensor
from spoter.preprocessing import slovo_to_spoter_tensor

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("export_recordings")

# Mirrors web/lib/constants.ts (COLLECT_*): the same checks protect the training data.
MIN_RECORDINGS_PER_GLOSS = 5
MIN_FRAMES = 6
MIN_ACTIVE_FRAMES = 6
HAND_POINTS = 21
POSE_POINTS = 17
PAGE_SIZE = 100

Sample = Tuple[torch.Tensor, int]


# ------------------------------------------------------------------------------ reading


def fetch_page(api_url: str, api_key: str, offset: int, limit: int) -> Dict[str, Any]:
    """One page of recordings from `GET /api/internal/recordings`."""
    query = urllib.parse.urlencode({"offset": offset, "limit": limit})
    url = f"{api_url.rstrip('/')}/api/internal/recordings?{query}"
    request = urllib.request.Request(url, headers={"x-service-key": api_key})
    with urllib.request.urlopen(request, timeout=60) as response:
        return json.loads(response.read().decode("utf-8"))


def fetch_all(api_url: str, api_key: str, page_size: int = PAGE_SIZE) -> List[Dict[str, Any]]:
    recordings: List[Dict[str, Any]] = []
    offset = 0
    while True:
        page = fetch_page(api_url, api_key, offset, page_size)
        batch = page.get("recordings", [])
        recordings.extend(batch)
        offset += len(batch)
        logger.info("Fetched %d / %d recordings", len(recordings), page.get("total", 0))
        if not batch or offset >= page.get("total", 0):
            return recordings


def load_file(path: Path) -> List[Dict[str, Any]]:
    data = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(data, dict):
        data = data.get("recordings", [])
    if not isinstance(data, list):
        raise ValueError(f"{path} must hold a list of recordings")
    return data


# --------------------------------------------------------------------------- conversion


def _points_ok(points: Any, count: int) -> bool:
    return (
        isinstance(points, Sequence)
        and len(points) >= count
        and all(isinstance(p, Sequence) and len(p) >= 2 for p in points[:count])
    )


def is_valid_recording(recording: Dict[str, Any]) -> bool:
    """A usable recording: a known shape, enough frames and hands visible in enough of them."""
    frames = recording.get("frames")
    gloss = recording.get("gloss")
    if not isinstance(gloss, str) or not gloss.strip() or not isinstance(frames, list):
        return False
    if len(frames) < MIN_FRAMES:
        return False
    active = 0
    for frame in frames:
        if not isinstance(frame, dict):
            return False
        left, right, pose = frame.get("l"), frame.get("r"), frame.get("p")
        for hand in (left, right):
            if hand is not None and not _points_ok(hand, HAND_POINTS):
                return False
        if pose is not None and not _points_ok(pose, POSE_POINTS):
            return False
        if left is not None or right is not None:
            active += 1
    return active >= MIN_ACTIVE_FRAMES


def recording_to_tensor(frames: Sequence[Dict[str, Any]]) -> torch.Tensor:
    """The (T, 108) SPOTER input of a recording: 54 landmarks, normalized, flattened."""
    left = [f.get("l") or [] for f in frames]
    right = [f.get("r") or [] for f in frames]
    pose = [f.get("p") or [] for f in frames]
    raw = slovo_to_spoter_tensor(
        hand_0=left,  # type: ignore[arg-type]
        hand_1=right,  # type: ignore[arg-type]
        pose=pose,  # type: ignore[arg-type]
        hand_0_mask=[bool(f.get("l")) for f in frames],
        hand_1_mask=[bool(f.get("r")) for f in frames],
    )
    normalized = normalize_spoter_tensor(raw)
    return normalized.reshape(normalized.shape[0], -1)


# ------------------------------------------------------------------------------ splitting


def group_by_gloss(
    recordings: Iterable[Dict[str, Any]], min_per_gloss: int
) -> Dict[str, List[Dict[str, Any]]]:
    """Valid recordings per canonical gloss; signs with too few recordings are dropped."""
    groups: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    skipped = 0
    for recording in recordings:
        if not is_valid_recording(recording):
            skipped += 1
            continue
        groups[to_canonical_gloss(recording["gloss"].strip())].append(recording)
    if skipped:
        logger.warning("Skipped %d invalid recordings.", skipped)

    kept: Dict[str, List[Dict[str, Any]]] = {}
    for gloss, items in sorted(groups.items()):
        if len(items) < min_per_gloss:
            logger.warning(
                "Left out '%s': %d recordings (at least %d are needed).",
                gloss,
                len(items),
                min_per_gloss,
            )
            continue
        kept[gloss] = items
    return kept


def split_recordings(
    items: List[Dict[str, Any]], test_ratio: float, seed: int
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Train and test recordings of one sign. At least one recording is kept for testing
    and at least one for training; the choice is the same for the same seed."""
    ordered = sorted(items, key=lambda r: str(r.get("id", "")))
    random.Random(seed).shuffle(ordered)
    if len(ordered) < 2 or test_ratio <= 0:
        return ordered, []
    n_test = min(len(ordered) - 1, max(1, round(len(ordered) * test_ratio)))
    return ordered[n_test:], ordered[:n_test]


# -------------------------------------------------------------------------------- export


def export(
    recordings: List[Dict[str, Any]],
    output_dir: Path,
    label_map_path: Optional[Path] = None,
    min_per_gloss: int = MIN_RECORDINGS_PER_GLOSS,
    test_ratio: float = 0.2,
    seed: int = 42,
    merge_dir: Optional[Path] = None,
) -> Dict[str, int]:
    """Writes train.pt, test.pt and label_map.json; returns the number of samples."""
    groups = group_by_gloss(recordings, min_per_gloss)

    if label_map_path is not None:
        label_map = GlossLabelMap.load(label_map_path)
        unknown = [g for g in groups if g not in label_map.gloss_to_idx]
        for gloss in unknown:
            logger.warning("Skipped '%s': it is not in the label map %s.", gloss, label_map_path)
            del groups[gloss]
    else:
        if merge_dir is not None:
            raise ValueError("--merge_dir needs --label_map, so the class indices match")
        label_map = GlossLabelMap(idx_to_gloss=dict(enumerate(sorted(groups))))
        logger.warning(
            "Built a new label map of %d classes; it only fits a model trained on it. "
            "Pass --label_map to continue from an existing model.",
            label_map.num_classes,
        )

    train: List[Sample] = []
    test: List[Sample] = []
    for gloss, items in groups.items():
        label = label_map.encode(gloss)
        train_items, test_items = split_recordings(items, test_ratio, seed)
        train.extend((recording_to_tensor(r["frames"]), label) for r in train_items)
        test.extend((recording_to_tensor(r["frames"]), label) for r in test_items)

    if merge_dir is not None:
        for name, target in (("train.pt", train), ("test.pt", test)):
            path = merge_dir / name
            if path.exists():
                target[:0] = torch.load(path, weights_only=False)
                logger.info("Merged %s (%d samples in total).", path, len(target))

    output_dir.mkdir(parents=True, exist_ok=True)
    torch.save(train, output_dir / "train.pt")
    torch.save(test, output_dir / "test.pt")
    label_map.save(output_dir / "label_map.json")
    logger.info(
        "Saved %d train and %d test samples of %d signs to %s",
        len(train),
        len(test),
        len(groups),
        output_dir,
    )
    return {"train": len(train), "test": len(test), "signs": len(groups)}


def main(argv: Optional[Sequence[str]] = None) -> None:
    parser = argparse.ArgumentParser(description="Export collected recordings as SPOTER splits")
    parser.add_argument("--input", type=Path, help="JSON file with the recordings")
    parser.add_argument("--api_url", help="Address of the website, e.g. https://signum.vercel.app")
    parser.add_argument("--api_key", default=os.environ.get("SERVICE_API_KEY"))
    parser.add_argument("--output_dir", type=Path, default=Path("data/collected"))
    parser.add_argument("--label_map", type=Path, help="Label map of the model to continue from")
    parser.add_argument("--merge_dir", type=Path, help="Folder with train.pt/test.pt to add")
    parser.add_argument("--min_per_gloss", type=int, default=MIN_RECORDINGS_PER_GLOSS)
    parser.add_argument("--test_ratio", type=float, default=0.2)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args(argv)

    if args.input:
        recordings = load_file(args.input)
    elif args.api_url and args.api_key:
        recordings = fetch_all(args.api_url, args.api_key)
    else:
        parser.error("give --input, or --api_url together with --api_key (or SERVICE_API_KEY)")

    if not recordings:
        logger.error("There are no recordings to export.")
        sys.exit(1)
    export(
        recordings,
        args.output_dir,
        label_map_path=args.label_map,
        min_per_gloss=args.min_per_gloss,
        test_ratio=args.test_ratio,
        seed=args.seed,
        merge_dir=args.merge_dir,
    )


if __name__ == "__main__":
    main()
