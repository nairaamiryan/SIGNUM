"""KAN-44: the one-time dictionary export (scripts/export_dictionary.py)."""

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import export_dictionary as ed  # noqa: E402


def make_sample(frames=30, hands=True, shoulders=True):
    """A synthetic Slovo row: 33 pose points, 21 points per hand, optional masks."""
    pose, hand_0, hand_1 = [], [], []
    for t in range(frames):
        p = [[0.5, 0.5, 0.0] for _ in range(33)]
        if shoulders:
            p[11], p[12] = [0.6, 0.6, 0.0], [0.4, 0.6, 0.0]
        p[15] = [0.7, 0.5 - t * 0.005, 0.0]
        pose.append(p)
        hand_0.append([[0.7 + i * 0.001, 0.4, 0.0] for i in range(21)])
        hand_1.append([[0.3 + i * 0.001, 0.4, 0.0] for i in range(21)])
    visible = [hands] * frames
    return {
        "gloss": "привет",
        "pose": pose,
        "hand_0": hand_0,
        "hand_1": hand_1,
        "hand_0_mask": visible,
        "hand_1_mask": [False] * frames,
    }


class TestCatalog(unittest.TestCase):
    def test_catalog_covers_the_vocabulary_with_unique_ids(self):
        catalog = ed.build_catalog()
        self.assertEqual(len(catalog), len({e["am"] for e in catalog}))
        self.assertEqual(len(catalog), len({e["id"] for e in catalog}))
        self.assertGreater(len(catalog), 150)
        for entry in catalog:
            self.assertRegex(entry["id"], r"^[a-z0-9-]+$")
            self.assertIn(entry["category"], ed.CATEGORIES)
            self.assertTrue(entry["russian"])

    def test_variants_and_categories(self):
        by_am = {e["am"]: e for e in ed.build_catalog()}
        hello = by_am["ԲԱՐԵՎ"]
        self.assertEqual(hello["wm"], "ԲԱՐԵՒ")
        self.assertEqual(hello["category"], "greetings")
        self.assertEqual(by_am["ԳՐԵԼ"]["category"], "actions")
        self.assertEqual(by_am["ՄԱՅՐ"]["category"], "family")

    def test_public_catalog_has_no_russian_names(self):
        public = ed.catalog_json(ed.build_catalog())
        self.assertEqual(set(public[0]), {"id", "am", "wm", "category"})

    def test_slugify(self):
        self.assertEqual(ed.slugify("до свидания"), "do-svidaniya")
        self.assertEqual(ed.slugify("Привет"), "privet")


class TestSequences(unittest.TestCase):
    def test_quality_rejects_unusable_samples(self):
        self.assertIsNotNone(ed.sequence_quality(make_sample()))
        self.assertIsNone(ed.sequence_quality(make_sample(frames=3)))
        self.assertIsNone(ed.sequence_quality(make_sample(hands=False)))
        self.assertIsNone(ed.sequence_quality(make_sample(shoulders=False)))

    def test_animation_format(self):
        animation = ed.sequence_to_animation(make_sample(), "privet", "ԲԱՐԵՎ")
        self.assertEqual(animation["v"], 1)
        self.assertEqual(animation["fps"], ed.FPS)
        frames = animation["frames"]
        self.assertTrue(8 <= len(frames) <= ed.MAX_FRAMES)
        left, right, pose = frames[0]
        self.assertEqual(len(left), 42)
        self.assertIsNone(right)  # that hand is masked out
        self.assertEqual(len(pose), 24)
        self.assertTrue(all(isinstance(v, int) for v in left + pose))
        # centred on the neck, 1 unit (1000) = the shoulder width
        self.assertEqual(pose[2:4], [0, 0])
        self.assertAlmostEqual(abs(pose[12] - pose[14]), 1000, delta=5)
        json.dumps(animation)

    def test_long_sequences_are_thinned_out(self):
        animation = ed.sequence_to_animation(make_sample(frames=300), "x", "Ա")
        self.assertEqual(len(animation["frames"]), ed.MAX_FRAMES)

    def test_no_hand_is_an_error(self):
        with self.assertRaises(ValueError):
            ed.sequence_to_animation(make_sample(hands=False), "x", "Ա")


class TestDiagnostics(unittest.TestCase):
    def test_explains_unusable_rows_and_unknown_names(self):
        entry = {"russian": ["привет"]}
        bad = make_sample(hands=False)
        self.assertIn("hands not visible", ed.explain_missing(entry, lambda r: [bad]))

        def samples_for(russian):
            return []

        samples_for.names = ["привет", "мама"]
        text = ed.explain_missing({"russian": ["приветик"]}, samples_for)
        self.assertIn("not in the dataset", text)
        self.assertIn("привет", text)
        self.assertEqual(ed.assess_sequence(make_sample(frames=3))[1], "too short")


class TestAliases(unittest.TestCase):
    def test_uses_the_dataset_alias_of_a_sign(self):
        entry = {"id": "glaza", "am": "ԱՉՔԵՐ", "russian": ["глаза"]}
        asked = []

        def samples_for(russian):
            asked.append(russian)
            return [make_sample()] if russian == "глаз" else []

        animation = ed.best_animation(entry, samples_for)
        self.assertIsNotNone(animation)
        self.assertEqual(asked, ["глаза", "глаз"])


class TestNames(unittest.TestCase):
    def test_dataset_names_are_compared_loosely(self):
        self.assertEqual(ed._name_key("Привет!"), ed._name_key("привет"))
        self.assertEqual(ed._name_key(" Ёлка "), ed._name_key("елка"))
        self.assertEqual(ed._name_key(None), "")


class TestExport(unittest.TestCase):
    def test_export_writes_animations_manifest_and_catalog(self):
        def samples_for(russian):
            return [make_sample()] if russian == "привет" else []

        with tempfile.TemporaryDirectory() as tmp:
            out, catalog_path = Path(tmp) / "dictionary", Path(tmp) / "catalog.json"
            count, missing = ed.export(out, catalog_path, samples_for)
            self.assertEqual(count, 1)
            self.assertGreater(len(missing), 100)
            self.assertEqual(json.loads((out / "manifest.json").read_text()), {"privet": 30})
            # a second run skips signs that already have a file
            calls = []
            ed.export(out, catalog_path, lambda r: calls.append(r) or [])
            self.assertNotIn("привет", calls)
            self.assertEqual(json.loads((out / "manifest.json").read_text()), {"privet": 30})
            self.assertEqual(json.loads((out / "privet.json").read_text())["gloss"], "ԲԱՐԵՎ")
            # the catalog lists the signs that have an animation
            catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
            self.assertEqual([e["id"] for e in catalog], ["privet"])

    def test_catalog_only_does_not_touch_animations(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "dictionary"
            ed.export(out, Path(tmp) / "c.json", None)
            self.assertFalse(out.exists())

    def test_api_source_reads_rows(self):
        calls = []

        def fetch(url):
            calls.append(url)
            return {"rows": [{"row": make_sample()}]}

        rows = ed.samples_from_api("привет", fetch)
        self.assertEqual(len(rows), 1)
        self.assertIn("filter", calls[0])


if __name__ == "__main__":
    unittest.main()
