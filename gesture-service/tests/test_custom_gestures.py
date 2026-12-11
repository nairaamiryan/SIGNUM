"""Unit tests for personal custom gesture matching and test endpoint (KAN-48)."""

from __future__ import annotations

import math
from typing import Optional

from fastapi.testclient import TestClient

from classification import ClassificationResult
from custom_gestures import CustomGestureMatcher, embed_sequence
from landmark_buffer import LandmarkFrame
import main


def _make_hand(
    offset_x: float = 0.0,
    offset_y: float = 0.0,
    scale: float = 1.0,
    spread: float = 0.02,
) -> list[dict]:
    pts = []
    for i in range(21):
        angle = i * 0.25
        pts.append(
            {
                "x": offset_x + scale * spread * i * math.cos(angle),
                "y": offset_y + scale * spread * i * math.sin(angle),
                "z": 0.0,
            }
        )
    return pts


def _make_pose(offset_x: float = 0.0, offset_y: float = 0.0, scale: float = 1.0) -> list[dict]:
    pts = [{"x": offset_x, "y": offset_y, "z": 0.0} for _ in range(17)]
    pts[11] = {"x": offset_x - 0.1 * scale, "y": offset_y + 0.3 * scale, "z": 0.0}
    pts[12] = {"x": offset_x + 0.1 * scale, "y": offset_y + 0.3 * scale, "z": 0.0}
    return pts


def _make_compact_sample(
    frames_count: int = 8,
    offset_x: float = 0.2,
    offset_y: float = 0.2,
    scale: float = 1.0,
    spread: float = 0.02,
) -> list[dict]:
    sample = []
    for t in range(frames_count):
        step = t * 0.01 * scale
        sample.append(
            {
                "r": _make_hand(offset_x + step, offset_y, scale=scale, spread=spread),
                "p": _make_pose(offset_x, offset_y, scale=scale),
            }
        )
    return sample


def _make_live_frames(
    frames_count: int = 12,
    offset_x: float = 0.4,
    offset_y: float = 0.35,
    scale: float = 1.5,
    spread: float = 0.02,
) -> list[LandmarkFrame]:
    frames = []
    for t in range(frames_count):
        step = t * 0.01 * scale
        frames.append(
            LandmarkFrame(
                timestamp=float(t * 40),
                left_hand=None,
                right_hand=_make_hand(offset_x + step, offset_y, scale=scale, spread=spread),
                pose=_make_pose(offset_x, offset_y, scale=scale),
            )
        )
    return frames


def test_embed_sequence_requires_at_least_two_frames():
    assert embed_sequence([]) is None
    assert embed_sequence([{"r": _make_hand()}]) is None


def test_embed_sequence_is_position_and_scale_invariant():
    base = embed_sequence(_make_compact_sample(frames_count=10, offset_x=0.1, offset_y=0.1, scale=1.0))
    shifted = embed_sequence(
        _make_compact_sample(frames_count=16, offset_x=0.55, offset_y=0.62, scale=2.2)
    )
    assert base is not None and shifted is not None
    similarity = float(base @ shifted)
    assert similarity > 0.99


def test_matcher_matches_live_frames_against_compact_samples():
    matcher = CustomGestureMatcher(threshold=0.85)
    loaded = matcher.load(
        [
            {
                "id": "g1",
                "label": "ՆԱԻՐԱ",
                "language": "hy-WM",
                "samples": [
                    _make_compact_sample(frames_count=8),
                    _make_compact_sample(frames_count=10, scale=1.2),
                    _make_compact_sample(frames_count=9, offset_x=0.3),
                ],
            }
        ]
    )
    assert loaded == 1
    assert matcher.count == 1

    res = matcher.match(_make_live_frames(frames_count=12, offset_x=0.45, scale=1.4))
    assert res is not None
    assert res.gloss == ["ՆԱԻՐԱ"]
    assert res.text == "ՆԱԻՐԱ"
    assert res.model_name == "custom_personal"
    assert res.confidence >= 0.85


def test_matcher_rejects_dissimilar_gesture():
    matcher = CustomGestureMatcher(threshold=0.90)
    matcher.load(
        [
            {
                "id": "g1",
                "label": "ԵՐԵՒԱՆ",
                "language": "hy-WM",
                "samples": [_make_compact_sample(spread=0.02)],
            }
        ]
    )

    # Opposite hand shape (negative angle direction) should not match.
    dissimilar_frames = []
    for t in range(10):
        pts = [
            {
                "x": 0.3 - 0.02 * i * math.sin(i * 0.6 + t * 0.1),
                "y": 0.3 - 0.02 * i * math.cos(i * 0.6 + t * 0.1),
                "z": 0.0,
            }
            for i in range(21)
        ]
        dissimilar_frames.append(
            LandmarkFrame(timestamp=float(t * 40), left_hand=pts, right_hand=None, pose=None)
        )

    assert matcher.match(dissimilar_frames) is None


def test_merge_custom_classification_prefers_high_confidence_custom_match():
    from types import SimpleNamespace

    matcher = CustomGestureMatcher(threshold=0.85)
    matcher.load(
        [
            {
                "id": "g1",
                "label": "ԱՐԱՄ",
                "language": "hy-WM",
                "samples": [_make_compact_sample()],
            }
        ]
    )
    session = SimpleNamespace(custom_matcher=matcher)
    frames = _make_live_frames()
    base = ClassificationResult(
        gloss=["ԲԱՐԵՒ"],
        text="ԲԱՐԵՒ",
        confidence=0.65,
        model_name="spoter",
        model_version="v1",
    )

    merged: Optional[ClassificationResult] = main._merge_custom_classification(
        session, frames, base
    )
    assert merged is not None
    assert merged.gloss == ["ԱՐԱՄ"]
    assert merged.model_name == "custom_personal"


def test_custom_gestures_test_endpoint():
    client = TestClient(main.app)
    res = client.post(
        "/custom-gestures/test",
        json={
            "frames": _make_compact_sample(frames_count=10, offset_x=0.35, scale=1.3),
            "gestures": [
                {
                    "id": "g1",
                    "label": "ՍԵՒԱՆ",
                    "language": "hy-WM",
                    "samples": [_make_compact_sample(frames_count=8)],
                }
            ],
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["matched"] is True
    assert body["label"] == "ՍԵՒԱՆ"
    assert body["confidence"] >= 0.80
