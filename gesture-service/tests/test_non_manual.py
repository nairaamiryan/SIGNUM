"""Tests for Non-Manual Marker Detection (KAN-46)."""

import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from gloss_sequence import BOUNDARY_FINALIZE, GlossSequenceProcessor
from landmark_buffer import LandmarkFrame
from non_manual import (
    FACE_LEFT_BROW_MID,
    FACE_LEFT_EYE_OUTER,
    FACE_LEFT_EYE_TOP,
    FACE_NOSE_TIP,
    FACE_RIGHT_BROW_MID,
    FACE_RIGHT_EYE_OUTER,
    FACE_RIGHT_EYE_TOP,
    POSE_LEFT_EAR,
    POSE_LEFT_SHOULDER,
    POSE_NOSE,
    POSE_RIGHT_EAR,
    POSE_RIGHT_SHOULDER,
    NonManualMarkerAnalyzer,
    analyze_segment_markers,
)


def _face(
    *,
    brow_lift: float = 0.0,
    nose_x: float = 0.5,
) -> list[dict]:
    pts = [{"x": 0.5, "y": 0.5, "z": 0.0} for _ in range(468)]
    pts[FACE_LEFT_EYE_OUTER] = {"x": 0.4, "y": 0.4, "z": 0.0}
    pts[FACE_RIGHT_EYE_OUTER] = {"x": 0.6, "y": 0.4, "z": 0.0}
    pts[FACE_LEFT_EYE_TOP] = {"x": 0.43, "y": 0.38, "z": 0.0}
    pts[FACE_RIGHT_EYE_TOP] = {"x": 0.57, "y": 0.38, "z": 0.0}
    # Smaller y = higher eyebrow; baseline brow-to-eye distance = 0.04
    pts[FACE_LEFT_BROW_MID] = {"x": 0.43, "y": 0.34 - brow_lift, "z": 0.0}
    pts[FACE_RIGHT_BROW_MID] = {"x": 0.57, "y": 0.34 - brow_lift, "z": 0.0}
    pts[FACE_NOSE_TIP] = {"x": nose_x, "y": 0.46, "z": 0.0}
    return pts


def _pose(
    *,
    nose_x: float = 0.5,
    nose_z: float = 0.0,
    tilt_dy: float = 0.0,
    left_ear_x: float = 0.58,
    right_ear_x: float = 0.42,
) -> list[dict]:
    pts = [{"x": 0.5, "y": 0.5, "z": 0.0} for _ in range(33)]
    pts[POSE_NOSE] = {"x": nose_x, "y": 0.32, "z": nose_z}
    # In MediaPipe Pose facing the camera, person's left ear has larger x than right ear.
    pts[POSE_LEFT_EAR] = {"x": left_ear_x, "y": 0.32, "z": 0.0}
    pts[POSE_RIGHT_EAR] = {"x": right_ear_x, "y": 0.32 + tilt_dy, "z": 0.0}
    pts[POSE_LEFT_SHOULDER] = {"x": 0.65, "y": 0.55, "z": 0.0}
    pts[POSE_RIGHT_SHOULDER] = {"x": 0.35, "y": 0.55, "z": 0.0}
    return pts


class _Pred:
    def __init__(self, gloss: str, confidence: float = 0.9) -> None:
        self.gloss = [gloss]
        self.confidence = confidence
        self.is_ambiguous = False
        self.candidates = []


class TestNonManualMarkerAnalyzer(unittest.TestCase):
    def test_neutral_frames_produce_no_markers(self):
        frames = [
            LandmarkFrame(timestamp=i * 40, face=_face(), pose=_pose()) for i in range(10)
        ]
        markers = analyze_segment_markers(frames)
        self.assertFalse(markers.is_question)
        self.assertFalse(markers.is_negation)
        self.assertEqual(markers.cues, [])

    def test_mediapipe_left_ear_larger_x_straight_head_not_question(self):
        frames = [
            LandmarkFrame(
                timestamp=i * 40,
                face=_face(),
                pose=_pose(left_ear_x=0.60, right_ear_x=0.40, tilt_dy=0.0),
            )
            for i in range(10)
        ]
        markers = analyze_segment_markers(frames)
        self.assertFalse(markers.is_question)
        self.assertEqual(markers.question_confidence, 0.0)
        self.assertNotIn("head_tilt", markers.cues)

    def test_eyebrow_raise_detects_question(self):
        frames = [
            LandmarkFrame(timestamp=i * 40, face=_face(brow_lift=0.0), pose=_pose())
            for i in range(4)
        ]
        frames.extend(
            LandmarkFrame(timestamp=(4 + i) * 40, face=_face(brow_lift=0.015), pose=_pose())
            for i in range(6)
        )
        markers = analyze_segment_markers(frames)
        self.assertTrue(markers.is_question)
        self.assertFalse(markers.is_negation)
        self.assertIn("eyebrow_raise", markers.cues)
        self.assertGreaterEqual(markers.question_confidence, 0.5)

    def test_eyebrow_furrow_detects_question(self):
        frames = [
            LandmarkFrame(timestamp=i * 40, face=_face(brow_lift=0.0), pose=_pose())
            for i in range(4)
        ]
        frames.extend(
            LandmarkFrame(timestamp=(4 + i) * 40, face=_face(brow_lift=-0.012), pose=_pose())
            for i in range(6)
        )
        markers = analyze_segment_markers(frames)
        self.assertTrue(markers.is_question)
        self.assertIn("eyebrow_furrow", markers.cues)

    def test_head_tilt_and_forward_lean_detect_question(self):
        frames = [
            LandmarkFrame(timestamp=i * 40, face=_face(), pose=_pose(tilt_dy=0.0))
            for i in range(4)
        ]
        frames.extend(
            LandmarkFrame(
                timestamp=(4 + i) * 40, face=_face(), pose=_pose(tilt_dy=0.045, nose_z=-0.10)
            )
            for i in range(6)
        )
        markers = analyze_segment_markers(frames)
        self.assertTrue(markers.is_question)
        self.assertIn("head_tilt", markers.cues)

    def test_single_frame_spike_does_not_trigger_question(self):
        # Baseline + neutral frames, with only one transient spike (blink / jitter)
        frames = [
            LandmarkFrame(timestamp=i * 40, face=_face(), pose=_pose()) for i in range(10)
        ]
        frames[7] = LandmarkFrame(
            timestamp=7 * 40,
            face=_face(brow_lift=0.025),
            pose=_pose(tilt_dy=0.06, nose_z=-0.15),
        )
        markers = analyze_segment_markers(frames)
        self.assertFalse(markers.is_question)
        self.assertEqual(markers.cues, [])

    def test_horizontal_head_shake_detects_negation(self):
        xs = [0.50, 0.43, 0.50, 0.57, 0.50, 0.43, 0.50, 0.57, 0.50, 0.43]
        frames = [
            LandmarkFrame(timestamp=i * 40, face=_face(nose_x=x), pose=_pose(nose_x=x))
            for i, x in enumerate(xs)
        ]
        markers = analyze_segment_markers(frames)
        self.assertTrue(markers.is_negation)
        self.assertFalse(markers.is_question)
        self.assertIn("head_shake", markers.cues)
        self.assertGreaterEqual(markers.negation_confidence, 0.5)

    def test_steady_drift_without_reversals_is_not_negation(self):
        xs = [0.46, 0.48, 0.50, 0.52, 0.54, 0.55]
        frames = [
            LandmarkFrame(timestamp=i * 40, face=_face(nose_x=x), pose=_pose(nose_x=x))
            for i, x in enumerate(xs)
        ]
        markers = analyze_segment_markers(frames)
        self.assertFalse(markers.is_negation)

    def test_reset_clears_accumulated_state(self):
        analyzer = NonManualMarkerAnalyzer()
        xs = [0.50, 0.43, 0.57, 0.43, 0.57, 0.43]
        for i, x in enumerate(xs):
            analyzer.on_frame(LandmarkFrame(timestamp=i * 40, pose=_pose(nose_x=x)))
        self.assertTrue(analyzer.summarize().is_negation)

        analyzer.reset()
        self.assertFalse(analyzer.summarize().is_negation)


class TestGlossSequenceMarkerIntegration(unittest.TestCase):
    def test_markers_attach_to_sequence_and_reset_on_close(self):
        proc = GlossSequenceProcessor("s1")
        proc.add_prediction(_Pred("ՋՈՒՐ"), 0, 500)
        proc.set_non_manual_markers(
            is_question=True,
            is_negation=False,
            question_confidence=0.88,
            negation_confidence=0.0,
        )
        seq = proc.close(BOUNDARY_FINALIZE)
        self.assertIsNotNone(seq)
        self.assertTrue(seq.is_question)
        self.assertFalse(seq.is_negation)
        self.assertEqual(seq.question_confidence, 0.88)

        msg = seq.to_message()
        self.assertTrue(msg["isQuestion"])
        self.assertFalse(msg["isNegation"])
        self.assertEqual(msg["questionConfidence"], 0.88)

        # Subsequent utterance starts clean without bleeding markers
        proc.add_prediction(_Pred("ՀԱՑ"), 1000, 1500)
        seq2 = proc.close(BOUNDARY_FINALIZE)
        self.assertFalse(seq2.is_question)
        self.assertFalse(seq2.is_negation)


if __name__ == "__main__":
    unittest.main()
