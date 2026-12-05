"""
Train the SPOTER (Sign Pose-based Transformer) model on sign language landmark data.
Reference: Boháček & Hrúz, WACV 2022.
"""

from __future__ import annotations

import argparse
import logging
import os
import random
import sys
from pathlib import Path
from typing import List, Tuple

os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")

import numpy as np
import torch
import torch.nn as nn
import torch.optim as optim
from torch.utils.data import DataLoader, Dataset

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from spoter.augmentations import SpoterAugment
from spoter.gaussian_noise import GaussianNoise
from spoter.label_map import GlossLabelMap
from spoter.spoter_model import SPOTER

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("train_spoter")


class LandmarkDataset(Dataset):
    def __init__(self, data: List[Tuple[torch.Tensor, int]], transform=None):
        self.data = data
        self.transform = transform

    def __len__(self) -> int:
        return len(self.data)

    def __getitem__(self, idx: int) -> Tuple[torch.Tensor, int]:
        tensor, label = self.data[idx]
        if self.transform is not None:
            tensor = self.transform(tensor)
        return tensor, label


def collate_single(batch):
    # For batch_size=1: returns (tensor, label, None)
    tensor, label = batch[0]
    return tensor, torch.tensor([label], dtype=torch.long), None


def collate_padded(batch):
    # For batch_size > 1: pad sequences to max length in batch and build padding mask
    tensors, labels = zip(*batch)
    max_len = max(t.shape[0] for t in tensors)
    hidden_dim = tensors[0].shape[1]
    batch_size = len(tensors)

    padded = torch.zeros((batch_size, max_len, hidden_dim), dtype=torch.float32)
    pad_mask = torch.ones((batch_size, max_len), dtype=torch.bool)
    for i, t in enumerate(tensors):
        seq_len = t.shape[0]
        padded[i, :seq_len, :] = t
        pad_mask[i, :seq_len] = False

    return padded, torch.tensor(labels, dtype=torch.long), pad_mask


def evaluate(model: nn.Module, loader: DataLoader, criterion: nn.Module, device: torch.device):
    model.eval()
    total_loss = 0.0
    correct = 0
    total = 0

    with torch.no_grad():
        for inputs, labels, pad_mask in loader:
            inputs = inputs.to(device)
            labels = labels.to(device)
            if pad_mask is not None:
                pad_mask = pad_mask.to(device)

            if inputs.dim() == 2:
                # Shape (T, 108)
                outputs = model(inputs).expand(1, -1, -1)  # (1, 1, num_classes)
                loss = criterion(outputs[0], labels)
                pred = torch.argmax(outputs[0], dim=-1)
                correct += int((pred == labels).sum().item())
                total += 1
            else:
                # Batched: (B, T, 108)
                outputs = model(inputs, src_key_padding_mask=pad_mask)  # (B, 1, num_classes)
                logits = outputs.squeeze(1)  # (B, num_classes)
                loss = criterion(logits, labels)
                pred = torch.argmax(logits, dim=-1)
                correct += int((pred == labels).sum().item())
                total += labels.size(0)

            total_loss += loss.item()

    avg_loss = total_loss / max(1, len(loader))
    acc = correct / max(1, total)
    return avg_loss, acc


def _load_pretrained_weights(
    model: SPOTER,
    pretrained_path: Path,
    target_label_map: GlossLabelMap,
    device: torch.device,
) -> None:
    """
    Load pretrained SPOTER weights for fine-tuning.
    Transfers all Transformer backbone parameters and copies classifier head rows
    for every Armenian gloss shared between the pretrained checkpoint and `target_label_map`.
    """
    if not pretrained_path.exists():
        raise FileNotFoundError(f"Pretrained checkpoint not found at {pretrained_path}")

    logger.info("Loading pretrained weights from %s ...", pretrained_path)
    ckpt = torch.load(pretrained_path, map_location=device, weights_only=False)
    src_state = ckpt.get("model_state_dict", ckpt)
    dst_state = model.state_dict()

    copied_backbone = 0
    for key, src_param in src_state.items():
        if key.startswith("linear_class."):
            continue
        if key in dst_state and dst_state[key].shape == src_param.shape:
            dst_state[key] = src_param.to(dtype=dst_state[key].dtype, device=dst_state[key].device)
            copied_backbone += 1

    # Transfer matching class rows in `linear_class` via Armenian gloss name lookup
    copied_classes = 0
    old_lm_dict = ckpt.get("label_map")
    src_w = src_state.get("linear_class.weight")
    src_b = src_state.get("linear_class.bias")

    if old_lm_dict and src_w is not None and src_b is not None:
        old_lm = GlossLabelMap.from_dict(old_lm_dict)
        for old_idx, gloss in old_lm.idx_to_gloss.items():
            if gloss in target_label_map.gloss_to_idx and old_idx < src_w.shape[0]:
                new_idx = target_label_map.encode(gloss)
                if dst_state["linear_class.weight"].shape[1] == src_w.shape[1]:
                    dst_state["linear_class.weight"][new_idx] = src_w[old_idx].to(
                        dtype=dst_state["linear_class.weight"].dtype,
                        device=dst_state["linear_class.weight"].device,
                    )
                    dst_state["linear_class.bias"][new_idx] = src_b[old_idx].to(
                        dtype=dst_state["linear_class.bias"].dtype,
                        device=dst_state["linear_class.bias"].device,
                    )
                    copied_classes += 1
    elif (
        src_w is not None
        and src_b is not None
        and src_w.shape == dst_state["linear_class.weight"].shape
    ):
        dst_state["linear_class.weight"] = src_w.to(
            dtype=dst_state["linear_class.weight"].dtype,
            device=dst_state["linear_class.weight"].device,
        )
        dst_state["linear_class.bias"] = src_b.to(
            dtype=dst_state["linear_class.bias"].dtype,
            device=dst_state["linear_class.bias"].device,
        )
        copied_classes = src_w.shape[0]

    model.load_state_dict(dst_state)
    logger.info(
        "Transferred %d backbone tensors and %d/%d classifier head classes from checkpoint.",
        copied_backbone,
        copied_classes,
        target_label_map.num_classes,
    )


def _set_backbone_trainable(model: SPOTER, trainable: bool) -> None:
    for name, param in model.named_parameters():
        if not name.startswith("linear_class."):
            param.requires_grad = trainable


def train(args):
    # Set random seeds
    random.seed(args.seed)
    np.random.seed(args.seed)
    torch.manual_seed(args.seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(args.seed)

    # Determine device
    if torch.cuda.is_available() and not args.force_cpu:
        device = torch.device("cuda")
        gpu_name = torch.cuda.get_device_name(0)
        gpu_mem = torch.cuda.get_device_properties(0).total_memory / (1024**2)
        logger.info("Using CUDA GPU: %s (%.0f MB VRAM)", gpu_name, gpu_mem)
    elif torch.backends.mps.is_available() and not args.force_cpu:
        device = torch.device("mps")
        logger.info("Using Apple Silicon MPS GPU.")
    else:
        if getattr(args, "require_gpu", False):
            raise RuntimeError(
                "GPU requested (--require_gpu), but neither CUDA nor Apple MPS GPU is available."
            )
        device = torch.device("cpu")
        logger.info("Using CPU device.")

    # Load Label Map
    label_map_path = Path(args.label_map)
    if not label_map_path.exists():
        raise FileNotFoundError(f"Label map not found at {label_map_path}")
    label_map = GlossLabelMap.load(label_map_path)
    num_classes = label_map.num_classes
    logger.info("Loaded label map with %d classes.", num_classes)

    # Load Data
    train_path = Path(args.train_data)
    test_path = Path(args.test_data)

    if not train_path.exists():
        raise FileNotFoundError(f"Train data not found at {train_path}")

    logger.info("Loading training data from %s...", train_path)
    train_samples = torch.load(train_path, weights_only=False)
    logger.info("Loaded %d training samples.", len(train_samples))

    if test_path.exists():
        logger.info("Loading test data from %s...", test_path)
        test_samples = torch.load(test_path, weights_only=False)
        logger.info("Loaded %d test samples.", len(test_samples))
    else:
        # Split 20% from train if test_data not provided
        val_size = max(1, int(0.2 * len(train_samples)))
        test_samples = train_samples[-val_size:]
        train_samples = train_samples[:-val_size]
        logger.info("Split validation set: %d train, %d val", len(train_samples), len(test_samples))

    # Datasets and Loaders
    if getattr(args, "no_spoter_augment", False):
        aug = GaussianNoise(mean=0.0, std=args.gaussian_std) if args.gaussian_std > 0 else None
    else:
        aug = SpoterAugment(gaussian_std=args.gaussian_std)
    train_ds = LandmarkDataset(train_samples, transform=aug)
    val_ds = LandmarkDataset(test_samples, transform=None)

    collate_fn = collate_single if args.batch_size == 1 else collate_padded
    train_loader = DataLoader(
        train_ds, batch_size=args.batch_size, shuffle=True, collate_fn=collate_fn
    )
    val_loader = DataLoader(
        val_ds, batch_size=args.batch_size, shuffle=False, collate_fn=collate_fn
    )

    # Model
    model = SPOTER(
        num_classes=num_classes,
        hidden_dim=args.hidden_dim,
        nhead=args.nhead,
        num_encoder_layers=args.num_encoder_layers,
        num_decoder_layers=args.num_decoder_layers,
        dropout=getattr(args, "dropout", 0.1),
    )
    model.to(device)
    if device.type == "mps":
        # PyTorch MPS fused scaled_dot_product_attention does not support attention dropout > 0;
        # keep FFN/residual dropouts active while zeroing MHA attention-weight dropout for MPS speed.
        for mod in model.modules():
            if isinstance(mod, nn.MultiheadAttention):
                mod.dropout = 0.0

    pretrained_arg = getattr(args, "pretrained", None)
    if pretrained_arg:
        _load_pretrained_weights(model, Path(pretrained_arg), label_map, device)

    freeze_epochs = getattr(args, "freeze_backbone_epochs", 0)
    if freeze_epochs > 0:
        logger.info("Freezing Transformer backbone for first %d epoch(s).", freeze_epochs)
        _set_backbone_trainable(model, False)

    # Optimizer, Criterion, Scheduler
    label_smoothing = getattr(args, "label_smoothing", 0.0)
    criterion = nn.CrossEntropyLoss(label_smoothing=label_smoothing)
    weight_decay = getattr(args, "weight_decay", 1e-4)
    if args.optimizer.lower() == "adamw":
        optimizer = optim.AdamW(model.parameters(), lr=args.lr, weight_decay=weight_decay)
    else:
        optimizer = optim.SGD(model.parameters(), lr=args.lr, momentum=0.9, nesterov=True)

    scheduler = optim.lr_scheduler.ReduceLROnPlateau(
        optimizer, mode="max", factor=args.scheduler_factor, patience=args.scheduler_patience
    )

    out_dir = Path(args.output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    checkpoint_path = out_dir / f"{args.model_name}_{args.model_version}.pth"

    best_val_acc = 0.0
    logger.info("Starting training for %d epochs...", args.epochs)

    grad_clip = getattr(args, "grad_clip", 1.0)

    for epoch in range(1, args.epochs + 1):
        if freeze_epochs > 0 and epoch == freeze_epochs + 1:
            logger.info("Unfreezing Transformer backbone at epoch %d.", epoch)
            _set_backbone_trainable(model, True)
            # Reset best_val_acc so unfrozen full-vocabulary checkpoints are saved
            # rather than being blocked by frozen-backbone Slovo-only epoch 1 score.
            best_val_acc = 0.0

        model.train()
        if freeze_epochs > 0 and epoch <= freeze_epochs:
            model.transformer.eval()
        running_loss = 0.0
        train_correct = 0
        train_total = 0

        for inputs, labels, pad_mask in train_loader:
            inputs = inputs.to(device)
            labels = labels.to(device)
            if pad_mask is not None:
                pad_mask = pad_mask.to(device)

            optimizer.zero_grad()

            if inputs.dim() == 2:
                outputs = model(inputs).expand(1, -1, -1)  # (1, 1, num_classes)
                loss = criterion(outputs[0], labels)
                pred = torch.argmax(outputs[0], dim=-1)
                train_correct += int((pred == labels).sum().item())
                train_total += 1
            else:
                outputs = model(inputs, src_key_padding_mask=pad_mask)  # (B, 1, num_classes)
                logits = outputs.squeeze(1)
                loss = criterion(logits, labels)
                pred = torch.argmax(logits, dim=-1)
                train_correct += int((pred == labels).sum().item())
                train_total += labels.size(0)

            loss.backward()
            if grad_clip and grad_clip > 0:
                torch.nn.utils.clip_grad_norm_(model.parameters(), grad_clip)
            optimizer.step()
            running_loss += loss.item()

        train_loss = running_loss / max(1, len(train_loader))
        train_acc = train_correct / max(1, train_total)

        val_loss, val_acc = evaluate(model, val_loader, criterion, device)
        scheduler.step(val_acc)
        current_lr = optimizer.param_groups[0]["lr"]

        logger.info(
            "Epoch [%d/%d] | Train Loss: %.4f, Acc: %.2f%% | Val Loss: %.4f, Acc: %.2f%% | LR: %.6f",
            epoch,
            args.epochs,
            train_loss,
            train_acc * 100.0,
            val_loss,
            val_acc * 100.0,
            current_lr,
        )

        if val_acc >= best_val_acc or epoch == 1:
            best_val_acc = val_acc
            logger.info(
                "Saving best model checkpoint (Val Acc: %.2f%%) to %s",
                val_acc * 100.0,
                checkpoint_path,
            )
            torch.save(
                {
                    "model_state_dict": model.state_dict(),
                    "num_classes": num_classes,
                    "hidden_dim": args.hidden_dim,
                    "nhead": args.nhead,
                    "num_encoder_layers": args.num_encoder_layers,
                    "num_decoder_layers": args.num_decoder_layers,
                    "label_map": label_map.to_dict(),
                    "epoch": epoch,
                    "val_acc": val_acc,
                    "train_acc": train_acc,
                    "model_name": args.model_name,
                    "model_version": args.model_version,
                },
                checkpoint_path,
            )

    logger.info("Training complete. Best Validation Accuracy: %.2f%%", best_val_acc * 100.0)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Train SPOTER sign language recognition model")
    parser.add_argument("--train_data", type=str, default="data/train.pt", help="Path to train.pt")
    parser.add_argument("--test_data", type=str, default="data/test.pt", help="Path to test.pt")
    parser.add_argument(
        "--label_map", type=str, default="data/label_map.json", help="Path to label_map.json"
    )
    parser.add_argument(
        "--output_dir", type=str, default="models", help="Directory to save checkpoint"
    )
    parser.add_argument("--model_name", type=str, default="spoter_arsl", help="Model name")
    parser.add_argument("--model_version", type=str, default="v1", help="Model version")
    parser.add_argument("--epochs", type=int, default=50, help="Number of epochs")
    parser.add_argument(
        "--batch_size", type=int, default=1, help="Batch size (1 preserves native sequence lengths)"
    )
    parser.add_argument("--lr", type=float, default=0.001, help="Learning rate")
    parser.add_argument(
        "--optimizer", type=str, default="adamw", choices=["sgd", "adamw"], help="Optimizer type"
    )
    parser.add_argument(
        "--hidden_dim", type=int, default=108, help="Hidden dimension (54 landmarks * 2)"
    )
    parser.add_argument("--nhead", type=int, default=9, help="Number of attention heads")
    parser.add_argument("--num_encoder_layers", type=int, default=6, help="Encoder layers")
    parser.add_argument("--num_decoder_layers", type=int, default=6, help="Decoder layers")
    parser.add_argument(
        "--pretrained",
        type=str,
        default=None,
        help="Optional path to pretrained checkpoint (e.g. models/spoter_arsl_v1.pth) for fine-tuning",
    )
    parser.add_argument(
        "--freeze_backbone_epochs",
        type=int,
        default=0,
        help="Number of initial epochs to freeze Transformer backbone during fine-tuning",
    )
    parser.add_argument("--dropout", type=float, default=0.15, help="Transformer dropout rate")
    parser.add_argument(
        "--label_smoothing", type=float, default=0.05, help="Cross-entropy label smoothing"
    )
    parser.add_argument("--weight_decay", type=float, default=1e-4, help="AdamW weight decay")
    parser.add_argument("--grad_clip", type=float, default=1.0, help="Max gradient norm (0=off)")
    parser.add_argument(
        "--gaussian_std", type=float, default=0.002, help="Data augmentation gaussian std"
    )
    parser.add_argument(
        "--no_spoter_augment",
        action="store_true",
        help="Disable temporal/spatial SpoterAugment and use GaussianNoise only",
    )
    parser.add_argument(
        "--scheduler_factor", type=float, default=0.5, help="LR scheduler reduction factor"
    )
    parser.add_argument("--scheduler_patience", type=int, default=3, help="LR scheduler patience")
    parser.add_argument("--seed", type=int, default=42, help="Random seed")
    parser.add_argument(
        "--force_cpu", action="store_true", help="Force CPU even if CUDA is available"
    )
    parser.add_argument(
        "--require_gpu",
        action="store_true",
        help="Fail instead of falling back to CPU when neither CUDA nor MPS GPU is available",
    )
    args = parser.parse_args()

    train(args)
