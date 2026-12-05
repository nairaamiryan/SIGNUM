"""
Data augmentation utilities for SPOTER sign language landmark sequences.

Provides two levels of augmentation:
1. `augment_raw_spoter_tensor`: Operates on raw unnormalized (T, 54, 2) MediaPipe
   tensors (where (0, 0) marks missing landmarks) BEFORE `normalize_spoter_tensor`.
   Used to synthesize realistic camera/signer variations from single-clip ArSL videos.
2. `SpoterAugment`: Callable PyTorch Dataset transform operating on normalized
   (T, 108) tensors (where (-0.5, -0.5) marks missing landmarks) on-the-fly during
   training to prevent overfitting.
"""

from __future__ import annotations

import math
import random
from typing import Optional

import numpy as np
import torch


def _resample_sequence(
    seq: np.ndarray,
    new_len: int,
    missing_val: float,
) -> np.ndarray:
    """
    Resample a (T, 54, 2) landmark sequence to `new_len` frames while avoiding
    interpolation artifacts across missing-landmark boundaries.
    """
    t_len = seq.shape[0]
    if t_len <= 1 or new_len == t_len:
        return seq.copy()

    new_len = max(4, new_len)
    positions = np.linspace(0.0, t_len - 1, new_len, dtype=np.float32)
    idx0 = np.floor(positions).astype(np.int64)
    idx1 = np.minimum(idx0 + 1, t_len - 1)
    alpha = (positions - idx0)[:, None, None]  # (new_len, 1, 1)

    p0 = seq[idx0]  # (new_len, 54, 2)
    p1 = seq[idx1]  # (new_len, 54, 2)

    valid0 = ~(
        np.isclose(p0[..., 0], missing_val, atol=1e-5)
        & np.isclose(p0[..., 1], missing_val, atol=1e-5)
    )
    valid1 = ~(
        np.isclose(p1[..., 0], missing_val, atol=1e-5)
        & np.isclose(p1[..., 1], missing_val, atol=1e-5)
    )
    both_valid = valid0 & valid1

    interp = (1.0 - alpha) * p0 + alpha * p1
    nearest = np.where((alpha < 0.5), p0, p1)
    out = np.where(both_valid[..., None], interp, nearest)
    return out.astype(np.float32)


def trim_idle_frames(raw_tensor: torch.Tensor, min_frames: int = 10) -> torch.Tensor:
    """
    Trim leading and trailing frames where neither hand is visible, keeping a small
    context margin (2 frames) so sign onset/offset transitions remain intact.
    """
    data = raw_tensor.detach().cpu().numpy()
    t_len = data.shape[0]
    if t_len <= min_frames:
        return raw_tensor

    hands = data[:, :42, :]  # (T, 42, 2)
    hand_visible = np.any((np.abs(hands[..., 0]) > 1e-5) | (np.abs(hands[..., 1]) > 1e-5), axis=1)
    active_indices = np.where(hand_visible)[0]
    if len(active_indices) < 4:
        return raw_tensor

    start = max(0, int(active_indices[0]) - 2)
    end = min(t_len, int(active_indices[-1]) + 3)
    if end - start < min_frames:
        return raw_tensor

    return raw_tensor[start:end].clone()


def augment_raw_spoter_tensor(
    raw_tensor: torch.Tensor,
    rng: Optional[random.Random] = None,
    speed_range: tuple[float, float] = (0.78, 1.25),
    max_angle_deg: float = 7.5,
    scale_range: tuple[float, float] = (0.90, 1.10),
    jitter_std: float = 0.0025,
    hand_Flicker_prob: float = 0.03,
) -> torch.Tensor:
    """
    Generate one augmented (T', 54, 2) raw MediaPipe landmark sequence prior to
    `normalize_spoter_tensor`. Missing landmarks at (0.0, 0.0) are preserved.
    """
    r = rng or random
    data = raw_tensor.detach().cpu().numpy().astype(np.float32, copy=True)
    t_len = data.shape[0]

    # 1. Slight boundary crop jitter when sequence is long enough
    if t_len >= 18:
        max_crop = max(1, int(0.08 * t_len))
        c_start = r.randint(0, max_crop)
        c_end = t_len - r.randint(0, max_crop)
        if c_end - c_start >= 8:
            data = data[c_start:c_end]
            t_len = data.shape[0]

    # 2. Temporal speed scaling
    speed = r.uniform(speed_range[0], speed_range[1])
    new_len = max(6, int(round(t_len / speed)))
    data = _resample_sequence(data, new_len=new_len, missing_val=0.0)
    t_len = data.shape[0]

    # 3. Spatial 2D rotation + anisotropic aspect scaling around (0.5, 0.5)
    angle_rad = math.radians(r.uniform(-max_angle_deg, max_angle_deg))
    cos_a = math.cos(angle_rad)
    sin_a = math.sin(angle_rad)
    sx = r.uniform(scale_range[0], scale_range[1])
    sy = r.uniform(scale_range[0], scale_range[1])
    tx = r.uniform(-0.02, 0.02)
    ty = r.uniform(-0.02, 0.02)

    valid = (np.abs(data[..., 0]) > 1e-6) | (np.abs(data[..., 1]) > 1e-6)
    cx, cy = 0.5, 0.5
    dx = (data[..., 0] - cx) * sx
    dy = (data[..., 1] - cy) * sy
    rot_x = cos_a * dx - sin_a * dy + cx + tx
    rot_y = sin_a * dx + cos_a * dy + cy + ty

    if jitter_std > 0:
        np_rng = np.random.default_rng(r.randint(0, 2**31 - 1))
        rot_x = rot_x + np_rng.normal(0.0, jitter_std, size=rot_x.shape).astype(np.float32)
        rot_y = rot_y + np_rng.normal(0.0, jitter_std, size=rot_y.shape).astype(np.float32)

    data[..., 0] = np.where(valid, rot_x, 0.0)
    data[..., 1] = np.where(valid, rot_y, 0.0)

    # 4. Occasional single-frame hand tracking flicker (simulates live webcam blur)
    if hand_Flicker_prob > 0 and t_len > 10:
        for t in range(1, t_len - 1):
            if r.random() < hand_Flicker_prob:
                if r.random() < 0.5:
                    data[t, 0:21, :] = 0.0
                else:
                    data[t, 21:42, :] = 0.0

    return torch.from_numpy(data)


class SpoterAugment:
    """
    On-the-fly training augmentation for normalized SPOTER sequences of shape (T, 108).
    Preserves the (-0.5, -0.5) sentinel coordinate of non-visible landmarks.
    """

    def __init__(
        self,
        gaussian_std: float = 0.002,
        speed_prob: float = 0.65,
        speed_range: tuple[float, float] = (0.82, 1.18),
        spatial_prob: float = 0.70,
        max_angle_deg: float = 6.0,
        scale_range: tuple[float, float] = (0.93, 1.07),
        shift_std: float = 0.015,
        frame_drop_prob: float = 0.35,
        max_frame_drop_ratio: float = 0.08,
    ):
        self.gaussian_std = gaussian_std
        self.speed_prob = speed_prob
        self.speed_range = speed_range
        self.spatial_prob = spatial_prob
        self.max_angle_deg = max_angle_deg
        self.scale_range = scale_range
        self.shift_std = shift_std
        self.frame_drop_prob = frame_drop_prob
        self.max_frame_drop_ratio = max_frame_drop_ratio

    def __call__(self, tensor: torch.Tensor) -> torch.Tensor:
        device = tensor.device
        dtype = tensor.dtype
        t_len = tensor.shape[0]
        pts = tensor.detach().cpu().numpy().reshape(t_len, 54, 2).astype(np.float32, copy=True)

        # 1. Temporal speed scaling
        if t_len >= 6 and random.random() < self.speed_prob:
            speed = random.uniform(self.speed_range[0], self.speed_range[1])
            new_len = max(5, int(round(t_len / speed)))
            pts = _resample_sequence(pts, new_len=new_len, missing_val=-0.5)
            t_len = pts.shape[0]

        # 2. Random frame drop
        if t_len >= 12 and random.random() < self.frame_drop_prob:
            drop_ratio = random.uniform(0.0, self.max_frame_drop_ratio)
            num_keep = max(6, int(round(t_len * (1.0 - drop_ratio))))
            if num_keep < t_len:
                keep_idx = sorted(random.sample(range(t_len), num_keep))
                pts = pts[keep_idx]
                t_len = pts.shape[0]

        active = ~(
            np.isclose(pts[..., 0], -0.5, atol=1e-5) & np.isclose(pts[..., 1], -0.5, atol=1e-5)
        )

        # 3. Spatial rotation, scaling, and slight translation around normalized origin (0, 0)
        if random.random() < self.spatial_prob:
            angle_rad = math.radians(random.uniform(-self.max_angle_deg, self.max_angle_deg))
            cos_a = math.cos(angle_rad)
            sin_a = math.sin(angle_rad)
            scale = random.uniform(self.scale_range[0], self.scale_range[1])
            tx = random.gauss(0.0, self.shift_std)
            ty = random.gauss(0.0, self.shift_std)

            x = pts[..., 0] * scale
            y = pts[..., 1] * scale
            rx = cos_a * x - sin_a * y + tx
            ry = sin_a * x + cos_a * y + ty
            pts[..., 0] = np.where(active, rx, -0.5)
            pts[..., 1] = np.where(active, ry, -0.5)

        # 4. Gaussian noise on active landmarks only
        if self.gaussian_std > 0:
            noise = np.random.normal(0.0, self.gaussian_std, size=pts.shape).astype(np.float32)
            pts = np.where(active[..., None], pts + noise, -0.5)

        out = pts.reshape(t_len, 108)
        return torch.from_numpy(out).to(device=device, dtype=dtype)

    def __repr__(self) -> str:
        return (
            f"{self.__class__.__name__}(gaussian_std={self.gaussian_std}, "
            f"speed_range={self.speed_range}, max_angle_deg={self.max_angle_deg})"
        )
