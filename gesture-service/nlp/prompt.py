"""
Prompt construction for the NLP layer (KAN-19).

Turns an ordered gloss sequence (the output of KAN-18) into the system and
user prompts for the language model. The rules are written to keep the model
from inventing information that the signer did not sign.
"""

from __future__ import annotations

from typing import Any, Sequence

from constants import DEFAULT_LANGUAGE, LANGUAGE_EASTERN, LANGUAGE_WESTERN

ARMENIAN_FULL_STOP = "։"
MISSING_MARKER = "[MISSING]"
UNCERTAIN_MARKER = "(uncertain)"
AMBIGUOUS_MARKER = "(ambiguous"

# What the model must write for each Armenian variant (KAN-43).
VARIANT_RULES = {
    LANGUAGE_WESTERN: (
        "Write in WESTERN Armenian (hy-WM): classical (Mesropian) orthography and Western "
        "Armenian grammar and vocabulary. For example: the present tense is formed with the "
        "particle \u056f\u055a (\u056f\u055a\u0578\u0582\u0566\u0565\u0574), the "
        'sound "ev" is written \u0565\u0582 (not \u0587), and the ending is '
        "\u056b\u0582\u0576 (not \u0575\u0578\u0582\u0576). "
        "Do not use the reformed (Eastern Armenian) spelling or grammar."
    ),
    LANGUAGE_EASTERN: (
        "Write in EASTERN Armenian (hy-AM): reformed orthography and Eastern Armenian "
        "grammar and vocabulary. For example: the present tense is formed with the participle "
        "and the auxiliary verb (\u0578\u0582\u0566\u0578\u0582\u0574 \u0565\u0574). "
        "Do not use the classical (Western Armenian) spelling or grammar."
    ),
}

_SYSTEM_TEMPLATE = f"""You convert a sequence of recognized Armenian Sign Language glosses into ONE grammatically correct Armenian sentence.

Rules:
1. Express only what the glosses say. Never add names, numbers, places, times, negation, or any fact that is not in the glosses.
2. You may add only what Armenian grammar requires: function words, verb forms, case endings and punctuation. Keep the gloss order unless Armenian grammar needs another order.
3. {MISSING_MARKER} means a sign was not recognized at that position. Do not guess the missing word. Write a sentence that stays true without it and set "complete" to false.
4. A gloss marked {UNCERTAIN_MARKER} was recognized with low confidence. Use it only if it fits the other glosses; if it makes the sentence doubtful, leave it out, list it in "omitted" and set "complete" to false.
5. A gloss marked {AMBIGUOUS_MARKER}: ...) has multiple close candidate signs. Use the surrounding glosses and conversation context to pick the candidate that fits best; if none fits, leave it out and list it in "omitted".
6. "Context" holds earlier sentences of the same conversation. Use it only to resolve ambiguity (for example who is speaking, or the tense). Never copy it and never continue it.
7. Write the sentence in Armenian script and end it with the Armenian full stop "{ARMENIAN_FULL_STOP}" (or a question mark if the glosses clearly ask a question).
8. __VARIANT__ The glosses are already written in that variant (mapped from the sign vocabulary): keep their words and spelling exactly as given; never swap them for the other variant's forms.
9. Answer with a single JSON object and nothing else, in exactly this shape:
{{"sentence": "<Armenian sentence>", "complete": true or false, "omitted": ["<gloss left out>", ...]}}"""


def build_system_prompt(language: str = DEFAULT_LANGUAGE) -> str:
    """The system prompt for the Armenian variant (hy-WM or hy-AM) of the session."""
    rule = VARIANT_RULES.get(language)
    if rule is None:
        raise ValueError(f"Unsupported language: {language}")
    return _SYSTEM_TEMPLATE.replace("__VARIANT__", rule)


# The prompt for the default variant (Western Armenian).
SYSTEM_PROMPT = build_system_prompt(DEFAULT_LANGUAGE)


def build_user_prompt(tokens: Sequence[Any], gaps: Sequence[int], context: Sequence[str]) -> str:
    """
    tokens: objects with `.gloss` and `.status` ("accepted" / "uncertain" / "ambiguous")
    gaps:   positions of missing predictions (see GlossSequence.gaps)
    context: earlier sentences of the session, oldest first
    """
    gap_positions = set(gaps)
    lines: list[str] = ["Glosses in signing order:"]
    number = 1
    for index, token in enumerate(tokens):
        if index in gap_positions:
            lines.append(f"{number}. {MISSING_MARKER}")
            number += 1
        suffix = ""
        if token.status == "uncertain":
            suffix = f" {UNCERTAIN_MARKER}"
        elif token.status == "ambiguous":
            cands = getattr(token, "candidates", None) or []
            if cands:
                cand_str = ", ".join(f"{c['gloss']} ({c['confidence']:.2f})" for c in cands)
                suffix = f" {AMBIGUOUS_MARKER}: {cand_str})"
            else:
                suffix = f" {AMBIGUOUS_MARKER})"
        lines.append(f"{number}. {token.gloss}{suffix}")
        number += 1
    if len(tokens) in gap_positions:
        lines.append(f"{number}. {MISSING_MARKER}")

    if context:
        lines.append("")
        lines.append("Context (earlier sentences, oldest first; do not copy):")
        lines.extend(f"- {sentence}" for sentence in context)

    return "\n".join(lines)
