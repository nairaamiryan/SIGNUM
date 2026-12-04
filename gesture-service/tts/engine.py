"""
Armenian Text-to-Speech (TTS) engine (KAN-42).

Supports:
  * Western Armenian (hy-WM, default): `facebook/mms-tts-hyw` via `transformers`
    (`VitsModel` / `VitsTokenizer`) on CPU.
  * Eastern Armenian (hy-AM): `mnjoyan/pocket-tts-armenian` via `pocket-tts`
    on CPU (24 kHz) with `hy_text.py` normalization and cached startup voice
    prompt state.
"""

from __future__ import annotations

import io
import logging
import os
import threading
import wave
from typing import Any, Optional

import numpy as np
import torch

from constants import (
    DEFAULT_LANGUAGE,
    DEFAULT_TTS_MODEL_HY_AM,
    DEFAULT_TTS_MODEL_HY_WM,
    LANGUAGE_EASTERN,
    LANGUAGE_WESTERN,
    SUPPORTED_LANGUAGES,
    TTS_HY_AM_SAMPLE_RATE,
    TTS_HY_WM_SAMPLE_RATE,
    TTS_MAX_TEXT_LENGTH,
)
from tts.hy_text import normalize_eastern_armenian

logger = logging.getLogger("gesture-service.tts")


class TTSError(RuntimeError):
    """Raised when TTS validation or synthesis fails."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


def pcm_to_wav_bytes(waveform: Any, sample_rate: int) -> bytes:
    """Encode a 1D float32 [-1, 1] or int16 numpy/torch waveform as PCM WAV bytes."""
    arr = np.asarray(waveform, dtype=np.float32).squeeze()
    if arr.ndim != 1 or arr.size == 0:
        raise TTSError("synthesis_failed", "TTS model produced an empty waveform")
    clipped = np.clip(arr, -1.0, 1.0)
    pcm16 = (clipped * 32767.0).astype(np.int16)

    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(int(sample_rate))
        wf.writeframes(pcm16.tobytes())
    return buf.getvalue()


class TTSEngine:
    """CPU-based TTS engine routing between hy-WM and hy-AM Armenian models."""

    def __init__(
        self,
        *,
        model_hy_wm: str = DEFAULT_TTS_MODEL_HY_WM,
        model_hy_am: str = DEFAULT_TTS_MODEL_HY_AM,
        voice_prompt_path: str = "",
        max_text_length: int = TTS_MAX_TEXT_LENGTH,
    ) -> None:
        self.model_hy_wm = model_hy_wm
        self.model_hy_am = model_hy_am
        self.voice_prompt_path = voice_prompt_path.strip()
        self.max_text_length = max_text_length

        self._lock = threading.Lock()
        self._wm_model: Any = None
        self._wm_tokenizer: Any = None
        self._am_model: Any = None
        self._am_voice_state: Any = None

    @classmethod
    def from_env(cls) -> "TTSEngine":
        return cls(
            model_hy_wm=os.environ.get("TTS_MODEL_HY_WM", DEFAULT_TTS_MODEL_HY_WM),
            model_hy_am=os.environ.get("TTS_MODEL_HY_AM", DEFAULT_TTS_MODEL_HY_AM),
            voice_prompt_path=os.environ.get("TTS_VOICE_PROMPT_PATH", ""),
        )

    def preload(self) -> None:
        """Optionally preload both TTS models on startup without failing boot."""
        for loader in (self._ensure_wm_loaded, self._ensure_am_loaded):
            try:
                loader()
            except Exception as exc:
                logger.warning("TTS preload skipped: %s", exc)

    def _ensure_wm_loaded(self) -> None:
        if self._wm_model is not None and self._wm_tokenizer is not None:
            return
        with self._lock:
            if self._wm_model is not None and self._wm_tokenizer is not None:
                return
            try:
                from transformers import VitsModel, VitsTokenizer
            except ImportError as exc:
                raise TTSError(
                    "model_unavailable", "transformers package is not installed"
                ) from exc
            try:
                self._wm_tokenizer = VitsTokenizer.from_pretrained(self.model_hy_wm)
                self._wm_model = VitsModel.from_pretrained(self.model_hy_wm)
                self._wm_model.eval()
            except Exception as exc:
                raise TTSError(
                    "model_unavailable", f"Failed to load hy-WM TTS model: {exc}"
                ) from exc

    def _ensure_am_loaded(self) -> None:
        if self._am_model is not None:
            return
        with self._lock:
            if self._am_model is not None:
                return
            try:
                from pocket_tts import TTSModel
            except ImportError as exc:
                raise TTSError(
                    "model_unavailable", "pocket-tts package is not installed"
                ) from exc
            try:
                self._am_model = TTSModel.load_model(self.model_hy_am)
                if self.voice_prompt_path and hasattr(
                    self._am_model, "get_state_for_audio_prompt"
                ):
                    self._am_voice_state = self._am_model.get_state_for_audio_prompt(
                        self.voice_prompt_path
                    )
                elif hasattr(self._am_model, "get_state_for_audio_prompt"):
                    self._am_voice_state = self._am_model.get_state_for_audio_prompt(None)
            except Exception as exc:
                raise TTSError(
                    "model_unavailable", f"Failed to load hy-AM TTS model: {exc}"
                ) from exc

    def _synthesize_wm(self, text: str) -> bytes:
        self._ensure_wm_loaded()
        inputs = self._wm_tokenizer(text, return_tensors="pt")
        with torch.no_grad():
            output = self._wm_model(**inputs).waveform
        waveform = output.detach().cpu().numpy() if hasattr(output, "detach") else output
        sr = int(
            getattr(getattr(self._wm_model, "config", None), "sampling_rate", TTS_HY_WM_SAMPLE_RATE)
        )
        return pcm_to_wav_bytes(waveform, sr)

    def _synthesize_am(self, text: str) -> bytes:
        self._ensure_am_loaded()
        normalized = normalize_eastern_armenian(text)
        if not normalized:
            raise TTSError("invalid_text", "Text cannot be empty")
        if hasattr(self._am_model, "generate_audio"):
            audio = self._am_model.generate_audio(self._am_voice_state, normalized)
        else:
            audio = self._am_model(normalized)
        if hasattr(audio, "detach"):
            audio = audio.detach().cpu().numpy()
        sr = int(getattr(self._am_model, "sample_rate", TTS_HY_AM_SAMPLE_RATE))
        return pcm_to_wav_bytes(audio, sr)

    def synthesize(self, text: str, lang: Optional[str] = None) -> bytes:
        """Synthesize Armenian speech to WAV bytes in the requested variant."""
        selected_lang = (lang or DEFAULT_LANGUAGE).strip()
        if selected_lang not in SUPPORTED_LANGUAGES:
            raise TTSError("unsupported_language", f"Unsupported language: {selected_lang}")

        cleaned = (text or "").strip()
        if not cleaned:
            raise TTSError("invalid_text", "Text cannot be empty")
        if len(cleaned) > self.max_text_length:
            raise TTSError(
                "invalid_text",
                f"Text exceeds maximum length of {self.max_text_length} characters",
            )

        if selected_lang == LANGUAGE_WESTERN:
            return self._synthesize_wm(cleaned)
        if selected_lang == LANGUAGE_EASTERN:
            return self._synthesize_am(cleaned)
        raise TTSError("unsupported_language", f"Unsupported language: {selected_lang}")
