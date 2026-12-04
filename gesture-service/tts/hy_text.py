"""
Eastern Armenian text normalization for pocket-tts (KAN-42).

Converts Armenian punctuation into standard prosody markers and expands
integers (0..999999) into Eastern Armenian words so `mnjoyan/pocket-tts-armenian`
reads numbers and sentences naturally.
"""

from __future__ import annotations

import re

_UNITS = (
    "զրո",
    "մեկ",
    "երկու",
    "երեք",
    "չորս",
    "հինգ",
    "վեց",
    "յոթ",
    "ութ",
    "ինը",
)

_TEENS = {
    10: "տասը",
    11: "տասնմեկ",
    12: "տասներկու",
    13: "տասներեք",
    14: "տասնչորս",
    15: "տասնհինգ",
    16: "տասնվեց",
    17: "տասնյոթ",
    18: "տասնութ",
    19: "տասնինը",
}

_TENS = {
    2: "քսան",
    3: "երեսուն",
    4: "քառասուն",
    5: "հիսուն",
    6: "վաթսուն",
    7: "յոթանասուն",
    8: "ութսուն",
    9: "իննսուն",
}


def number_to_eastern_armenian(n: int) -> str:
    """Convert a non-negative integer (< 1,000,000) into Eastern Armenian words."""
    if n < 0:
        return f"մինուս {number_to_eastern_armenian(-n)}"
    if n < 10:
        return _UNITS[n]
    if n < 20:
        return _TEENS[n]
    if n < 100:
        tens, rem = divmod(n, 10)
        return _TENS[tens] if rem == 0 else f"{_TENS[tens]}{_UNITS[rem]}"
    if n < 1000:
        hundreds, rem = divmod(n, 100)
        prefix = "հարյուր" if hundreds == 1 else f"{_UNITS[hundreds]} հարյուր"
        return prefix if rem == 0 else f"{prefix} {number_to_eastern_armenian(rem)}"
    if n < 1_000_000:
        thousands, rem = divmod(n, 1000)
        prefix = "հազար" if thousands == 1 else f"{number_to_eastern_armenian(thousands)} հազար"
        return prefix if rem == 0 else f"{prefix} {number_to_eastern_armenian(rem)}"
    return str(n)


def normalize_eastern_armenian(text: str) -> str:
    """Normalize Armenian punctuation, whitespace, and integers for TTS."""
    normalized = text.strip()
    if not normalized:
        return ""

    # Replace Armenian punctuation with standard pauses/sentence marks
    normalized = (
        normalized.replace("։", ".")
        .replace("՝", ",")
        .replace("՜", "!")
        .replace("«", '"')
        .replace("»", '"')
        .replace("—", ", ")
    )

    def _replace_number(match: re.Match[str]) -> str:
        val = int(match.group(0))
        return number_to_eastern_armenian(val) if val < 1_000_000 else match.group(0)

    normalized = re.sub(r"\b\d+\b", _replace_number, normalized)
    normalized = re.sub(r"\s+", " ", normalized).strip()
    return normalized
