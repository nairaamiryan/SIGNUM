"""
Per-connection session state for the Gesture Recognition Service.

Each WebSocket connection gets one Session instance, tracking its
recognition state, landmark buffer, and last-activity time (used for
idle-session cleanup).
"""

import time
from dataclasses import dataclass, field
from enum import Enum

from constants import DEFAULT_LANGUAGE, SESSION_IDLE_TIMEOUT_SECONDS
from continuous import ContinuousGestureProcessor
from custom_gestures import CustomGestureMatcher
from edge_cases import EdgeCaseGuard
from gloss_sequence import GlossSequenceProcessor
from landmark_buffer import LandmarkBuffer, LandmarkFrame
from lifecycle import GestureLifecycleManager
from non_manual import NonManualMarkerAnalyzer
from spotting import HeuristicGestureSpotter


class RecognitionState(str, Enum):
    IDLE = "idle"
    LISTENING = "listening"
    PROCESSING = "processing"
    ERROR = "error"


@dataclass
class Session:
    session_id: str
    state: RecognitionState = RecognitionState.IDLE
    buffer: LandmarkBuffer = field(default_factory=LandmarkBuffer)
    spotter: HeuristicGestureSpotter = field(default_factory=HeuristicGestureSpotter)
    last_activity: float = field(default_factory=time.monotonic)
    # Armenian variant of this session: "hy-WM" (default) or "hy-AM" (KAN-43).
    language: str = DEFAULT_LANGUAGE
    # Earlier sentences of this session; context for the NLP layer (KAN-19).
    sentence_context: list[str] = field(default_factory=list)
    # Frames of the most recently classified segment for `repeat` (KAN-24).
    last_segment_frames: list[LandmarkFrame] = field(default_factory=list)
    gloss_sequence: GlossSequenceProcessor = field(init=False)
    # Continuous gesture processing pipeline (KAN-25).
    continuous: ContinuousGestureProcessor = field(init=False)
    # Signing sequence lifecycle manager (KAN-26).
    lifecycle: GestureLifecycleManager = field(default_factory=GestureLifecycleManager)
    # Edge-case detector and recovery guard (KAN-27).
    edge_guard: EdgeCaseGuard = field(default_factory=EdgeCaseGuard)
    # Non-manual marker analyzer from face/pose landmarks (KAN-46).
    non_manual: NonManualMarkerAnalyzer = field(default_factory=NonManualMarkerAnalyzer)
    # User-defined personal custom gesture matcher (KAN-48).
    custom_matcher: CustomGestureMatcher = field(default_factory=CustomGestureMatcher)

    def __post_init__(self) -> None:
        # Gloss sequence processor bound to this session (KAN-18).
        self.gloss_sequence = GlossSequenceProcessor(self.session_id, language=self.language)
        # Continuous processor shares the session's spotter (KAN-25).
        self.continuous = ContinuousGestureProcessor(self.spotter)

    def set_language(self, language: str) -> None:
        """Switches the Armenian variant; glosses of the open utterance follow it."""
        self.language = language
        self.gloss_sequence.set_language(language)

    def touch(self) -> None:
        """Marks the session as recently active."""
        self.last_activity = time.monotonic()

    def remember_sentence(self, sentence: str, limit: int = 5) -> None:
        """Keeps the last few generated sentences as context for the next one."""
        self.sentence_context.append(sentence)
        del self.sentence_context[:-limit]

    def is_stale(self, timeout_seconds: float) -> bool:
        return (time.monotonic() - self.last_activity) > timeout_seconds

    def reset(self) -> None:
        """Clears the buffer and returns to listening state after a
        finalize/classification cycle completes."""
        self.buffer.clear()
        self.continuous.reset()  # also resets the shared spotter (KAN-25)
        self.gloss_sequence.discard()
        self.last_segment_frames.clear()
        self.lifecycle.reset()
        self.edge_guard.reset()
        self.non_manual.reset()
        self.state = RecognitionState.LISTENING


class SessionRegistry:
    """Keeps track of active sessions by session_id. In this single-process
    mock service, sessions live in memory; a production deployment with
    multiple workers would back this with shared storage (e.g. Redis)."""

    def __init__(self) -> None:
        self._sessions: dict[str, Session] = {}

    def get_or_create(self, session_id: str) -> Session:
        self.cleanup_stale()
        if session_id not in self._sessions:
            self._sessions[session_id] = Session(session_id=session_id)
        return self._sessions[session_id]

    def cleanup_stale(self, timeout_seconds: float = SESSION_IDLE_TIMEOUT_SECONDS) -> int:
        """Remove sessions that have been idle longer than `timeout_seconds`."""
        stale_ids = [sid for sid, sess in self._sessions.items() if sess.is_stale(timeout_seconds)]
        for sid in stale_ids:
            self._sessions.pop(sid, None)
        return len(stale_ids)

    def remove(self, session_id: str) -> None:
        self._sessions.pop(session_id, None)

    def active_count(self) -> int:
        return len(self._sessions)
