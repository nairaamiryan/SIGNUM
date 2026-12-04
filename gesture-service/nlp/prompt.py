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
ARMENIAN_QUESTION_MARK = "՞"
MISSING_MARKER = "[MISSING]"
UNCERTAIN_MARKER = "(uncertain)"
AMBIGUOUS_MARKER = "(ambiguous"

# What the model must write for each Armenian variant (KAN-43, KAN-46).
VARIANT_RULES = {
    LANGUAGE_WESTERN: (
        "Write in WESTERN Armenian (hy-WM): classical (Mesropian) orthography and Western "
        "Armenian grammar and vocabulary. For example: the present tense is formed with the "
        "particle \u056f\u055a (\u056f\u055a\u0578\u0582\u0566\u0565\u0574), negation uses "
        "Western forms (\u0579\u0565\u0574 \u0578\u0582\u0566\u0565\u0580, "
        "\u0579\u056b \u056f\u0561\u0580\u0564\u0561\u0580), questions place the Armenian "
        f'question mark "{ARMENIAN_QUESTION_MARK}" directly on the stressed vowel of the '
        "questioned word (e.g. \u056f\u055a\u0578\u0582\u0566\u0565\u055e\u057d), the "
        'sound "ev" is written \u0565\u0582 (not \u0587), and the ending is '
        "\u056b\u0582\u0576 (not \u0575\u0578\u0582\u0576). "
        "Do not use the reformed (Eastern Armenian) spelling or grammar."
    ),
    LANGUAGE_EASTERN: (
        "Write in EASTERN Armenian (hy-AM): reformed orthography and Eastern Armenian "
        "grammar and vocabulary. For example: the present tense is formed with the participle "
        "and the auxiliary verb (\u0578\u0582\u0566\u0578\u0582\u0574 \u0565\u0574), negation "
        "uses Eastern forms (\u0579\u0565\u0574 \u0578\u0582\u0566\u0578\u0582\u0574, "
        "\u0579\u056b \u056f\u0561\u0580\u0564\u0578\u0582\u0574), and questions place the "
        f'Armenian question mark "{ARMENIAN_QUESTION_MARK}" directly on the stressed vowel of '
        "the questioned word (e.g. \u0578\u0582\u0566\u0578\u055e\u0582\u0574 \u0565\u057d). "
        "Do not use the classical (Western Armenian) spelling or grammar."
    ),
}

_SYSTEM_TEMPLATE = f"""You convert a sequence of recognized Armenian Sign Language glosses into ONE grammatically correct Armenian sentence.

Rules:
1. Express only what the glosses say. Never add names, numbers, places, times, or any fact that is not in the glosses; apply negation or question phrasing only when the glosses or explicit non-manual marker hints indicate them.
2. You may add only what Armenian grammar requires: function words, verb forms, case endings and punctuation. Keep the gloss order unless Armenian grammar needs another order.
3. {MISSING_MARKER} means a sign was not recognized at that position. Do not guess the missing word. Write a sentence that stays true without it and set "complete" to false.
4. A gloss marked {UNCERTAIN_MARKER} was recognized with low confidence. Use it only if it fits the other glosses; if it makes the sentence doubtful, leave it out, list it in "omitted" and set "complete" to false.
5. A gloss marked {AMBIGUOUS_MARKER}: ...) has multiple close candidate signs. Use the surrounding glosses and conversation context to pick the candidate that fits best; if none fits, leave it out and list it in "omitted".
6. "Context" holds earlier sentences of the same conversation. Use it only to resolve ambiguity (for example who is speaking, or the tense). Never copy it and never continue it.
7. Write the sentence in Armenian script and end statements with the Armenian full stop "{ARMENIAN_FULL_STOP}". When a question is asked or a question non-manual marker is present, place the Armenian question mark "{ARMENIAN_QUESTION_MARK}" on the stressed vowel of the questioned word instead of ending with "{ARMENIAN_FULL_STOP}".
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


def build_user_prompt(
    tokens: Sequence[Any],
    gaps: Sequence[int],
    context: Sequence[str],
    *,
    is_question: bool = False,
    is_negation: bool = False,
    question_confidence: float = 0.0,
    negation_confidence: float = 0.0,
) -> str:
    """
    tokens: objects with `.gloss` and `.status` ("accepted" / "uncertain" / "ambiguous")
    gaps:   positions of missing predictions (see GlossSequence.gaps)
    context: earlier sentences of the session, oldest first
    is_question / is_negation: non-manual markers detected from face/pose landmarks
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

    if is_question or is_negation:
        lines.append("")
        lines.append("Non-manual markers detected:")
        if is_question:
            lines.append(
                f"- Question (confidence {question_confidence:.2f}): phrase as an Armenian "
                f'question and place "{ARMENIAN_QUESTION_MARK}" on the questioned word.'
            )
        if is_negation:
            lines.append(
                f"- Negation (confidence {negation_confidence:.2f}): use negative verb/grammar "
                "forms matching the selected Armenian variant."
            )

    if context:
        lines.append("")
        lines.append("Context (earlier sentences, oldest first; do not copy):")
        lines.extend(f"- {sentence}" for sentence in context)

    return "\n".join(lines)
