"""
Tests for Wikimedia ArSL gloss canonicalization, SPOTER landmark augmentations,
and pretrained weight transfer (including vocabulary expansion).
"""

from __future__ import annotations

import random
from pathlib import Path

import torch

from scripts.prepare_wikimedia_arsl import build_target_label_map, canonicalize_armenian_gloss
from scripts.train_spoter import _load_pretrained_weights
from spoter.augmentations import SpoterAugment, augment_raw_spoter_tensor, trim_idle_frames
from spoter.label_map import GlossLabelMap
from spoter.normalization import normalize_spoter_tensor
from spoter.spoter_model import SPOTER


def test_canonicalize_armenian_gloss_ligature_and_numbers() -> None:
    # `և` must become reformed `ԵՎ` (not `ԵՒ`) to match KAN-43 canonical glosses
    assert (
        canonicalize_armenian_gloss("File:Armenian Sign Language (ArSL) - բարև - hello.webm")
        == "ԲԱՐԵՎ"
    )
    assert (
        canonicalize_armenian_gloss(
            "File:Armenian Sign Language (ArSL) - աղմուկ (գոռգոռոց) - noise (loud voices).webm"
        )
        == "ԱՂՄՈՒԿ"
    )
    assert canonicalize_armenian_gloss("File:Armenian Sign Language (ArSL) - 100.webm") == "ՀԱՐՅՈՒՐ"
    assert canonicalize_armenian_gloss("File:Armenian Sign Language (ArSL) - 10000.webm") is None


def test_raw_and_normalized_augmentations_preserve_missing_sentinels() -> None:
    # Create a 20-frame raw (T, 54, 2) tensor where left hand is missing (0.0, 0.0)
    # and right hand + pose are visible.
    raw = torch.zeros((20, 54, 2), dtype=torch.float32)
    raw[2:18, 21:54, 0] = 0.45
    raw[2:18, 21:54, 1] = 0.55

    trimmed = trim_idle_frames(raw, min_frames=8)
    assert 8 <= trimmed.shape[0] <= 20

    rng = random.Random(123)
    aug_raw = augment_raw_spoter_tensor(trimmed, rng=rng, hand_Flicker_prob=0.0)
    assert aug_raw.ndim == 3 and aug_raw.shape[1:] == (54, 2)
    # Left hand was completely absent -> must remain (0.0, 0.0)
    assert torch.all(aug_raw[:, 0:21, :] == 0.0)

    norm = normalize_spoter_tensor(aug_raw).view(aug_raw.shape[0], 108)
    # After normalization, missing left hand is (-0.5, -0.5)
    transform = SpoterAugment(gaussian_std=0.002)
    aug_norm = transform(norm)
    assert aug_norm.ndim == 2 and aug_norm.shape[1] == 108
    aug_pts = aug_norm.view(-1, 54, 2)
    assert torch.allclose(aug_pts[:, 0:21, :], torch.full_like(aug_pts[:, 0:21, :], -0.5))


def test_pretrained_transfer_preserves_shared_gloss_heads(tmp_path: Path) -> None:
    old_map = GlossLabelMap(idx_to_gloss={0: "ԲԱՐԵՎ", 1: "ՋՈՒՐ"})
    src_model = SPOTER(
        num_classes=2, hidden_dim=18, nhead=3, num_encoder_layers=1, num_decoder_layers=1
    )
    with torch.no_grad():
        src_model.linear_class.weight[0].fill_(3.25)
        src_model.linear_class.bias[0] = 1.5
        src_model.linear_class.weight[1].fill_(-2.0)
        src_model.linear_class.bias[1] = -0.5

    ckpt_path = tmp_path / "pretrained.pth"
    torch.save(
        {
            "model_state_dict": src_model.state_dict(),
            "num_classes": 2,
            "hidden_dim": 18,
            "nhead": 3,
            "label_map": old_map.to_dict(),
        },
        ckpt_path,
    )

    # Expand vocabulary from 2 -> 3 classes with swapped indices
    entries = [
        {"gloss": "ԱԹՈՌ", "title": "t1", "url": "u1", "size": 1},
        {"gloss": "ԲԱՐԵՎ", "title": "t2", "url": "u2", "size": 1},
        {"gloss": "ՋՈՒՐ", "title": "t3", "url": "u3", "size": 1},
    ]
    base_path = tmp_path / "base_map.json"
    old_map.save(base_path)
    expanded_map = build_target_label_map("extended", entries, base_path)
    assert expanded_map.num_classes == 3
    assert expanded_map.encode("ԲԱՐԵՎ") == 0
    assert expanded_map.encode("ՋՈՒՐ") == 1
    assert expanded_map.encode("ԱԹՈՌ") == 2

    dst_model = SPOTER(
        num_classes=3, hidden_dim=18, nhead=3, num_encoder_layers=1, num_decoder_layers=1
    )
    _load_pretrained_weights(dst_model, ckpt_path, expanded_map, torch.device("cpu"))

    assert torch.allclose(dst_model.linear_class.weight[0], torch.full((18,), 3.25))
    assert float(dst_model.linear_class.bias[0].item()) == 1.5
    assert torch.allclose(dst_model.linear_class.weight[1], torch.full((18,), -2.0))
    assert float(dst_model.linear_class.bias[1].item()) == -0.5
