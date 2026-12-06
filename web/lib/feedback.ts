import {
    COLLECT_MIN_FRAMES,
    FEEDBACK_BUFFER_MS,
    FEEDBACK_MARGIN_MS,
    FEEDBACK_MAX_FRAMES,
} from "./constants";
import { assessRecording, type RecordingFrame, toRecordingFrame } from "./collection";
import type { LandmarkFrame } from "./useHolisticLandmarks";

// Recognition feedback and corrections (KAN-47). The landmarks of what the user signed stay
// in the memory of the browser; they are sent only when the user agrees while correcting a
// caption. They use the compact frame of the data collection (KAN-50), plus the time `t`.

/** A compact frame with its time in milliseconds. */
export interface TimedFrame extends RecordingFrame {
    t: number;
}

/** The part of an utterance (milliseconds from its first frame) where one sign is made. */
export interface GlossSpan {
    startMs: number;
    endMs: number;
}

export interface LandmarkSequence {
    frames: TimedFrame[];
    /** One span per predicted gloss, or empty when the spans are unknown. */
    glossSpans: GlossSpan[];
}

export function toTimedFrame(frame: LandmarkFrame): TimedFrame {
    return { t: Math.round(frame.timestamp), ...toRecordingFrame(frame) };
}

/**
 * Adds a frame to the memory of recent frames and forgets the ones older than the window.
 * The list is changed in place because a frame arrives about ten times a second.
 */
export function rememberFrame(
    buffer: TimedFrame[],
    frame: TimedFrame,
    windowMs: number = FEEDBACK_BUFFER_MS,
): void {
    buffer.push(frame);
    let stale = 0;
    while (stale < buffer.length && buffer[stale].t < frame.t - windowMs) stale++;
    if (stale > 0) buffer.splice(0, stale);
}

/**
 * The frames of an utterance, with times counted from its first frame, or null when too few
 * frames were remembered (for example the page was reloaded or the utterance is old).
 * `spans` are the absolute start and end of every sign.
 */
export function sliceSequence(
    buffer: readonly TimedFrame[],
    startMs: number,
    endMs: number,
    spans: readonly GlossSpan[] = [],
): LandmarkSequence | null {
    const from = startMs - FEEDBACK_MARGIN_MS;
    const to = endMs + FEEDBACK_MARGIN_MS;
    const picked = buffer.filter((f) => f.t >= from && f.t <= to).slice(0, FEEDBACK_MAX_FRAMES);
    if (picked.length < COLLECT_MIN_FRAMES) return null;
    const origin = picked[0].t;
    return {
        frames: picked.map((f) => ({ ...f, t: f.t - origin })),
        glossSpans: spans.map((s) => ({
            startMs: Math.max(0, s.startMs - origin),
            endMs: Math.max(0, s.endMs - origin),
        })),
    };
}

/**
 * Landmarks may be stored only with the consent of the user: the choice made while sending
 * the correction counts, and without one the account setting decides.
 */
export function landmarksAllowed(
    consent: boolean | undefined,
    accountOptIn: boolean | undefined,
): boolean {
    return consent ?? accountOptIn === true;
}

/** True when the remembered landmarks are usable: long enough and with the hands visible. */
export function isUsableSequence(sequence: LandmarkSequence): boolean {
    return assessRecording(sequence.frames).ok;
}
