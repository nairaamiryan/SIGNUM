"""
Non-manual marker detection from MediaPipe Holistic face and pose landmarks (KAN-46).

Detects grammatical non-manual signals during a signing utterance without
adding heavy per-frame overhead:
  * Question cues: eyebrow raise/furrow relative to an adaptive neutral baseline,
    forward head lean, or lateral head tilt.
  * Negation cues: horizontal head shake (oscillating left/right reversals).

Extracted features are summarized into `NonManualMarkers` and attached to each
`GlossSequence` for downstream Armenian NLP punctuation and grammar generation.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any, Optional, Sequence

from constants import (
    NMM_BROW_FURROW_DELTA,
    NMM_BROW_RAISE_DELTA,
    NMM_CONFIDENCE_THRESHOLD,
    NMM_FORWARD_TILT_Z,
    NMM_HEAD_TILT_ANGLE_RAD,
    NMM_MIN_FRAMES,
    NMM_SHAKE_MIN_AMPLITUDE,
    NMM_SHAKE_MIN_REVERSALS,
)
from landmark_buffer import LandmarkFrame

# MediaPipe Face Mesh indices
FACE_NOSE_TIP = 1
FACE_LEFT_EYE_OUTER = 33
FACE_LEFT_EYE_TOP = 159
FACE_LEFT_BROW_MID = 105
FACE_RIGHT_EYE_OUTER = 263
FACE_RIGHT_EYE_TOP = 386
FACE_RIGHT_BROW_MID = 334
_MIN_FACE_INDEX = FACE_RIGHT_EYE_TOP  # 386

# MediaPipe Pose indices
POSE_NOSE = 0
POSE_LEFT_EAR = 7
POSE_RIGHT_EAR = 8
POSE_LEFT_SHOULDER = 11
POSE_RIGHT_SHOULDER = 12
_MIN_POSE_INDEX = POSE_RIGHT_SHOULDER  # 12

_MIN_SCALE = 1e-4
_BASELINE_FRAMES = 8
_SUSTAINED_FRAME_RATIO = 0.25


@dataclass(frozen=True)
class NonManualMarkers:
    """Detected question and negation cues for an utterance or segment."""

    is_question: bool = False
    is_negation: bool = False
    question_confidence: float = 0.0
    negation_confidence: float = 0.0
    cues: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "isQuestion": self.is_question,
            "isNegation": self.is_negation,
            "questionConfidence": round(self.question_confidence, 4),
            "negationConfidence": round(self.negation_confidence, 4),
            "cues": list(self.cues),
        }


def _extract_brow_eye_ratio(face: Optional[list[dict]]) -> Optional[float]:
    """Vertical brow-to-eye-top distance normalized by inter-ocular width."""
    if not face or len(face) <= _MIN_FACE_INDEX:
        return None
    l_eye = face[FACE_LEFT_EYE_OUTER]
    r_eye = face[FACE_RIGHT_EYE_OUTER]
    inter_ocular = math.hypot(
        float(r_eye["x"]) - float(l_eye["x"]),
        float(r_eye["y"]) - float(l_eye["y"]),
    )
    if inter_ocular < _MIN_SCALE:
        return None

    # Smaller y means higher in image space, so (eye_top.y - brow.y) increases on raise.
    left_dist = float(face[FACE_LEFT_EYE_TOP]["y"]) - float(face[FACE_LEFT_BROW_MID]["y"])
    right_dist = float(face[FACE_RIGHT_EYE_TOP]["y"]) - float(face[FACE_RIGHT_BROW_MID]["y"])
    return ((left_dist + right_dist) / 2.0) / inter_ocular


def _extract_head_tilt_and_lean(pose: Optional[list[dict]]) -> tuple[Optional[float], Optional[float]]:
    """Return `(lateral_tilt_rad, forward_z_lean)` from upper-body pose landmarks."""
    if not pose or len(pose) <= _MIN_POSE_INDEX:
        return None, None

    l_ear = pose[POSE_LEFT_EAR]
    r_ear = pose[POSE_RIGHT_EAR]
    dx = float(r_ear["x"]) - float(l_ear["x"])
    dy = float(r_ear["y"]) - float(l_ear["y"])
    tilt_angle: Optional[float] = None
    if math.hypot(dx, dy) >= _MIN_SCALE:
        # Use abs(dx) because MediaPipe left ear has larger x than right ear when facing camera.
        tilt_angle = abs(math.atan2(dy, abs(dx)))

    l_sh = pose[POSE_LEFT_SHOULDER]
    r_sh = pose[POSE_RIGHT_SHOULDER]
    sh_z = (float(l_sh.get("z", 0.0)) + float(r_sh.get("z", 0.0))) / 2.0
    nose_z = float(pose[POSE_NOSE].get("z", 0.0))
    # More negative nose z relative to shoulders means leaning forward toward the camera.
    forward_lean = sh_z - nose_z
    return tilt_angle, forward_lean


def _extract_nose_horizontal(
    pose: Optional[list[dict]], face: Optional[list[dict]]
) -> Optional[float]:
    """Normalized horizontal nose offset relative to shoulder midpoint (or face eyes)."""
    if pose and len(pose) > _MIN_POSE_INDEX:
        l_sh = pose[POSE_LEFT_SHOULDER]
        r_sh = pose[POSE_RIGHT_SHOULDER]
        span = abs(float(r_sh["x"]) - float(l_sh["x"]))
        if span >= _MIN_SCALE:
            mid_x = (float(l_sh["x"]) + float(r_sh["x"])) / 2.0
            return (float(pose[POSE_NOSE]["x"]) - mid_x) / span

    if face and len(face) > FACE_RIGHT_EYE_OUTER:
        l_eye = face[FACE_LEFT_EYE_OUTER]
        r_eye = face[FACE_RIGHT_EYE_OUTER]
        span = abs(float(r_eye["x"]) - float(l_eye["x"]))
        if span >= _MIN_SCALE:
            mid_x = (float(l_eye["x"]) + float(r_eye["x"])) / 2.0
            return (float(face[FACE_NOSE_TIP]["x"]) - mid_x) / span

    return None


def _count_horizontal_reversals(
    series: Sequence[float], min_amplitude: float
) -> tuple[int, float]:
    """Count significant left/right direction reversals (head shake oscillation)."""
    if len(series) < 3:
        return 0, 0.0

    reversals = 0
    direction = 0
    anchor = series[0]
    extreme = series[0]
    max_swing = 0.0

    for x in series[1:]:
        if direction == 0:
            delta = x - anchor
            if abs(delta) >= min_amplitude:
                direction = 1 if delta > 0 else -1
                extreme = x
                max_swing = max(max_swing, abs(delta))
        elif direction == 1:
            if x >= extreme:
                extreme = x
            elif (extreme - x) >= min_amplitude:
                reversals += 1
                max_swing = max(max_swing, extreme - x)
                direction = -1
                extreme = x
        else:
            if x <= extreme:
                extreme = x
            elif (x - extreme) >= min_amplitude:
                reversals += 1
                max_swing = max(max_swing, x - extreme)
                direction = 1
                extreme = x

    return reversals, max_swing


def _sustained_peak(values: Sequence[float], ratio: float = _SUSTAINED_FRAME_RATIO) -> float:
    """Return the threshold exceeded by at least `ratio` (minimum 2) of frames."""
    if len(values) < 2:
        return 0.0
    needed = min(len(values), max(2, math.ceil(len(values) * ratio)))
    return sorted(values, reverse=True)[needed - 1]


def _baseline_and_post(
    series: Sequence[float],
) -> tuple[float, list[float]]:
    """Compute baseline mean from the initial window and return deltas for remaining frames."""
    baseline_n = min(_BASELINE_FRAMES, max(1, len(series) // 3))
    baseline = sum(series[:baseline_n]) / baseline_n
    return baseline, list(series[baseline_n:])


class NonManualMarkerAnalyzer:
    """Streaming, O(1)-per-frame analyzer accumulating cues for one utterance."""

    def __init__(self, confidence_threshold: float = NMM_CONFIDENCE_THRESHOLD) -> None:
        self.confidence_threshold = confidence_threshold
        self.reset()

    def reset(self) -> None:
        self._brow_ratios: list[float] = []
        self._tilt_angles: list[float] = []
        self._forward_leans: list[float] = []
        self._nose_x: list[float] = []

    def on_frame(self, frame: LandmarkFrame) -> None:
        """Extract compact facial and head-pose scalar features from one frame."""
        brow = _extract_brow_eye_ratio(frame.face)
        if brow is not None:
            self._brow_ratios.append(brow)

        tilt, lean = _extract_head_tilt_and_lean(frame.pose)
        if tilt is not None:
            self._tilt_angles.append(tilt)
        if lean is not None:
            self._forward_leans.append(lean)

        nose_x = _extract_nose_horizontal(frame.pose, frame.face)
        if nose_x is not None:
            self._nose_x.append(nose_x)

    def summarize(self) -> NonManualMarkers:
        """Compute utterance-level question and negation flags with confidences."""
        cues: list[str] = []
        question_conf = 0.0
        negation_conf = 0.0

        # 1. Eyebrow raise / furrow relative to initial neutral baseline (sustained peak)
        if len(self._brow_ratios) >= NMM_MIN_FRAMES:
            baseline, post = _baseline_and_post(self._brow_ratios)
            if len(post) >= 2:
                deltas = [r - baseline for r in post]
                sustained_raise = _sustained_peak(deltas)
                sustained_furrow = _sustained_peak([-d for d in deltas])
                if sustained_raise >= NMM_BROW_RAISE_DELTA:
                    score = min(1.0, sustained_raise / (NMM_BROW_RAISE_DELTA * 1.5))
                    question_conf = max(question_conf, score)
                    cues.append("eyebrow_raise")
                if sustained_furrow >= NMM_BROW_FURROW_DELTA:
                    score = min(1.0, sustained_furrow / (NMM_BROW_FURROW_DELTA * 1.5))
                    question_conf = max(question_conf, score)
                    cues.append("eyebrow_furrow")

        # 2. Lateral head tilt / forward head lean relative to baseline (sustained peak)
        if len(self._tilt_angles) >= NMM_MIN_FRAMES:
            base_tilt, post_tilt = _baseline_and_post(self._tilt_angles)
            if len(post_tilt) >= 2:
                sustained_tilt = _sustained_peak([abs(a - base_tilt) for a in post_tilt])
                if sustained_tilt >= NMM_HEAD_TILT_ANGLE_RAD:
                    score = min(1.0, sustained_tilt / (NMM_HEAD_TILT_ANGLE_RAD * 1.5))
                    question_conf = max(question_conf, score)
                    cues.append("head_tilt")

        if len(self._forward_leans) >= NMM_MIN_FRAMES:
            base_lean, post_lean = _baseline_and_post(self._forward_leans)
            if len(post_lean) >= 2:
                sustained_lean = _sustained_peak([z - base_lean for z in post_lean])
                if sustained_lean >= NMM_FORWARD_TILT_Z:
                    score = min(1.0, sustained_lean / (NMM_FORWARD_TILT_Z * 1.5))
                    question_conf = max(question_conf, score)
                    if "head_tilt" not in cues:
                        cues.append("head_tilt")

        # 3. Horizontal head shake (negation)
        if len(self._nose_x) >= NMM_MIN_FRAMES:
            reversals, swing = _count_horizontal_reversals(
                self._nose_x, NMM_SHAKE_MIN_AMPLITUDE
            )
            if reversals >= NMM_SHAKE_MIN_REVERSALS:
                rev_ratio = min(1.0, reversals / float(NMM_SHAKE_MIN_REVERSALS + 1))
                amp_ratio = min(1.0, swing / (NMM_SHAKE_MIN_AMPLITUDE * 2.0))
                negation_conf = max(negation_conf, 0.5 * rev_ratio + 0.5 * amp_ratio)
                cues.append("head_shake")

        return NonManualMarkers(
            is_question=question_conf >= self.confidence_threshold,
            is_negation=negation_conf >= self.confidence_threshold,
            question_confidence=round(question_conf, 4),
            negation_confidence=round(negation_conf, 4),
            cues=cues,
        )


def analyze_segment_markers(
    frames: Sequence[LandmarkFrame],
    *,
    confidence_threshold: float = NMM_CONFIDENCE_THRESHOLD,
) -> NonManualMarkers:
    """One-shot helper analyzing an arbitrary sequence of LandmarkFrames."""
    analyzer = NonManualMarkerAnalyzer(confidence_threshold=confidence_threshold)
    for frame in frames:
        analyzer.on_frame(frame)
    return analyzer.summarize()
