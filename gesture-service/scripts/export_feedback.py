"""
Export the corrections that users sent from the website (KAN-47) as SPOTER splits.

Users flag a wrongly recognized sign or sentence and say what they meant. When they also agreed
to share the landmarks, the correction holds the landmarks of the utterance and, for every
recognized sign, where it is made. This script cuts every sign out of the utterance and labels
it with the sign the user meant, then writes `train.pt`, `test.pt` and `label_map.json` exactly
like `export_recordings.py` (the splits, the label map options and the 5-per-sign minimum are
the same):

    python scripts/export_feedback.py --api_url https://<site> --api_key $SERVICE_API_KEY \
        --language hy-AM --label_map path/to/label_map.json
    python scripts/export_feedback.py --input feedback.json --output_dir data/feedback

Corrections without landmarks (the user did not agree) or without corrected signs (only a new
sentence) cannot train SPOTER and are skipped; the corrected sentences stay in the database for
the language model.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import sys
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence

sys.path.insert(0, str(Path(__file__).resolve().parent))

import export_recordings as er  # noqa: E402

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("export_feedback")

PAGE_SIZE = 50  # the largest page the website serves


def fetch_page(
    api_url: str, api_key: str, offset: int, limit: int, language: Optional[str] = None
) -> Dict[str, Any]:
    """One page of corrections from `GET /api/internal/feedback`."""
    params: Dict[str, Any] = {"offset": offset, "limit": limit}
    if language:
        params["language"] = language
    url = f"{api_url.rstrip('/')}/api/internal/feedback?{urllib.parse.urlencode(params)}"
    request = urllib.request.Request(url, headers={"x-service-key": api_key})
    with urllib.request.urlopen(request, timeout=60) as response:
        return json.loads(response.read().decode("utf-8"))


def fetch_all(
    api_url: str, api_key: str, language: Optional[str] = None, page_size: int = PAGE_SIZE
) -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = []
    offset = 0
    while True:
        page = fetch_page(api_url, api_key, offset, page_size, language)
        batch = page.get("feedback", [])
        items.extend(batch)
        offset += len(batch)
        logger.info("Fetched %d / %d corrections", len(items), page.get("total", 0))
        if not batch or offset >= page.get("total", 0):
            return items


def load_file(path: Path) -> List[Dict[str, Any]]:
    data = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(data, dict):
        data = data.get("feedback", [])
    if not isinstance(data, list):
        raise ValueError(f"{path} must hold a list of corrections")
    return data


def _frames_between(
    frames: Sequence[Dict[str, Any]], start_ms: float, end_ms: float
) -> List[Dict[str, Any]]:
    return [f for f in frames if start_ms <= f.get("t", -1) <= end_ms]


def feedback_to_recordings(items: Sequence[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """One labeled recording per corrected sign of every correction that has landmarks."""
    recordings: List[Dict[str, Any]] = []
    skipped = {"no_landmarks": 0, "no_signs": 0, "bad_spans": 0}
    for item in items:
        frames = item.get("landmarkSequence")
        corrected = item.get("correctedGlosses")
        if not frames:
            skipped["no_landmarks"] += 1
            continue
        if not corrected:
            skipped["no_signs"] += 1
            continue
        spans = item.get("glossSpans") or []
        if spans and len(spans) != len(corrected):
            skipped["bad_spans"] += 1
            continue
        if not spans and len(corrected) != 1:
            # Several signs without their positions cannot be told apart.
            skipped["bad_spans"] += 1
            continue

        for index, gloss in enumerate(corrected):
            sign_frames = (
                _frames_between(frames, spans[index]["startMs"], spans[index]["endMs"])
                if spans
                else list(frames)
            )
            recordings.append(
                {
                    "id": f"{item.get('id', '')}-{index}",
                    "gloss": gloss,
                    "language": item.get("language"),
                    "frames": sign_frames,
                }
            )
    for reason, count in skipped.items():
        if count:
            logger.info("Skipped %d corrections (%s).", count, reason)
    return recordings


def main(argv: Optional[Sequence[str]] = None) -> None:
    parser = argparse.ArgumentParser(description="Export user corrections as SPOTER splits")
    parser.add_argument("--input", type=Path, help="JSON file with the corrections")
    parser.add_argument("--api_url", help="Address of the website")
    parser.add_argument("--api_key", default=os.environ.get("SERVICE_API_KEY"))
    parser.add_argument("--language", choices=["hy-AM", "hy-WM"], help="Only this variant")
    parser.add_argument("--output_dir", type=Path, default=Path("data/feedback"))
    parser.add_argument("--label_map", type=Path, help="Label map of the model to continue from")
    parser.add_argument("--merge_dir", type=Path, help="Folder with train.pt/test.pt to add")
    parser.add_argument("--min_per_gloss", type=int, default=er.MIN_RECORDINGS_PER_GLOSS)
    parser.add_argument("--test_ratio", type=float, default=0.2)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args(argv)

    if args.input:
        items = load_file(args.input)
        if args.language:
            items = [i for i in items if i.get("language") == args.language]
    elif args.api_url and args.api_key:
        items = fetch_all(args.api_url, args.api_key, args.language)
    else:
        parser.error("give --input, or --api_url together with --api_key (or SERVICE_API_KEY)")

    recordings = feedback_to_recordings(items)
    if not recordings:
        logger.error("There is nothing to export: no correction has landmarks and corrected signs.")
        sys.exit(1)
    er.export(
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
