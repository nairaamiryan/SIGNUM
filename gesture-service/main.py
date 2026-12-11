"""
FastAPI WebSocket Gesture Recognition Service.

Implements the full recognition pipeline described in KAN-15:
  1. Receive landmark data from the frontend (landmark_buffer.py)
  2. Maintain a per-session sliding-window buffer
  3. Perform gesture spotting/segmentation (spotting.py)
  4. Pass detected gesture segments to classification (classification.py)
  5. Return recognized sign/gloss results over the same WebSocket
  6. Maintain recognition state and session lifecycle (session.py)

See docs/websocket-contract.md for the full message protocol.
"""

import asyncio
import json
import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Response, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from backend_log_handler import BackendLogHandler
from backend_persistence import BackendPersistenceClient
from classification import (
    ClassificationResult,
    classify_segment,
    localize_result,
    normalize_language,
)
from constants import DEFAULT_LANGUAGE, SUPPORTED_LANGUAGES, TTS_MAX_TEXT_LENGTH
from custom_gestures import CustomGestureMatcher
from edge_cases import EdgeWarning, EdgeWarningCode
from gloss_sequence import BOUNDARY_FINALIZE, BOUNDARY_PAUSE, GlossSequence
from landmark_buffer import LandmarkFrame
from lifecycle import LifecycleUpdate
from nlp import NLPService, SentenceStatus
from session import RecognitionState, SessionRegistry
from subtitles import generate_subtitles_from_frames
from tts import TTSEngine, TTSError

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] [%(name)s] %(message)s",
)
logger = logging.getLogger("gesture-service")
logger.addHandler(BackendLogHandler())


@asynccontextmanager
async def lifespan(app: FastAPI):
    backend_url = os.environ.get("BACKEND_LOG_URL", "not configured")
    logger.info("=== Gesture Service starting ===")
    logger.info("Backend log forward endpoint: %s", backend_url)
    if os.environ.get("TTS_PRELOAD", "false").lower() == "true":
        await asyncio.to_thread(tts_engine.preload)
    yield
    logger.info("=== Gesture Service shutting down ===")


app = FastAPI(lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

registry = SessionRegistry()
nlp_service = NLPService.from_env()  # Armenian sentence generation (KAN-19)
persistence = BackendPersistenceClient()
tts_engine = TTSEngine.from_env()
_background_tasks: set = set()  # keeps running sentence tasks referenced


@app.get("/")
@app.get("/health")
async def health_check():
    logger.info("Health check ping received")
    return {
        "status": "ok",
        "service": "gesture-service",
        "active_sessions": registry.active_count()
        if hasattr(registry, "active_count")
        else "running",
    }


class SubtitleFramePayload(BaseModel):
    timestamp: int
    leftHand: list[dict] | None = None
    rightHand: list[dict] | None = None
    face: list[dict] | None = None
    pose: list[dict] | None = None


class SubtitleRequest(BaseModel):
    frames: list[SubtitleFramePayload] = Field(min_length=1, max_length=5000)
    language: str = "hy-WM"


@app.post("/subtitles")
async def generate_video_subtitles(payload: SubtitleRequest):
    """Process offline video landmark frames and return Armenian subtitle cues (KAN-49)."""
    if payload.language not in SUPPORTED_LANGUAGES:
        raise HTTPException(status_code=400, detail=f"Unsupported language: {payload.language}")
    lang = payload.language

    frames = [
        LandmarkFrame(
            timestamp=f.timestamp,
            left_hand=f.leftHand,
            right_hand=f.rightHand,
            face=f.face,
            pose=f.pose,
        )
        for f in payload.frames
    ]
    cues = await generate_subtitles_from_frames(frames, language=lang, nlp_service=nlp_service)
    return {
        "language": lang,
        "cues": [c.to_dict() for c in cues],
    }


class TTSRequest(BaseModel):
    text: str = Field(min_length=1, max_length=TTS_MAX_TEXT_LENGTH)
    lang: str = DEFAULT_LANGUAGE


@app.post("/tts")
async def synthesize_speech(payload: TTSRequest):
    """Synthesize Armenian speech (hy-WM or hy-AM) and return audio/wav (KAN-42)."""
    try:
        wav_bytes = await asyncio.to_thread(tts_engine.synthesize, payload.text, payload.lang)
    except TTSError as exc:
        status = (
            400
            if exc.code in ("invalid_text", "unsupported_language")
            else 503
            if exc.code == "model_unavailable"
            else 500
        )
        raise HTTPException(status_code=status, detail=str(exc)) from exc

    return Response(content=wav_bytes, media_type="audio/wav")


class CustomGestureTestRequest(BaseModel):
    frames: list[dict] = Field(min_length=2, max_length=300)
    gestures: list[dict] = Field(default_factory=list)


@app.post("/custom-gestures/test")
async def test_custom_gesture(payload: CustomGestureTestRequest):
    """Test a live recorded sample against the user's personal gestures (KAN-48)."""
    matcher = CustomGestureMatcher()
    matcher.load(payload.gestures)
    result = matcher.match(payload.frames)
    if result is None:
        return {"matched": False, "label": None, "confidence": 0.0}
    return {
        "matched": True,
        "label": result.gloss[0],
        "confidence": result.confidence,
    }


async def send_state(websocket: WebSocket, state: RecognitionState) -> None:
    await websocket.send_text(json.dumps({"type": "state", "state": state.value}))


async def send_lifecycle(websocket: WebSocket, session_id: str, update: LifecycleUpdate) -> None:
    """Send a `lifecycle` update to keep frontend and pipeline in sync (KAN-26)."""
    await websocket.send_text(json.dumps(update.to_message(session_id)))


async def send_warning(websocket: WebSocket, warning: EdgeWarning) -> None:
    """Send a recoverable edge-case warning to the frontend (KAN-27)."""
    await websocket.send_text(json.dumps(warning.to_message()))


async def recover_from_service_error(
    websocket: WebSocket, session, session_id: str, context: str
) -> None:
    """Clean up invalid session state and inform the client on service failure."""
    logger.exception("Service failure during %s for session %s", context, session_id)
    session.reset()
    await send_warning(websocket, EdgeWarning(EdgeWarningCode.SERVICE_ERROR, recoverable=True))
    await websocket.send_text(
        json.dumps({"type": "error", "message": f"Recognition service error during {context}"})
    )
    await send_state(websocket, session.state)
    await send_lifecycle(websocket, session_id, session.lifecycle.current_update(changed=True))


def build_caption_payload(result: ClassificationResult) -> dict:
    """Build the `caption` WebSocket payload, including ambiguity metadata if present."""
    payload: dict = {
        "type": "caption",
        "text": result.text,
        "gloss": result.gloss,
        "confidence": result.confidence,
    }
    if result.is_ambiguous:
        payload["ambiguous"] = True
        payload["candidates"] = [c.to_dict() for c in result.candidates]
    return payload


def build_partial_caption_payload(result: ClassificationResult) -> dict:
    """Build a `partial_caption` payload for in-progress gesture previews (KAN-25)."""
    payload: dict = {
        "type": "partial_caption",
        "text": result.text,
        "gloss": result.gloss,
        "confidence": result.confidence,
        "partial": True,
    }
    if result.is_ambiguous:
        payload["ambiguous"] = True
        payload["candidates"] = [c.to_dict() for c in result.candidates]
    return payload


async def send_language(websocket: WebSocket, session) -> None:
    """Tell the client which Armenian variant the session now uses (KAN-43)."""
    await websocket.send_text(json.dumps({"type": "language", "language": session.language}))


def _merge_custom_classification(session, frames, base_result: ClassificationResult | None):
    custom_match = session.custom_matcher.match(frames)
    if custom_match is not None and (
        base_result is None
        or base_result.model_name == "mock"
        or custom_match.confidence >= base_result.confidence
    ):
        return custom_match
    return base_result


async def emit_classification_result(
    websocket: WebSocket,
    session_id: str,
    result: ClassificationResult | None,
    context_label: str,
    language: str | None = None,
) -> None:
    """Send either `unrecognized` or `caption` over the WebSocket and log the result.
    The glosses are written in `language` (the session's variant, KAN-43)."""
    if result is not None and language:
        result = localize_result(result, language)
    if result is None:
        await websocket.send_text(json.dumps({"type": "unrecognized"}))
        return

    logger.info(
        "%s: gloss=%s confidence=%.2f ambiguous=%s model=%s version=%s",
        context_label,
        result.gloss,
        result.confidence,
        result.is_ambiguous,
        result.model_name,
        result.model_version,
        extra={
            "session_id": session_id,
            "model_name": result.model_name,
            "model_version": result.model_version,
            "confidence": result.confidence,
            "ambiguous": result.is_ambiguous,
            "audit": True,
        },
    )
    persistence.record_gesture(session_id, " ".join(result.gloss), result.confidence)
    await websocket.send_text(json.dumps(build_caption_payload(result)))


async def send_gloss_sequence(websocket: WebSocket, sequence: GlossSequence) -> None:
    await websocket.send_text(json.dumps(sequence.to_message()))


async def send_sentence(websocket: WebSocket, session, sequence: GlossSequence) -> None:
    """Generate the Armenian sentence of a finished utterance (KAN-19) and send it."""
    try:
        result = await nlp_service.generate(
            sequence, list(session.sentence_context), sequence.language
        )
        if result.status != SentenceStatus.FALLBACK:
            session.remember_sentence(result.text)
        gloss_list = [t.gloss for t in sequence.tokens]
        avg_conf = (
            sum(t.confidence for t in sequence.tokens) / len(sequence.tokens)
            if sequence.tokens
            else None
        )
        persistence.record_caption(
            sequence.session_id, result.text, gloss_list, avg_conf, result.language
        )
        await websocket.send_text(json.dumps(result.to_message()))
    except Exception:
        # For example the socket closed while the model was answering.
        logger.warning(
            "Could not deliver the sentence of utterance %s",
            sequence.utterance_id,
            exc_info=True,
            extra={"session_id": sequence.session_id},
        )


async def publish_gloss_sequence(websocket: WebSocket, session, sequence: GlossSequence) -> None:
    """Send the gloss sequence now; the sentence follows when the model answers."""
    session.non_manual.reset()
    await send_gloss_sequence(websocket, sequence)
    task = asyncio.create_task(send_sentence(websocket, session, sequence))
    _background_tasks.add(task)
    task.add_done_callback(_background_tasks.discard)


def parse_landmark_frame(message: dict) -> LandmarkFrame:
    return LandmarkFrame(
        timestamp=message["timestamp"],
        left_hand=message.get("leftHand"),
        right_hand=message.get("rightHand"),
        face=message.get("face"),
        pose=message.get("pose"),
    )


@app.websocket("/ws")
@app.websocket("/")
async def recognition_socket(websocket: WebSocket):
    await websocket.accept()
    client_info = (
        f"{websocket.client.host}:{websocket.client.port}" if websocket.client else "unknown"
    )
    logger.info("WebSocket connection accepted from client %s", client_info)
    session = None

    try:
        while True:
            raw = await websocket.receive_text()

            try:
                message = json.loads(raw)
            except json.JSONDecodeError:
                logger.warning("Received malformed JSON: %s", raw)
                await websocket.send_text(
                    json.dumps({"type": "error", "message": "Malformed message"})
                )
                continue

            msg_type = message.get("type")
            session_id = message.get("sessionId")

            if not session_id:
                await websocket.send_text(
                    json.dumps({"type": "error", "message": "Missing sessionId"})
                )
                continue

            session = registry.get_or_create(session_id)
            session.touch()

            if msg_type == "connect":
                # The variant the user selected on the website; Western Armenian by default.
                session.set_language(normalize_language(message.get("language")))
                session.state = RecognitionState.LISTENING
                custom_gestures = await asyncio.to_thread(
                    persistence.fetch_session_custom_gestures, session_id
                )
                loaded_custom = session.custom_matcher.load(custom_gestures)
                logger.info(
                    "Session %s connected and set to LISTENING (client: %s, custom_gestures: %d)",
                    session_id,
                    client_info,
                    loaded_custom,
                    extra={"session_id": session_id, "audit": True},
                )
                await send_state(websocket, session.state)
                await send_lifecycle(
                    websocket, session_id, session.lifecycle.current_update(changed=True)
                )

            elif msg_type == "language":
                # The user switched the language on the website (KAN-43).
                requested = message.get("language")
                if requested not in SUPPORTED_LANGUAGES:
                    await websocket.send_text(
                        json.dumps({"type": "error", "message": "Unsupported language"})
                    )
                    continue
                session.set_language(requested)
                logger.info(
                    "Session %s language set to %s",
                    session_id,
                    requested,
                    extra={"session_id": session_id, "audit": True},
                )
                await send_language(websocket, session)

            elif msg_type == "landmarks":
                if session.state != RecognitionState.LISTENING:
                    # Ignore landmark frames while processing/error.
                    continue

                try:
                    frame = parse_landmark_frame(message)
                except (KeyError, TypeError) as exc:
                    logger.warning("Invalid landmarks payload: %s", exc)
                    await websocket.send_text(
                        json.dumps({"type": "error", "message": "Invalid landmarks payload"})
                    )
                    continue

                session.buffer.add(frame)

                try:
                    # --- Edge-case inspection (KAN-27) ---
                    suppress_frame, edge_warnings = session.edge_guard.inspect_frame(
                        frame,
                        multiple_people=bool(message.get("multiplePeople", False)),
                        extraneous_hands=bool(message.get("extraneousHands", False)),
                        poor_illumination=bool(message.get("poorIllumination", False)),
                    )
                    for warn in edge_warnings:
                        await send_warning(websocket, warn)

                    if suppress_frame:
                        # Avoid feeding corrupted frames (e.g. multiple people,
                        # severe motion blur spike) into classification.
                        continue

                    # --- Non-manual markers: question & negation (KAN-46) ---
                    session.non_manual.on_frame(frame)
                    markers = session.non_manual.summarize()
                    session.gloss_sequence.set_non_manual_markers(
                        is_question=markers.is_question,
                        is_negation=markers.is_negation,
                        question_confidence=markers.question_confidence,
                        negation_confidence=markers.negation_confidence,
                    )

                    # --- Continuous gesture processing (KAN-25) ---
                    streaming_results = session.continuous.feed(frame)

                    for sr in streaming_results:
                        valid_seg, seg_warn = session.edge_guard.validate_segment(
                            sr.candidate.segment.frames,
                            sr.candidate.quality_scores,
                        )
                        if not valid_seg:
                            if seg_warn is not None:
                                await send_warning(websocket, seg_warn)
                            continue

                        if sr.is_partial:
                            partial = localize_result(sr.result, session.language)
                            if partial is not None:
                                await websocket.send_text(
                                    json.dumps(build_partial_caption_payload(partial))
                                )
                            continue

                        # Final result for a completed segment
                        segment = sr.candidate.segment
                        seg_result = _merge_custom_classification(
                            session, segment.frames, sr.result
                        )
                        session.last_segment_frames = list(segment.frames)

                        closed = session.gloss_sequence.add_prediction(
                            seg_result,
                            segment.frames[0].timestamp,
                            segment.frames[-1].timestamp,
                        )
                        await emit_classification_result(
                            websocket,
                            session_id,
                            seg_result,
                            "Gesture classified",
                            session.language,
                        )
                        if closed is not None:
                            await publish_gloss_sequence(websocket, session, closed)

                    # Utterance boundary: a pause with no gesture in progress.
                    pause_closed = session.gloss_sequence.tick(
                        frame.timestamp, busy=session.spotter.is_active
                    )
                    if pause_closed is not None:
                        await publish_gloss_sequence(websocket, session, pause_closed)

                    # Lifecycle management (KAN-26): track start, progression,
                    # inactivity, and automatic sentence finalization.
                    lifecycle_update = session.lifecycle.on_frame(
                        frame,
                        spotter_active=session.spotter.is_active,
                        has_pending_glosses=session.gloss_sequence.has_pending,
                    )
                    if lifecycle_update.changed:
                        await send_lifecycle(websocket, session_id, lifecycle_update)

                    if (
                        pause_closed is None
                        and lifecycle_update.should_finalize
                        and session.gloss_sequence.has_pending
                    ):
                        auto_closed = session.gloss_sequence.close(BOUNDARY_PAUSE)
                        if auto_closed is not None:
                            await publish_gloss_sequence(websocket, session, auto_closed)
                        await send_lifecycle(
                            websocket, session_id, session.lifecycle.on_finalized()
                        )
                except Exception:
                    await recover_from_service_error(websocket, session, session_id, "landmarks")

            elif msg_type == "repeat":
                if not session.last_segment_frames:
                    await websocket.send_text(json.dumps({"type": "unrecognized"}))
                    continue

                session.gloss_sequence.remove_last_token()
                repeat_frames = session.last_segment_frames
                repeat_result = _merge_custom_classification(
                    session, repeat_frames, classify_segment(repeat_frames)
                )
                closed = session.gloss_sequence.add_prediction(
                    repeat_result,
                    repeat_frames[0].timestamp,
                    repeat_frames[-1].timestamp,
                )
                await emit_classification_result(
                    websocket, session_id, repeat_result, "Repeat classified", session.language
                )
                if closed is not None:
                    await publish_gloss_sequence(websocket, session, closed)

            elif msg_type == "restart":
                term_update = session.lifecycle.on_manual_terminate()
                await send_lifecycle(websocket, session_id, term_update)
                session.reset()
                logger.info(
                    "Session %s restarted by user",
                    session_id,
                    extra={"session_id": session_id, "audit": True},
                )
                await send_state(websocket, session.state)
                await send_lifecycle(
                    websocket, session_id, session.lifecycle.current_update(changed=True)
                )

            elif msg_type == "finalize":
                await send_lifecycle(websocket, session_id, session.lifecycle.on_manual_finalize())
                if session.buffer.is_empty:
                    await websocket.send_text(json.dumps({"type": "unrecognized"}))
                    await send_lifecycle(websocket, session_id, session.lifecycle.on_finalized())
                    continue

                session.state = RecognitionState.PROCESSING
                await send_state(websocket, session.state)

                try:
                    # Close the segment still in progress; fall back to the buffer if none.
                    flush_results = session.continuous.flush()
                    if flush_results:
                        # Use the last flushed result
                        last_sr = flush_results[-1]
                        final_frames = list(last_sr.candidate.segment.frames)
                    else:
                        final_frames = session.buffer.frames()

                    valid_seg, seg_warn = session.edge_guard.validate_segment(final_frames)
                    if not valid_seg:
                        if seg_warn is not None:
                            await send_warning(websocket, seg_warn)
                        await websocket.send_text(json.dumps({"type": "unrecognized"}))
                        session.reset()
                        await send_state(websocket, session.state)
                        await send_lifecycle(
                            websocket, session_id, session.lifecycle.on_finalized()
                        )
                        continue

                    session.last_segment_frames = list(final_frames)
                    result = _merge_custom_classification(
                        session, final_frames, classify_segment(final_frames)
                    )
                    full_sequence = session.gloss_sequence.add_prediction(
                        result, final_frames[0].timestamp, final_frames[-1].timestamp
                    )

                    await emit_classification_result(
                        websocket, session_id, result, "Finalize classified", session.language
                    )

                    # Finalize ends the utterance: send the structured gloss sequence.
                    for finished in (
                        full_sequence,
                        session.gloss_sequence.close(BOUNDARY_FINALIZE),
                    ):
                        if finished is not None:
                            await publish_gloss_sequence(websocket, session, finished)

                    session.reset()
                    await send_state(websocket, session.state)
                    await send_lifecycle(websocket, session_id, session.lifecycle.on_finalized())
                except Exception:
                    await recover_from_service_error(websocket, session, session_id, "finalize")

            else:
                logger.warning("Unknown message type: %s", msg_type)

    except WebSocketDisconnect:
        if session:
            registry.remove(session.session_id)
            logger.info(
                "Session %s disconnected",
                session.session_id,
                extra={"session_id": session.session_id, "audit": True},
            )
    except Exception:
        logger.exception("Unexpected error in recognition_socket")
        if session:
            registry.remove(session.session_id)
