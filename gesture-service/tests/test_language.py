"""Tests for the Armenian language variants hy-WM / hy-AM (KAN-43). No network, no model."""

import json
import unittest
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

import main
from backend_persistence import BackendPersistenceClient
from classification import (
    CandidateSign,
    ClassificationResult,
    localize_result,
    normalize_language,
)
from constants import DEFAULT_LANGUAGE, SUPPORTED_LANGUAGES
from gloss_sequence import GlossSequenceProcessor
from nlp import NLPService, SentenceResult, SentenceStatus
from nlp.prompt import SYSTEM_PROMPT, build_system_prompt
from session import Session, SessionRegistry
from spoter.label_map import (
    GLOSS_VARIANTS,
    RUSSIAN_TO_ARMENIAN_CORE,
    localize_gloss,
    to_canonical_gloss,
)

HELLO_AM, HELLO_WM = "ԲԱՐԵՎ", "ԲԱՐԵՒ"
THANKS_AM, THANKS_WM = "ՇՆՈՐՀԱԿԱԼՈՒԹՅՈՒՆ", "ՇՆՈՐՀԱԿԱԼՈՒԹԻՒՆ"


def result(glosses, confidence=0.9, candidates=None, ambiguous=False):
    return ClassificationResult(
        gloss=list(glosses),
        text=" ".join(glosses),
        confidence=confidence,
        model_name="spoter",
        model_version="v1",
        is_ambiguous=ambiguous,
        candidates=candidates or [],
    )


class TestGlossVariants(unittest.TestCase):
    def test_default_language_is_western_armenian(self):
        self.assertEqual(DEFAULT_LANGUAGE, "hy-WM")
        self.assertEqual(set(SUPPORTED_LANGUAGES), {"hy-WM", "hy-AM"})

    def test_examples_of_the_ticket(self):
        self.assertEqual(localize_gloss(HELLO_AM, "hy-WM"), HELLO_WM)
        self.assertEqual(localize_gloss(THANKS_AM, "hy-WM"), THANKS_WM)
        self.assertEqual(localize_gloss(HELLO_AM, "hy-AM"), HELLO_AM)
        self.assertEqual(localize_gloss(THANKS_AM, "hy-AM"), THANKS_AM)

    def test_every_vocabulary_word_is_mapped_for_both_variants(self):
        vocabulary = set(RUSSIAN_TO_ARMENIAN_CORE.values())
        for language in SUPPORTED_LANGUAGES:
            self.assertEqual(set(GLOSS_VARIANTS[language]), vocabulary, language)

    def test_variants_do_not_collide(self):
        """Mapping a word back to its canonical form is only safe when it is unambiguous."""
        for language, table in GLOSS_VARIANTS.items():
            self.assertEqual(len(set(table.values())), len(table), language)
        # A Western spelling is never another word's Eastern spelling.
        eastern = set(GLOSS_VARIANTS["hy-AM"].values())
        for canonical, western in GLOSS_VARIANTS["hy-WM"].items():
            if western != canonical:
                self.assertNotIn(western, eastern, western)

    def test_western_glosses_use_classical_orthography(self):
        for western in GLOSS_VARIANTS["hy-WM"].values():
            self.assertNotIn("ՅՈՒՆ", western)
            self.assertNotIn("ԵՎ", western)

    def test_mapping_works_from_either_variant(self):
        for canonical in set(RUSSIAN_TO_ARMENIAN_CORE.values()):
            western = localize_gloss(canonical, "hy-WM")
            self.assertEqual(localize_gloss(western, "hy-AM"), canonical)
            self.assertEqual(localize_gloss(western, "hy-WM"), western)
            self.assertEqual(to_canonical_gloss(western), canonical)

    def test_phrase_is_mapped_word_by_word(self):
        self.assertEqual(localize_gloss("ԲԱՐԵՎ ՁԵԶ", "hy-WM"), "ԲԱՐԵՒ ՁԵԶ")
        self.assertEqual(localize_gloss("ԲԱՐԵՎ ՋՈՒՐ", "hy-WM"), "ԲԱՐԵՒ ՋՈՒՐ")

    def test_unknown_gloss_is_unchanged(self):
        self.assertEqual(localize_gloss("UNKNOWN_7", "hy-WM"), "UNKNOWN_7")

    def test_unsupported_language_is_rejected(self):
        with self.assertRaises(ValueError):
            localize_gloss(HELLO_AM, "en")

    def test_normalize_language(self):
        self.assertEqual(normalize_language("hy-AM"), "hy-AM")
        self.assertEqual(normalize_language("hy-WM"), "hy-WM")
        for bad in (None, "", "en", "hy", 5):
            self.assertEqual(normalize_language(bad), "hy-WM")


class TestLocalizeResult(unittest.TestCase):
    def test_glosses_and_candidates_follow_the_language(self):
        res = result(
            [HELLO_AM],
            ambiguous=True,
            candidates=[CandidateSign(HELLO_AM, 0.5), CandidateSign(THANKS_AM, 0.4)],
        )
        western = localize_result(res, "hy-WM")
        assert western is not None
        self.assertEqual(western.gloss, [HELLO_WM])
        self.assertEqual(western.text, HELLO_WM)
        self.assertEqual([c.gloss for c in western.candidates], [HELLO_WM, THANKS_WM])
        self.assertTrue(western.is_ambiguous)
        # The original result is not changed.
        self.assertEqual(res.gloss, [HELLO_AM])

        eastern = localize_result(western, "hy-AM")
        assert eastern is not None
        self.assertEqual(eastern.gloss, [HELLO_AM])

    def test_none_stays_none(self):
        self.assertIsNone(localize_result(None, "hy-WM"))

    def test_mock_sentences_exist_in_both_variants(self):
        mock = ClassificationResult(
            gloss=["ԲԱՐԵՎ"], text="", confidence=0.5, model_name="mock", model_version="mock"
        )
        self.assertEqual(localize_result(mock, "hy-AM").text, "Բարև։")  # type: ignore[union-attr]
        self.assertEqual(localize_result(mock, "hy-WM").text, "Բարեւ։")  # type: ignore[union-attr]


class TestSessionLanguage(unittest.TestCase):
    def test_default_and_switch(self):
        session = SessionRegistry().get_or_create("s1")
        self.assertEqual(session.language, "hy-WM")
        session.set_language("hy-AM")
        self.assertEqual(session.language, "hy-AM")
        self.assertEqual(session.gloss_sequence.language, "hy-AM")

    def test_language_survives_reset(self):
        session = Session(session_id="s1")
        session.set_language("hy-AM")
        session.reset()
        self.assertEqual(session.language, "hy-AM")

    def test_sequence_glosses_are_written_in_the_session_language(self):
        for language, expected in (("hy-WM", HELLO_WM), ("hy-AM", HELLO_AM)):
            session = Session(session_id="s1")
            session.set_language(language)
            session.gloss_sequence.add_prediction(result([HELLO_AM]), 0, 400)
            sequence = session.gloss_sequence.close()
            assert sequence is not None
            self.assertEqual([t.gloss for t in sequence.tokens], [expected])
            self.assertEqual(sequence.language, language)
            message = sequence.to_message()
            self.assertEqual(message["language"], language)
            self.assertEqual(message["glossText"], expected)

    def test_switching_rewrites_the_open_utterance(self):
        processor = GlossSequenceProcessor("s1", language="hy-WM")
        processor.add_prediction(
            result(
                [THANKS_AM],
                ambiguous=True,
                candidates=[CandidateSign(HELLO_AM, 0.5), CandidateSign(THANKS_AM, 0.4)],
            ),
            0,
            400,
        )
        processor.set_language("hy-AM")
        sequence = processor.close()
        assert sequence is not None
        self.assertEqual(sequence.tokens[0].gloss, THANKS_AM)
        self.assertEqual([c["gloss"] for c in sequence.tokens[0].candidates], [HELLO_AM, THANKS_AM])
        self.assertEqual(sequence.language, "hy-AM")

    def test_repeated_variant_of_the_same_sign_is_merged(self):
        processor = GlossSequenceProcessor("s1", language="hy-WM")
        processor.add_prediction(result([HELLO_AM]), 0, 400)
        processor.add_prediction(result([HELLO_WM]), 450, 800)
        sequence = processor.close()
        assert sequence is not None
        self.assertEqual(len(sequence.tokens), 1)
        self.assertEqual(sequence.tokens[0].repeats, 2)


class RecordingProvider:
    name = "fake"
    model = "fake-1"

    def __init__(self):
        self.systems: list[str] = []
        self.users: list[str] = []

    def generate(self, system, user):
        self.systems.append(system)
        self.users.append(user)
        return json.dumps({"sentence": "Բարեւ։", "complete": True, "omitted": []})


class TestNlpLanguage(unittest.TestCase):
    def _sequence(self, language):
        processor = GlossSequenceProcessor("s1", language=language)
        processor.add_prediction(result([HELLO_AM]), 0, 400)
        sequence = processor.close()
        assert sequence is not None
        return sequence

    def test_prompt_asks_for_the_requested_variant(self):
        western = build_system_prompt("hy-WM")
        eastern = build_system_prompt("hy-AM")
        self.assertIn("WESTERN Armenian (hy-WM)", western)
        self.assertIn("classical", western)
        self.assertNotIn("EASTERN Armenian (hy-AM)", western)
        self.assertIn("EASTERN Armenian (hy-AM)", eastern)
        self.assertIn("reformed", eastern)
        self.assertNotIn("WESTERN Armenian (hy-WM)", eastern)
        self.assertEqual(SYSTEM_PROMPT, western)  # the default variant
        with self.assertRaises(ValueError):
            build_system_prompt("en")

    def test_generate_uses_the_language_argument(self):
        provider = RecordingProvider()
        service = NLPService(provider)  # type: ignore[arg-type]
        out = service.generate_sync(self._sequence("hy-WM"), [], "hy-AM")
        self.assertIn("EASTERN Armenian (hy-AM)", provider.systems[-1])
        self.assertEqual(out.language, "hy-AM")
        self.assertEqual(out.to_message()["language"], "hy-AM")
        self.assertEqual(out.status, SentenceStatus.OK)

    def test_generate_defaults_to_the_language_of_the_sequence(self):
        provider = RecordingProvider()
        service = NLPService(provider)  # type: ignore[arg-type]
        out = service.generate_sync(self._sequence("hy-AM"))
        self.assertIn("EASTERN Armenian (hy-AM)", provider.systems[-1])
        self.assertEqual(out.language, "hy-AM")

    def test_sentence_is_built_from_the_mapped_glosses(self):
        # Glosses recognized in one variant reach the LLM (and the fallback text) in the other.
        provider = RecordingProvider()
        service = NLPService(provider)  # type: ignore[arg-type]
        sequence = self._sequence("hy-AM")
        self.assertEqual(sequence.tokens[0].gloss, HELLO_AM)
        out = service.generate_sync(sequence, [], "hy-WM")
        self.assertEqual(out.gloss_text, HELLO_WM)
        self.assertIn(HELLO_WM, provider.users[-1])
        self.assertNotIn(HELLO_AM, provider.users[-1])
        self.assertEqual(sequence.tokens[0].gloss, HELLO_AM)  # the sequence is not modified
        self.assertIn("keep their words and spelling", provider.systems[-1])

    def test_fallback_result_keeps_the_language(self):
        out = NLPService(None).generate_sync(self._sequence("hy-WM"))
        self.assertEqual(out.status, SentenceStatus.FALLBACK)
        self.assertEqual(out.language, "hy-WM")
        self.assertEqual(out.text, HELLO_WM)

    def test_unsupported_language_is_rejected(self):
        with self.assertRaises(ValueError):
            NLPService(RecordingProvider()).generate_sync(self._sequence("hy-WM"), [], "en")  # type: ignore[arg-type]


class TestPersistenceLanguage(unittest.TestCase):
    def test_caption_payload_carries_the_language(self):
        client = BackendPersistenceClient(base_url="http://localhost:3000", service_key="k")
        with patch.object(client, "_enqueue") as enqueue:
            client.record_caption("s1", "Բարեւ։", [HELLO_WM], 0.9, "hy-AM")
            client.record_caption("s1", "Բարեւ։", [HELLO_WM])
        self.assertEqual(enqueue.call_args_list[0].args[1]["language"], "hy-AM")
        self.assertEqual(enqueue.call_args_list[1].args[1]["language"], "hy-WM")


class TestWebSocketLanguage(unittest.TestCase):
    def _connect(self, ws, session_id, language=None):
        message = {"type": "connect", "sessionId": session_id}
        if language is not None:
            message["language"] = language
        ws.send_json(message)
        self.assertEqual(ws.receive_json(), {"type": "state", "state": "listening"})
        self.assertEqual(ws.receive_json()["type"], "lifecycle")

    def test_connect_sets_the_session_language(self):
        client = TestClient(main.app)
        with client.websocket_connect("/ws") as ws:
            self._connect(ws, "lang-1", "hy-AM")
            self.assertEqual(main.registry.get_or_create("lang-1").language, "hy-AM")
        with client.websocket_connect("/ws") as ws:
            self._connect(ws, "lang-2")
            self.assertEqual(main.registry.get_or_create("lang-2").language, "hy-WM")
        with client.websocket_connect("/ws") as ws:
            self._connect(ws, "lang-3", "xx")
            self.assertEqual(main.registry.get_or_create("lang-3").language, "hy-WM")

    def test_language_message_switches_the_session(self):
        client = TestClient(main.app)
        with client.websocket_connect("/ws") as ws:
            self._connect(ws, "lang-4", "hy-WM")
            ws.send_json({"type": "language", "sessionId": "lang-4", "language": "hy-AM"})
            self.assertEqual(ws.receive_json(), {"type": "language", "language": "hy-AM"})
            self.assertEqual(main.registry.get_or_create("lang-4").language, "hy-AM")

            ws.send_json({"type": "language", "sessionId": "lang-4", "language": "en"})
            self.assertEqual(
                ws.receive_json(), {"type": "error", "message": "Unsupported language"}
            )
            self.assertEqual(main.registry.get_or_create("lang-4").language, "hy-AM")

    def test_sentence_and_persistence_use_the_session_language(self):
        """A finalized utterance is written, generated and stored in the selected variant."""
        recorded = MagicMock()
        seen: dict[str, object] = {}

        async def fake_generate(sequence, context=(), language=None):
            seen["language"] = language
            seen["gloss_text"] = sequence.gloss_text
            return SentenceResult(
                session_id=sequence.session_id,
                utterance_id=sequence.utterance_id,
                text="Բարև։",
                status=SentenceStatus.OK,
                gloss_text=sequence.gloss_text,
                language=language or "hy-WM",
            )

        session = main.registry.get_or_create("lang-5")
        session.set_language("hy-AM")
        session.gloss_sequence.add_prediction(result([HELLO_AM]), 0, 400)
        sequence = session.gloss_sequence.close()
        assert sequence is not None

        class FakeSocket:
            def __init__(self):
                self.sent: list[dict] = []

            async def send_text(self, text):
                self.sent.append(json.loads(text))

        import asyncio

        socket = FakeSocket()
        with (
            patch.object(main.nlp_service, "generate", new=fake_generate),
            patch.object(main.persistence, "record_caption", new=recorded),
        ):
            asyncio.run(main.send_sentence(socket, session, sequence))  # type: ignore[arg-type]

        self.assertEqual(seen["language"], "hy-AM")
        self.assertEqual(seen["gloss_text"], HELLO_AM)
        self.assertEqual(socket.sent[0]["language"], "hy-AM")
        self.assertEqual(recorded.call_args.args[-1], "hy-AM")


if __name__ == "__main__":
    unittest.main()
