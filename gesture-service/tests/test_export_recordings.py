"""KAN-50: export of the collected landmark recordings (scripts/export_recordings.py)."""

import json
import math
import sys
import tempfile
import unittest
from pathlib import Path

import torch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import export_recordings as er  # noqa: E402

from landmark_buffer import LandmarkFrame  # noqa: E402
from spoter.label_map import GlossLabelMap  # noqa: E402
from spoter.normalization import normalize_spoter_tensor  # noqa: E402
from spoter.preprocessing import frames_to_spoter_tensor  # noqa: E402


def make_frames(count=12, left=False, right=True, pose=True, shift=0.0):
    """Compact frames like the website stores them; the right hand moves a little."""
    frames = []
    for t in range(count):
        p = [[0.5, 0.5] for _ in range(17)]
        p[0] = [0.5, 0.3]  # nose
        p[11], p[12] = [0.6, 0.55], [0.4, 0.55]  # shoulders
        p[15] = [0.62, 0.5]  # wrists
        p[16] = [0.38 + t * 0.002 + shift, 0.5]
        frames.append(
            {
                "l": [[0.62 + i * 0.002, 0.45] for i in range(21)] if left else None,
                "r": [[0.38 + t * 0.002 + i * 0.002 + shift, 0.45] for i in range(21)]
                if right
                else None,
                "p": p if pose else None,
            }
        )
    return frames


def make_recording(gloss="ԲԱՐԵՎ", rec_id="a", **kwargs):
    return {"id": rec_id, "gloss": gloss, "language": "hy-AM", "frames": make_frames(**kwargs)}


def many(gloss, count):
    return [make_recording(gloss, f"{gloss}-{i}", shift=i * 0.001) for i in range(count)]


class TestConversion(unittest.TestCase):
    def test_tensor_has_the_spoter_shape(self):
        tensor = er.recording_to_tensor(make_frames(12))
        self.assertEqual(tuple(tensor.shape), (12, 108))
        self.assertEqual(tensor.dtype, torch.float32)
        self.assertTrue(torch.isfinite(tensor).all())

    def test_matches_the_live_recognition_path(self):
        """The same landmarks give the same input whether they come live or from a recording."""
        frames = make_frames(10, left=True)
        live = [
            LandmarkFrame(
                timestamp=i * 100,
                left_hand=[{"x": x, "y": y} for x, y in f["l"]],
                right_hand=[{"x": x, "y": y} for x, y in f["r"]],
                pose=[{"x": x, "y": y} for x, y in f["p"]],
            )
            for i, f in enumerate(frames)
        ]
        expected = normalize_spoter_tensor(frames_to_spoter_tensor(live))
        expected = expected.view(expected.shape[0], -1)
        self.assertTrue(torch.allclose(er.recording_to_tensor(frames), expected, atol=1e-6))

    def test_a_hidden_hand_stays_zero_before_normalization(self):
        tensor = er.recording_to_tensor(make_frames(8, left=False, right=True))
        self.assertEqual(tuple(tensor.shape), (8, 108))


class TestValidation(unittest.TestCase):
    def test_accepts_a_good_recording(self):
        self.assertTrue(er.is_valid_recording(make_recording()))

    def test_rejects_recordings_without_hands(self):
        self.assertFalse(er.is_valid_recording(make_recording(left=False, right=False)))

    def test_rejects_short_and_malformed_recordings(self):
        self.assertFalse(er.is_valid_recording(make_recording(count=3)))
        self.assertFalse(er.is_valid_recording({"gloss": "ԲԱՐԵՎ", "frames": "x"}))
        self.assertFalse(er.is_valid_recording({"frames": make_frames()}))
        broken = make_recording()
        broken["frames"][2]["r"] = [[0.1, 0.1]]
        self.assertFalse(er.is_valid_recording(broken))


class TestGroupingAndSplit(unittest.TestCase):
    def test_signs_with_too_few_recordings_are_left_out(self):
        groups = er.group_by_gloss(many("ԲԱՐԵՎ", 5) + many("ԱՂ", 4), min_per_gloss=5)
        self.assertEqual(list(groups), ["ԲԱՐԵՎ"])

    def test_invalid_recordings_do_not_count(self):
        bad = [make_recording("ԱՂ", f"bad{i}", right=False) for i in range(5)]
        self.assertEqual(er.group_by_gloss(bad, min_per_gloss=5), {})

    def test_variants_of_a_gloss_are_counted_together(self):
        wm = [make_recording("ԲԱՐԵՒ", f"w{i}") for i in range(3)]
        groups = er.group_by_gloss(many("ԲԱՐԵՎ", 2) + wm, min_per_gloss=5)
        self.assertEqual(list(groups), ["ԲԱՐԵՎ"])

    def test_split_keeps_train_and_test_apart_and_is_repeatable(self):
        items = many("ԲԱՐԵՎ", 10)
        train, test = er.split_recordings(items, 0.2, seed=1)
        self.assertEqual((len(train), len(test)), (8, 2))
        self.assertFalse({r["id"] for r in train} & {r["id"] for r in test})
        again = er.split_recordings(list(reversed(items)), 0.2, seed=1)
        self.assertEqual([r["id"] for r in test], [r["id"] for r in again[1]])

    def test_five_recordings_leave_one_for_testing(self):
        train, test = er.split_recordings(many("ԲԱՐԵՎ", 5), 0.2, seed=0)
        self.assertEqual((len(train), len(test)), (4, 1))

    def test_a_single_recording_goes_to_training(self):
        train, test = er.split_recordings(many("ԲԱՐԵՎ", 1), 0.2, seed=0)
        self.assertEqual((len(train), len(test)), (1, 0))


class TestExport(unittest.TestCase):
    def setUp(self):
        self._dir = tempfile.TemporaryDirectory()
        self.out = Path(self._dir.name) / "out"
        self.addCleanup(self._dir.cleanup)

    def test_writes_files_that_train_spoter_reads(self):
        recordings = many("ԲԱՐԵՎ", 6) + many("ԱՂ", 5) + many("ՋՈՒՐ", 2)

        counts = er.export(recordings, self.out)

        self.assertEqual(counts, {"train": 9, "test": 2, "signs": 2})
        train = torch.load(self.out / "train.pt", weights_only=False)
        test = torch.load(self.out / "test.pt", weights_only=False)
        label_map = GlossLabelMap.load(self.out / "label_map.json")
        self.assertEqual(label_map.num_classes, 2)
        for tensor, label in train + test:
            self.assertEqual(tensor.shape[1], 108)
            self.assertIsInstance(label, int)
            self.assertIn(label, label_map.idx_to_gloss)
        self.assertEqual({label_map.decode(label) for _, label in train}, {"ԲԱՐԵՎ", "ԱՂ"})

    def test_keeps_the_class_indices_of_an_existing_label_map(self):
        existing = GlossLabelMap(idx_to_gloss={0: "ԱՅՈ", 7: "ԲԱՐԵՎ", 9: "ԱՂ"})
        path = Path(self._dir.name) / "model_label_map.json"
        existing.save(path)

        er.export(many("ԲԱՐԵՎ", 5) + many("ՋՈՒՐ", 5), self.out, label_map_path=path)

        train = torch.load(self.out / "train.pt", weights_only=False)
        self.assertEqual({label for _, label in train}, {7})  # ՋՈՒՐ is not in the map

    def test_merges_the_splits_of_another_folder(self):
        other = Path(self._dir.name) / "slovo"
        other.mkdir()
        torch.save([(torch.zeros(4, 108), 3)], other / "train.pt")
        torch.save([(torch.zeros(4, 108), 4)], other / "test.pt")
        existing = GlossLabelMap(idx_to_gloss={3: "ԱՅՈ", 4: "ԱՂ", 5: "ԲԱՐԵՎ"})
        path = Path(self._dir.name) / "lm.json"
        existing.save(path)

        er.export(many("ԲԱՐԵՎ", 5), self.out, label_map_path=path, merge_dir=other)

        train = torch.load(self.out / "train.pt", weights_only=False)
        test = torch.load(self.out / "test.pt", weights_only=False)
        self.assertEqual([label for _, label in train], [3, 5, 5, 5, 5])
        self.assertEqual([label for _, label in test], [4, 5])

    def test_merging_needs_a_label_map(self):
        with self.assertRaises(ValueError):
            er.export(many("ԲԱՐԵՎ", 5), self.out, merge_dir=Path(self._dir.name))


class TestInput(unittest.TestCase):
    def test_reads_a_list_or_the_endpoint_answer(self):
        with tempfile.TemporaryDirectory() as tmp:
            recs = many("ԱՂ", 2)
            as_list, as_page = Path(tmp, "a.json"), Path(tmp, "b.json")
            as_list.write_text(json.dumps(recs), encoding="utf-8")
            as_page.write_text(json.dumps({"total": 2, "recordings": recs}), encoding="utf-8")
            self.assertEqual(len(er.load_file(as_list)), 2)
            self.assertEqual(len(er.load_file(as_page)), 2)

    def test_fetches_every_page(self):
        recs = many("ԱՂ", 5)
        calls = []

        def fake_page(api_url, api_key, offset, limit):
            calls.append((api_url, api_key, offset, limit))
            return {"total": len(recs), "recordings": recs[offset : offset + limit]}

        original = er.fetch_page
        er.fetch_page = fake_page
        try:
            result = er.fetch_all("https://site/", "key", page_size=2)
        finally:
            er.fetch_page = original

        self.assertEqual(len(result), 5)
        self.assertEqual([c[2] for c in calls], [0, 2, 4])
        self.assertTrue(all(c[1] == "key" for c in calls))
        self.assertTrue(math.isclose(len(result), 5))


if __name__ == "__main__":
    unittest.main()
