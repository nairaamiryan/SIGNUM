"""
Offline video subtitle generation pipeline (KAN-49).

Processes a time-ordered sequence of MediaPipe Holistic landmark frames
extracted from an uploaded video file through:
  Gesture Spotting -> SPOTER Classification -> Non-Manual Markers ->
  Gloss Sequence -> NLP Armenian Sentence Generation
while preserving exact video frame timestamps (`startMs`, `endMs`).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Sequence

from classification import classify_segment
from constants import DEFAULT_LANGUAGE
from continuous import ContinuousGestureProcessor
from gloss_sequence import BOUNDARY_FINALIZE, GlossSequence, GlossSequenceProcessor
from landmark_buffer import LandmarkFrame
from nlp import NLPService, SentenceStatus
from non_manual import NonManualMarkerAnalyzer
from spotting import HeuristicGestureSpotter

_MIN_CUE_DURATION_MS = 500


@dataclass(frozen=True)
class SubtitleCue:
    """One timestamped Armenian subtitle cue for .srt / .vtt output."""

    start_ms: int
    end_ms: int
    text: str
    glosses: list[str]
    status: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "startMs": self.start_ms,
            "endMs": self.end_ms,
            "text": self.text,
            "glosses": list(self.glosses),
            "status": self.status,
        }


def _attach_markers_and_reset(
    processor: GlossSequenceProcessor,
    analyzer: NonManualMarkerAnalyzer,
) -> None:
    markers = analyzer.summarize()
    processor.set_non_manual_markers(
        is_question=markers.is_question,
        is_negation=markers.is_negation,
        question_confidence=markers.question_confidence,
        negation_confidence=markers.negation_confidence,
    )
    analyzer.reset()


async def generate_subtitles_from_frames(
    frames: Sequence[LandmarkFrame],
    *,
    language: str = DEFAULT_LANGUAGE,
    nlp_service: NLPService,
) -> list[SubtitleCue]:
    """Run the full recognition + NLP pipeline on offline video frames."""
    if not frames:
        return []

    ordered = sorted(frames, key=lambda f: f.timestamp)
    spotter = HeuristicGestureSpotter()
    continuous = ContinuousGestureProcessor(spotter)
    non_manual = NonManualMarkerAnalyzer()
    gloss_seq = GlossSequenceProcessor("offline-video", language=language)
    sequences: list[GlossSequence] = []

    for frame in ordered:
        non_manual.on_frame(frame)
        for sr in continuous.feed(frame):
            if sr.is_partial:
                continue
            seg = sr.candidate.segment
            closed = gloss_seq.add_prediction(
                sr.result, seg.frames[0].timestamp, seg.frames[-1].timestamp
            )
            if closed is not None:
                _attach_markers_and_reset(gloss_seq, non_manual)
                sequences.append(closed)

        if gloss_seq.has_pending:
            _attach_markers_and_reset(gloss_seq, non_manual)
            pause_closed = gloss_seq.tick(frame.timestamp, busy=spotter.is_active)
            if pause_closed is not None:
                sequences.append(pause_closed)

    # Flush any segment still open at the end of the video
    for sr in continuous.flush():
        if sr.is_partial:
            continue
        seg = sr.candidate.segment
        closed = gloss_seq.add_prediction(
            sr.result, seg.frames[0].timestamp, seg.frames[-1].timestamp
        )
        if closed is not None:
            sequences.append(closed)

    # If no segments were spotted automatically but frames exist, classify whole clip
    if not sequences and not gloss_seq.has_pending:
        fallback_result = classify_segment(list(ordered))
        if fallback_result is not None:
            gloss_seq.add_prediction(
                fallback_result, ordered[0].timestamp, ordered[-1].timestamp
            )

    _attach_markers_and_reset(gloss_seq, non_manual)
    final_seq = gloss_seq.close(BOUNDARY_FINALIZE)
    if final_seq is not None:
        sequences.append(final_seq)

    cues: list[SubtitleCue] = []
    context: list[str] = []
    for seq in sequences:
        result = await nlp_service.generate(seq, context, language)
        if result.status != SentenceStatus.FALLBACK:
            context.append(result.text)
            context = context[-5:]
        start_ms = max(0, int(seq.start_ms))
        end_ms = max(start_ms + _MIN_CUE_DURATION_MS, int(seq.end_ms))
        cues.append(
            SubtitleCue(
                start_ms=start_ms,
                end_ms=end_ms,
                text=result.text,
                glosses=[t.gloss for t in seq.tokens],
                status=result.status.value,
            )
        )
    return cues
