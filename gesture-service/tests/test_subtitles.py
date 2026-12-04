"""Tests for Offline Video Subtitle Generation (KAN-49)."""

import os
import sys
import unittest
from unittest.mock import AsyncMock, patch

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from fastapi.testclient import TestClient

import main
from classification import ClassificationResult
from nlp import SentenceResult, SentenceStatus


def _hand(x: float, y: float) -> list[dict]:
    return [{"x": x + 0.01 * i, "y": y + 0.01 * i, "z": 0.0} for i in range(21)]


def _pose(wrist_y: float = 0.4) -> list[dict]:
    pts = [{"x": 0.5, "y": 0.3, "z": 0.0} for _ in range(33)]
    pts[11] = {"x": 0.6, "y": 0.35, "z": 0.0}
    pts[12] = {"x": 0.4, "y": 0.35, "z": 0.0}
    pts[23]["y"] = pts[24]["y"] = 0.7
    pts[15]["y"] = pts[16]["y"] = wrist_y
    return pts


class TestOfflineSubtitlesEndpoint(unittest.TestCase):
    def test_post_subtitles_generates_timestamped_armenian_cues(self):
        fake_cls = ClassificationResult(
            text="ԲԱՐԵՒ",
            gloss=["ԲԱՐԵՒ"],
            confidence=0.91,
            model_name="spoter_arsl",
            model_version="v1",
        )
        fake_sentence = SentenceResult(
            session_id="offline-video",
            utterance_id=1,
            text="Բարեւ ձեզ։",
            status=SentenceStatus.OK,
            gloss_text="ԲԱՐԵՒ",
            warnings=[],
            provider="gemini",
            model="gemini-3.5-flash-lite",
            latency_ms=10,
            language="hy-WM",
        )

        frames = [
            {
                "timestamp": i * 100,
                "leftHand": _hand(0.35, 0.45),
                "rightHand": _hand(0.45 + 0.03 * i, 0.45 - 0.02 * i),
                "pose": _pose(),
            }
            for i in range(10)
        ]

        with (
            patch("continuous.classify_segment", return_value=fake_cls),
            patch("subtitles.classify_segment", return_value=fake_cls),
            patch.object(main.nlp_service, "generate", new=AsyncMock(return_value=fake_sentence)),
        ):
            client = TestClient(main.app)
            resp = client.post("/subtitles", json={"frames": frames, "language": "hy-WM"})

        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["language"], "hy-WM")
        self.assertGreaterEqual(len(data["cues"]), 1)
        cue = data["cues"][0]
        self.assertEqual(cue["text"], "Բարեւ ձեզ։")
        self.assertEqual(cue["glosses"], ["ԲԱՐԵՒ"])
        self.assertGreaterEqual(cue["endMs"], cue["startMs"] + 500)

    def test_post_subtitles_rejects_invalid_language(self):
        client = TestClient(main.app)
        resp = client.post(
            "/subtitles",
            json={"frames": [{"timestamp": 0}], "language": "en"},
        )
        self.assertEqual(resp.status_code, 400)


if __name__ == "__main__":
    unittest.main()
