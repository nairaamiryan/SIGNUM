"""
Gesture classification using the SPOTER (Sign Pose-based Transformer) architecture.
Integrates trained SPOTER checkpoints for Armenian Sign Language recognition,
with automated body/hand pose normalization and graceful fallback to mock mode.
"""

from __future__ import annotations

import logging
import os
import random
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Optional

import torch
import torch.nn.functional as F

from constants import (
    AMBIGUITY_TOP_K,
    DEFAULT_AMBIGUITY_MARGIN,
    DEFAULT_CLASSIFICATION_CONFIDENCE_THRESHOLD,
    DEFAULT_LANGUAGE,
    DEFAULT_SPOTER_CHECKPOINT_PATH,
    DEFAULT_SPOTER_MODEL_NAME,
    DEFAULT_SPOTER_MODEL_VERSION,
    MOCK_CONFIDENCE,
    SUPPORTED_LANGUAGES,
)
from landmark_buffer import LandmarkFrame
from spoter.label_map import GlossLabelMap, localize_gloss
from spoter.normalization import normalize_spoter_tensor
from spoter.preprocessing import frames_to_spoter_tensor
from spoter.spoter_model import SPOTER

logger = logging.getLogger("gesture-service.classification")

# Environment / configuration
MODEL_NAME = os.environ.get("SPOTER_MODEL_NAME", DEFAULT_SPOTER_MODEL_NAME)
MODEL_VERSION = os.environ.get("SPOTER_MODEL_VERSION", DEFAULT_SPOTER_MODEL_VERSION)
CHECKPOINT_PATH = os.environ.get("SPOTER_CHECKPOINT_PATH", DEFAULT_SPOTER_CHECKPOINT_PATH)
CONFIDENCE_THRESHOLD = float(
    os.environ.get("SPOTER_CONFIDENCE_THRESHOLD", str(DEFAULT_CLASSIFICATION_CONFIDENCE_THRESHOLD))
)
AMBIGUITY_MARGIN = float(os.environ.get("SPOTER_AMBIGUITY_MARGIN", str(DEFAULT_AMBIGUITY_MARGIN)))

# Global model state
_model: Optional[SPOTER] = None
_label_map: Optional[GlossLabelMap] = None
_device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

# Mock fallback results when no checkpoint is present
# Glosses are canonical (hy-AM); `text` is the sentence in each language variant (KAN-43).
_MOCK_RESULTS: list[dict[str, Any]] = [
    {
        "gloss": ["ԵՍ", "ՋՈՒՐ", "ՈՒԶԵԼ"],
        "text": {"hy-AM": "Ես ջուր եմ ուզում։", "hy-WM": "Ես ջուր կ՚ուզեմ։"},
    },
    {"gloss": ["ԲԱՐԵՎ"], "text": {"hy-AM": "Բարև։", "hy-WM": "Բարեւ։"}},
    {
        "gloss": ["ՇՆՈՐՀԱԿԱԼՈՒԹՅՈՒՆ"],
        "text": {"hy-AM": "Շնորհակալություն։", "hy-WM": "Շնորհակալութիւն։"},
    },
]


@dataclass
class CandidateSign:
    """One of the top-K classification candidates (KAN-24)."""

    gloss: str
    confidence: float

    def to_dict(self) -> dict[str, Any]:
        return {"gloss": self.gloss, "confidence": round(self.confidence, 4)}


@dataclass
class ClassificationResult:
    gloss: list[str]
    text: str
    confidence: float
    model_name: str = MODEL_NAME
    model_version: str = MODEL_VERSION
    is_ambiguous: bool = False
    candidates: list[CandidateSign] = field(default_factory=list)


def normalize_language(value: Any) -> str:
    """A supported language code, or the default (hy-WM) for anything else."""
    return value if isinstance(value, str) and value in SUPPORTED_LANGUAGES else DEFAULT_LANGUAGE


def localize_result(
    result: Optional[ClassificationResult], language: str
) -> Optional[ClassificationResult]:
    """
    The result with its glosses (and candidate glosses) written in the session's
    language variant. The classifier always works with canonical glosses; this is
    applied just before a result is sent or stored. Returns a new object.
    """
    if result is None:
        return None
    glosses = [localize_gloss(g, language) for g in result.gloss]
    if result.model_name == "mock":
        # The mock sentences exist in both variants.
        for item in _MOCK_RESULTS:
            if item["gloss"] == result.gloss:
                result_text = item["text"][language]
                break
        else:
            result_text = " ".join(glosses)
    else:
        result_text = " ".join(glosses)
    return ClassificationResult(
        gloss=glosses,
        text=result_text,
        confidence=result.confidence,
        model_name=result.model_name,
        model_version=result.model_version,
        is_ambiguous=result.is_ambiguous,
        candidates=[
            CandidateSign(gloss=localize_gloss(c.gloss, language), confidence=c.confidence)
            for c in result.candidates
        ],
    )


def load_model(checkpoint_path: Optional[str] = None) -> bool:
    """
    Load SPOTER model checkpoint and associated label map into memory.
    Returns True if successfully loaded, False otherwise.
    """
    global _model, _label_map, MODEL_NAME, MODEL_VERSION, CHECKPOINT_PATH

    target_path = checkpoint_path or CHECKPOINT_PATH
    path = Path(target_path)

    if not path.is_file():
        logger.warning(
            "SPOTER checkpoint not found at '%s'. Running in fallback mock mode.",
            target_path,
            extra={"model_name": MODEL_NAME, "model_version": MODEL_VERSION},
        )
        _model = None
        _label_map = None
        return False

    try:
        checkpoint = torch.load(path, map_location=_device, weights_only=False)
        model = SPOTER.from_checkpoint(checkpoint, device=_device)
        num_classes = model.num_classes
        hidden_dim = model.hidden_dim

        label_map_data = checkpoint.get("label_map")
        if label_map_data:
            label_map = GlossLabelMap.from_dict(label_map_data)
        else:
            # Check for label_map.json next to checkpoint
            label_map_file = path.parent / "label_map.json"
            if label_map_file.exists():
                label_map = GlossLabelMap.load(label_map_file)
            else:
                raise ValueError(
                    "Checkpoint does not contain label map and label_map.json was not found."
                )

        _model = model
        _label_map = label_map
        MODEL_NAME = checkpoint.get("model_name", MODEL_NAME)
        MODEL_VERSION = checkpoint.get("model_version", MODEL_VERSION)

        logger.info(
            "Loaded SPOTER checkpoint: %s %s (%d classes, %d hidden_dim, device=%s) from %s",
            MODEL_NAME,
            MODEL_VERSION,
            num_classes,
            hidden_dim,
            _device,
            path,
            extra={"model_name": MODEL_NAME, "model_version": MODEL_VERSION, "audit": True},
        )
        return True

    except Exception:
        logger.exception("Failed to load SPOTER checkpoint from %s. Using fallback.", path)
        _model = None
        _label_map = None
        return False


def set_model(
    model: Optional[SPOTER], label_map: Optional[GlossLabelMap], name: str = "", version: str = ""
):
    """Explicitly set or reset active model (useful for testing and hot-reloading)."""
    global _model, _label_map, MODEL_NAME, MODEL_VERSION
    _model = model
    _label_map = label_map
    if name:
        MODEL_NAME = name
    if version:
        MODEL_VERSION = version


def is_model_loaded() -> bool:
    """Return whether a real SPOTER model is loaded and ready for inference."""
    return _model is not None and _label_map is not None


def classify_segment(frames: list[LandmarkFrame]) -> Optional[ClassificationResult]:
    """
    Classify a buffered gesture segment into a predicted Armenian gloss and confidence score.
    Uses trained SPOTER model when loaded; falls back to mock results otherwise.
    """
    if not frames:
        return None

    # Fallback mode when model is not available
    if not is_model_loaded():
        res = random.choice(_MOCK_RESULTS)
        return ClassificationResult(
            gloss=res["gloss"],
            text=res["text"][DEFAULT_LANGUAGE],
            confidence=MOCK_CONFIDENCE,
            model_name="mock",
            model_version="mock",
        )

    # Guaranteed by is_model_loaded() above; lets Mypy narrow the types.
    assert _model is not None and _label_map is not None

    # 1. Convert frames to (T, 54, 2) tensor
    raw_tensor = frames_to_spoter_tensor(frames)

    # 2. Apply SPOTER body + hand normalization
    norm_tensor = normalize_spoter_tensor(raw_tensor)

    # 3. Reshape to (T, 108)
    t_len = norm_tensor.shape[0]
    inputs = norm_tensor.view(t_len, -1).to(_device)

    # 4. Model inference
    with torch.no_grad():
        outputs = _model(inputs).expand(1, -1, -1)  # (1, 1, num_classes)
        probs = F.softmax(outputs[0], dim=-1)[0]  # (num_classes,)

    top_prob, pred_idx_tensor = torch.max(probs, dim=-1)
    confidence = float(top_prob.item())
    pred_idx = int(pred_idx_tensor.item())

    # 5. Top-K candidates and ambiguity detection (KAN-24)
    k = min(AMBIGUITY_TOP_K, probs.shape[0])
    top_probs, top_indices = torch.topk(probs, k, dim=-1)
    is_ambiguous = False
    candidates: list[CandidateSign] = []

    if k >= 2:
        margin = float((top_probs[0] - top_probs[1]).item())
        if margin < AMBIGUITY_MARGIN and confidence >= CONFIDENCE_THRESHOLD:
            is_ambiguous = True
            for i in range(k):
                cand_conf = float(top_probs[i].item())
                if cand_conf < CONFIDENCE_THRESHOLD:
                    break
                cand_idx = int(top_indices[i].item())
                cand_gloss = _label_map.decode(cand_idx)
                candidates.append(CandidateSign(gloss=cand_gloss, confidence=cand_conf))

    # 6. Confidence check
    if confidence < CONFIDENCE_THRESHOLD:
        logger.debug(
            "Confidence %.3f below threshold %.3f (predicted class %d)",
            confidence,
            CONFIDENCE_THRESHOLD,
            pred_idx,
        )
        return None

    # 7. Map class index to Armenian gloss
    armenian_gloss = _label_map.decode(pred_idx)

    logger.info(
        "Classified gesture: gloss=%s, confidence=%.3f, ambiguous=%s, model=%s, version=%s",
        armenian_gloss,
        confidence,
        is_ambiguous,
        MODEL_NAME,
        MODEL_VERSION,
        extra={
            "model_name": MODEL_NAME,
            "model_version": MODEL_VERSION,
            "confidence": confidence,
            "ambiguous": is_ambiguous,
        },
    )

    return ClassificationResult(
        gloss=[armenian_gloss],
        text=armenian_gloss,
        confidence=round(confidence, 4),
        model_name=MODEL_NAME,
        model_version=MODEL_VERSION,
        is_ambiguous=is_ambiguous,
        candidates=candidates,
    )


# Automatically attempt to load model on module import
load_model()
