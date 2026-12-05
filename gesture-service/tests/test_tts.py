"""Tests for Eastern & Western Armenian TTS Engine and /tts endpoint (KAN-42)."""

import io
import os
import sys
import unittest
import wave
from unittest.mock import MagicMock, patch

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from fastapi.testclient import TestClient

import main
from tts import TTSEngine, TTSError, normalize_eastern_armenian, number_to_eastern_armenian, pcm_to_wav_bytes


class TestEasternArmenianNormalization(unittest.TestCase):
    def test_number_conversion(self):
        self.assertEqual(number_to_eastern_armenian(0), "զրո")
        self.assertEqual(number_to_eastern_armenian(15), "տասնհինգ")
        self.assertEqual(number_to_eastern_armenian(42), "քառասուներկու")
        self.assertEqual(number_to_eastern_armenian(125), "հարյուր քսանհինգ")
        self.assertEqual(number_to_eastern_armenian(2005), "երկու հազար հինգ")

    def test_punctuation_and_numbers(self):
        self.assertEqual(
            normalize_eastern_armenian("Ես 2 ջուր եմ ուզում։"),
            "Ես երկու ջուր եմ ուզում.",
        )


class TestWavEncodingAndRouting(unittest.TestCase):
    def test_pcm_to_wav_bytes_produces_valid_wav(self):
        samples = np.linspace(-0.5, 0.5, 1600, dtype=np.float32)
        wav_data = pcm_to_wav_bytes(samples, 24000)
        with wave.open(io.BytesIO(wav_data), "rb") as wf:
            self.assertEqual(wf.getnchannels(), 1)
            self.assertEqual(wf.getsampwidth(), 2)
            self.assertEqual(wf.getframerate(), 24000)
            self.assertEqual(wf.getnframes(), 1600)

    def test_engine_routes_hy_wm_and_hy_am_and_defaults_to_wm(self):
        engine = TTSEngine()

        fake_wm_model = MagicMock()
        fake_wm_model.config.sampling_rate = 16000
        fake_wm_model.return_value = MagicMock(waveform=np.zeros((1, 800), dtype=np.float32))
        engine._wm_model = fake_wm_model
        engine._wm_tokenizer = MagicMock(return_value={"input_ids": [[1, 2]]})

        fake_am_model = MagicMock()
        fake_am_model.sample_rate = 24000
        fake_am_model.generate_audio.return_value = np.zeros(1200, dtype=np.float32)
        engine._am_model = fake_am_model
        engine._am_voice_state = {"voice": "cached"}

        # Default (None) -> hy-WM
        wm_wav = engine.synthesize("Բարեւ ձեզ։")
        with wave.open(io.BytesIO(wm_wav), "rb") as wf:
            self.assertEqual(wf.getframerate(), 16000)

        # Explicit hy-AM -> normalized + cached voice state at 24 kHz
        am_wav = engine.synthesize("Ես 3 գիրք ունեմ։", "hy-AM")
        fake_am_model.generate_audio.assert_called_once_with(
            {"voice": "cached"}, "Ես երեք գիրք ունեմ."
        )
        with wave.open(io.BytesIO(am_wav), "rb") as wf:
            self.assertEqual(wf.getframerate(), 24000)

    def test_engine_validation(self):
        engine = TTSEngine(max_text_length=10)
        with self.assertRaises(TTSError) as ctx_empty:
            engine.synthesize("   ", "hy-WM")
        self.assertEqual(ctx_empty.exception.code, "invalid_text")

        with self.assertRaises(TTSError) as ctx_lang:
            engine.synthesize("Բարեւ", "en")
        self.assertEqual(ctx_lang.exception.code, "unsupported_language")

        with self.assertRaises(TTSError) as ctx_len:
            engine.synthesize("ա" * 11, "hy-WM")
        self.assertEqual(ctx_len.exception.code, "invalid_text")


class TestTTSEndpoint(unittest.TestCase):
    def test_post_tts_returns_audio_wav_and_defaults_to_hy_wm(self):
        sample_wav = pcm_to_wav_bytes(np.zeros(400, dtype=np.float32), 16000)
        with patch.object(main.tts_engine, "synthesize", return_value=sample_wav) as mock_synth:
            client = TestClient(main.app)
            resp = client.post("/tts", json={"text": "Բարեւ ձեզ։"})

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.headers["content-type"], "audio/wav")
        self.assertEqual(resp.content, sample_wav)
        mock_synth.assert_called_once_with("Բարեւ ձեզ։", "hy-WM")

    def test_post_tts_rejects_unsupported_language(self):
        client = TestClient(main.app)
        resp = client.post("/tts", json={"text": "Hello", "lang": "en"})
        self.assertEqual(resp.status_code, 400)


if __name__ == "__main__":
    unittest.main()
