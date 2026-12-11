"""
Lightweight personal custom gesture matcher (KAN-48).

Converts both compact stored sample frames (`{"l", "r", "p"}`) and live
`LandmarkFrame` sequences into position- and scale-normalized, fixed-length
trajectory embeddings, then matches live segments against a user's personal
3-5 recorded samples via cosine similarity.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Optional, Sequence

import numpy as np

from classification import ClassificationResult
from constants import (
    CUSTOM_GESTURE_SIMILARITY_THRESHOLD,
    CUSTOM_GESTURE_TEMPLATE_FRAMES,
)
from landmark_buffer import LandmarkFrame

_HAND_POINTS = 21
_POSE_POINTS = 17
_FEATURE_DIM = (_HAND_POINTS * 2 + _HAND_POINTS * 2 + _POSE_POINTS * 2)  # 118
_MIN_SCALE = 1e-4


def _extract_hand_points(raw: Any) -> Optional[np.ndarray]:
    if not raw or len(raw) < _HAND_POINTS:
        return None
    pts = raw[:_HAND_POINTS]
    if isinstance(pts[0], dict):
        arr = np.array([[float(p["x"]), float(p["y"])] for p in pts], dtype=np.float32)
    else:
        arr = np.array([[float(p[0]), float(p[1])] for p in pts], dtype=np.float32)
    wrist = arr[0]
    centered = arr - wrist
    scale = float(np.max(np.linalg.norm(centered, axis=1)))
    if scale > _MIN_SCALE:
        centered = centered / scale
    return centered.reshape(-1)


def _extract_pose_points(raw: Any) -> Optional[np.ndarray]:
    if not raw or len(raw) < _POSE_POINTS:
        return None
    pts = raw[:_POSE_POINTS]
    if isinstance(pts[0], dict):
        arr = np.array([[float(p["x"]), float(p["y"])] for p in pts], dtype=np.float32)
    else:
        arr = np.array([[float(p[0]), float(p[1])] for p in pts], dtype=np.float32)
    # Center at shoulder midpoint (indices 11, 12) and scale by shoulder span.
    mid = (arr[11] + arr[12]) / 2.0
    span = float(np.linalg.norm(arr[11] - arr[12]))
    centered = arr - mid
    if span > _MIN_SCALE:
        centered = centered / span
    return centered.reshape(-1)


def _frame_to_vector(frame: Any) -> np.ndarray:
    if isinstance(frame, LandmarkFrame):
        left_raw, right_raw, pose_raw = frame.left_hand, frame.right_hand, frame.pose
    else:
        left_raw = frame.get("l") if isinstance(frame, dict) else getattr(frame, "l", None)
        right_raw = frame.get("r") if isinstance(frame, dict) else getattr(frame, "r", None)
        pose_raw = frame.get("p") if isinstance(frame, dict) else getattr(frame, "p", None)

    vec = np.zeros(_FEATURE_DIM, dtype=np.float32)
    left = _extract_hand_points(left_raw)
    right = _extract_hand_points(right_raw)
    pose = _extract_pose_points(pose_raw)

    if left is not None:
        vec[0:42] = left
    if right is not None:
        vec[42:84] = right
    if pose is not None:
        vec[84:118] = pose
    return vec


def embed_sequence(
    frames: Sequence[Any],
    target_frames: int = CUSTOM_GESTURE_TEMPLATE_FRAMES,
) -> Optional[np.ndarray]:
    """Convert a variable-length landmark sequence into a unit L2 trajectory vector."""
    if len(frames) < 2:
        return None

    matrix = np.stack([_frame_to_vector(f) for f in frames], axis=0)  # (N, D)
    src_t = np.linspace(0.0, 1.0, len(frames), dtype=np.float32)
    dst_t = np.linspace(0.0, 1.0, target_frames, dtype=np.float32)

    resampled = np.empty((target_frames, _FEATURE_DIM), dtype=np.float32)
    for col in range(_FEATURE_DIM):
        resampled[:, col] = np.interp(dst_t, src_t, matrix[:, col])

    flat = resampled.reshape(-1)
    norm = float(np.linalg.norm(flat))
    if norm < _MIN_SCALE:
        return None
    return flat / norm


@dataclass(frozen=True)
class CustomGestureTemplate:
    gesture_id: str
    label: str
    language: str
    sample_vectors: list[np.ndarray]


class CustomGestureMatcher:
    """Per-session matcher for a user's personal custom gestures."""

    def __init__(
        self,
        threshold: float = CUSTOM_GESTURE_SIMILARITY_THRESHOLD,
        target_frames: int = CUSTOM_GESTURE_TEMPLATE_FRAMES,
    ) -> None:
        self.threshold = threshold
        self.target_frames = target_frames
        self._templates: list[CustomGestureTemplate] = []

    @property
    def count(self) -> int:
        return len(self._templates)

    def clear(self) -> None:
        self._templates.clear()

    def load(self, gestures: Sequence[dict[str, Any]]) -> int:
        """Load custom gesture records (`{id, label, language, samples}`) for this session."""
        templates: list[CustomGestureTemplate] = []
        for g in gestures:
            label = str(g.get("label", "")).strip()
            if not label:
                continue
            vectors: list[np.ndarray] = []
            for sample in g.get("samples") or []:
                emb = embed_sequence(sample, target_frames=self.target_frames)
                if emb is not None:
                    vectors.append(emb)
            if vectors:
                templates.append(
                    CustomGestureTemplate(
                        gesture_id=str(g.get("id", label)),
                        label=label,
                        language=str(g.get("language", "hy-WM")),
                        sample_vectors=vectors,
                    )
                )
        self._templates = templates
        return len(templates)

    def match(self, frames: Sequence[Any]) -> Optional[ClassificationResult]:
        """Return a ClassificationResult if `frames` closely matches a personal gesture."""
        if not self._templates:
            return None
        query = embed_sequence(frames, target_frames=self.target_frames)
        if query is None:
            return None

        best_template: Optional[CustomGestureTemplate] = None
        best_score = -1.0

        for tpl in self._templates:
            sims = [float(np.dot(query, vec)) for vec in tpl.sample_vectors]
            score = max(sims) if sims else -1.0
            if score > best_score:
                best_score = score
                best_template = tpl

        if best_template is None or best_score < self.threshold:
            return None

        clamped = max(0.0, min(1.0, best_score))
        return ClassificationResult(
            gloss=[best_template.label],
            text=best_template.label,
            confidence=round(clamped, 4),
            model_name="custom_personal",
            model_version="v1",
        )
