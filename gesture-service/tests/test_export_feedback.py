"""KAN-47: export of the user corrections (scripts/export_feedback.py)."""

import json
import sys
import tempfile
import unittest
from pathlib import Path

import torch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import export_feedback as ef  # noqa: E402


def timed_frames(count=20, hand=True):
    """Frames every 100 ms with the right hand visible."""
    frames = []
    for i in range(count):
        pose = [[0.5, 0.5] for _ in range(17)]
        pose[0] = [0.5, 0.3]
        pose[11], pose[12] = [0.6, 0.55], [0.4, 0.55]
        frames.append(
            {
                "t": i * 100,
                "l": None,
                "r": [[0.4 + i * 0.002 + j * 0.002, 0.45] for j in range(21)] if hand else None,
                "p": pose,
            }
        )
    return frames


def feedback(fid="f", corrected=("ԲԱՐԵՎ",), spans=None, frames=None, language="hy-AM"):
    return {
        "id": fid,
        "language": language,
        "predictedText": "x",
        "predictedGlosses": ["ԱՂ"] * len(corrected or ()),
        "correctedText": None,
        "correctedGlosses": list(corrected) if corrected is not None else None,
        "landmarkSequence": timed_frames() if frames is None else frames,
        "glossSpans": spans,
        "createdAt": "2026-12-06T10:00:00.000Z",
    }


class TestFeedbackToRecordings(unittest.TestCase):
    def test_a_single_sign_uses_the_whole_utterance(self):
        recs = ef.feedback_to_recordings([feedback()])
        self.assertEqual(len(recs), 1)
        self.assertEqual(recs[0]["gloss"], "ԲԱՐԵՎ")
        self.assertEqual(len(recs[0]["frames"]), 20)

    def test_every_sign_is_cut_out_by_its_span(self):
        spans = [{"startMs": 0, "endMs": 900}, {"startMs": 1000, "endMs": 1900}]
        recs = ef.feedback_to_recordings([feedback(corrected=("ԲԱՐԵՎ", "ՋՈՒՐ"), spans=spans)])
        self.assertEqual([r["gloss"] for r in recs], ["ԲԱՐԵՎ", "ՋՈՒՐ"])
        self.assertEqual([len(r["frames"]) for r in recs], [10, 10])
        self.assertEqual(recs[1]["frames"][0]["t"], 1000)

    def test_the_label_is_the_corrected_sign_not_the_recognized_one(self):
        item = feedback(corrected=("ՋՈՒՐ",))
        item["predictedGlosses"] = ["ԱՂ"]
        self.assertEqual(ef.feedback_to_recordings([item])[0]["gloss"], "ՋՈՒՐ")

    def test_corrections_that_cannot_train_are_skipped(self):
        items = [
            feedback("a", corrected=None),  # text only
            {**feedback("b"), "landmarkSequence": None},  # no consent, no landmarks
            feedback("c", corrected=("ԲԱՐԵՎ", "ՋՈՒՐ")),  # two signs, no spans
            feedback("d", corrected=("ԲԱՐԵՎ",), spans=[{"startMs": 0, "endMs": 1}] * 2),
        ]
        self.assertEqual(ef.feedback_to_recordings(items), [])


class TestExport(unittest.TestCase):
    def test_writes_splits_that_train_spoter_reads(self):
        items = [feedback(f"f{i}") for i in range(6)] + [
            feedback(f"g{i}", ("ՋՈՒՐ",)) for i in range(2)
        ]
        recordings = ef.feedback_to_recordings(items)
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "out"
            counts = ef.er.export(recordings, out)
            train = torch.load(out / "train.pt", weights_only=False)
            test = torch.load(out / "test.pt", weights_only=False)

        self.assertEqual(counts["signs"], 1)  # ՋՈՒՐ has only 2 corrections
        self.assertEqual(len(train) + len(test), 6)
        for tensor, label in train + test:
            self.assertEqual(tensor.shape[1], 108)
            self.assertIsInstance(label, int)

    def test_a_word_outside_the_label_map_is_skipped_with_a_map_and_new_without_one(self):
        items = [feedback(f"n{i}", corrected=("ՄԱՅՐԻԿ",)) for i in range(5)]
        recordings = ef.feedback_to_recordings(items)
        with tempfile.TemporaryDirectory() as tmp:
            existing = ef.er.GlossLabelMap(idx_to_gloss={0: "ԱՅՈ"})
            path = Path(tmp) / "lm.json"
            existing.save(path)
            counts = ef.er.export(recordings, Path(tmp) / "with_map", label_map_path=path)
            fresh = ef.er.export(recordings, Path(tmp) / "fresh")
        self.assertEqual(counts["signs"], 0)
        self.assertEqual(fresh["signs"], 1)

    def test_main_reads_a_file_and_filters_the_language(self):
        items = [feedback(f"a{i}", language="hy-AM") for i in range(5)] + [
            feedback(f"w{i}", language="hy-WM") for i in range(3)
        ]
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "feedback.json"
            source.write_text(json.dumps({"total": 8, "feedback": items}), encoding="utf-8")
            out = Path(tmp) / "out"
            ef.main(["--input", str(source), "--language", "hy-AM", "--output_dir", str(out)])
            train = torch.load(out / "train.pt", weights_only=False)
            test = torch.load(out / "test.pt", weights_only=False)
        self.assertEqual(len(train) + len(test), 5)

    def test_main_stops_when_nothing_can_be_exported(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "feedback.json"
            source.write_text(json.dumps([feedback(frames=[])]), encoding="utf-8")
            with self.assertRaises(SystemExit):
                ef.main(["--input", str(source), "--output_dir", str(Path(tmp) / "out")])


class TestFetch(unittest.TestCase):
    def test_fetches_every_page_with_the_language(self):
        items = [feedback(f"f{i}") for i in range(5)]
        calls = []

        def fake_page(api_url, api_key, offset, limit, language=None):
            calls.append((offset, language))
            return {"total": 5, "feedback": items[offset : offset + limit]}

        original = ef.fetch_page
        ef.fetch_page = fake_page
        try:
            result = ef.fetch_all("https://site", "key", "hy-WM", page_size=2)
        finally:
            ef.fetch_page = original
        self.assertEqual(len(result), 5)
        self.assertEqual(calls, [(0, "hy-WM"), (2, "hy-WM"), (4, "hy-WM")])


if __name__ == "__main__":
    unittest.main()
