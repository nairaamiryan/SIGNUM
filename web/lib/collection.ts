import {
    COLLECT_COORDINATE_DECIMALS,
    COLLECT_HAND_POINTS,
    COLLECT_MAX_FRAMES,
    COLLECT_MAX_MISSING_POSE_RATIO,
    COLLECT_MAX_MULTIPLE_PEOPLE_RATIO,
    COLLECT_MIN_ACTIVE_FRAMES,
    COLLECT_MIN_ACTIVE_RATIO,
    COLLECT_MIN_FRAMES,
    COLLECT_MIN_RECORDINGS,
    COLLECT_POSE_POINTS,
    RecordingRejection,
} from "./constants";
import { DICTIONARY_ENTRIES } from "./dictionary";
import type { LandmarkFrame } from "./useHolisticLandmarks";

// Guided data collection (KAN-50). Only landmarks are kept, never video. A recording is
// a list of compact frames: `l`/`r` are the 21 points of the left/right hand and `p` the
// first 17 pose points (nose .. wrists), each point `[x, y]` in MediaPipe image
// coordinates, exactly what the live recognition sends. A hand that is not visible is null.

export type RecordingPoint = [number, number];

export interface RecordingFrame {
    l: RecordingPoint[] | null;
    r: RecordingPoint[] | null;
    p: RecordingPoint[] | null;
}

export interface RecordingStats {
    frames: number;
    activeFrames: number;
    activeRatio: number;
    missingPoseRatio: number;
}

export type RecordingAssessment =
    | { ok: true; stats: RecordingStats }
    | { ok: false; reason: RecordingRejection; stats: RecordingStats };

/** How many recordings of each sign exist: `mine` are the user's, `total` everyone's. */
export interface RecordingProgress {
    [gloss: string]: { mine: number; total: number };
}

const ROUND = 10 ** COLLECT_COORDINATE_DECIMALS;

function roundCoordinate(value: number): number {
    return Math.round(value * ROUND) / ROUND;
}

function toPoints(
    points: Array<{ x: number; y: number }> | null,
    count: number,
    minimum: number,
): RecordingPoint[] | null {
    if (!points || points.length < minimum) return null;
    return points.slice(0, count).map((p) => [roundCoordinate(p.x), roundCoordinate(p.y)]);
}

/** Reduces a detected frame to the compact form that is stored. */
export function toRecordingFrame(frame: LandmarkFrame): RecordingFrame {
    return {
        l: toPoints(frame.leftHand, COLLECT_HAND_POINTS, COLLECT_HAND_POINTS),
        r: toPoints(frame.rightHand, COLLECT_HAND_POINTS, COLLECT_HAND_POINTS),
        p: toPoints(frame.pose, COLLECT_POSE_POINTS, COLLECT_POSE_POINTS),
    };
}

export function recordingStats(frames: readonly RecordingFrame[]): RecordingStats {
    const total = frames.length;
    const activeFrames = frames.filter((f) => f.l !== null || f.r !== null).length;
    const missingPose = frames.filter((f) => f.p === null).length;
    return {
        frames: total,
        activeFrames,
        activeRatio: total === 0 ? 0 : activeFrames / total,
        missingPoseRatio: total === 0 ? 1 : missingPose / total,
    };
}

/**
 * Decides whether a recording is good enough to save: long enough, the hands visible in
 * most frames (an empty-hand video is useless for training) and the upper body in view.
 * The server runs the same check, so a modified client cannot save bad data.
 */
export function assessRecording(frames: readonly RecordingFrame[]): RecordingAssessment {
    const stats = recordingStats(frames);
    if (stats.frames < COLLECT_MIN_FRAMES || stats.frames > COLLECT_MAX_FRAMES) {
        return { ok: false, reason: RecordingRejection.TOO_SHORT, stats };
    }
    if (
        stats.activeFrames < COLLECT_MIN_ACTIVE_FRAMES ||
        stats.activeRatio < COLLECT_MIN_ACTIVE_RATIO
    ) {
        return { ok: false, reason: RecordingRejection.HANDS_MISSING, stats };
    }
    if (stats.missingPoseRatio > COLLECT_MAX_MISSING_POSE_RATIO) {
        return { ok: false, reason: RecordingRejection.BODY_MISSING, stats };
    }
    return { ok: true, stats };
}

/**
 * Client-side check of one live recording: the frames it was made of, which still carry
 * the "several people" hint of the detector that is not part of the stored data.
 */
export function assessCapture(captured: readonly LandmarkFrame[]): RecordingAssessment {
    const frames = captured.map(toRecordingFrame);
    const assessment = assessRecording(frames);
    if (!assessment.ok) return assessment;
    const crowded = captured.filter((f) => f.multiplePeople).length;
    if (crowded / captured.length > COLLECT_MAX_MULTIPLE_PEOPLE_RATIO) {
        return { ok: false, reason: RecordingRejection.MULTIPLE_PEOPLE, stats: assessment.stats };
    }
    return assessment;
}

/** The glosses that can be recorded: the Eastern Armenian (canonical) text of the dictionary. */
export const COLLECTABLE_GLOSSES: ReadonlySet<string> = new Set(
    DICTIONARY_ENTRIES.map((entry) => entry.am),
);

/** True when a sign has enough recordings to be used for training. */
export function isComplete(count: number): boolean {
    return count >= COLLECT_MIN_RECORDINGS;
}

export function remaining(count: number): number {
    return Math.max(0, COLLECT_MIN_RECORDINGS - count);
}

/**
 * Signs with fewer than the minimum recordings, fewest first (what to record next).
 * `glosses` are the signs on offer: the dictionary, plus the ones users created.
 */
export function signsToRecord(
    progress: RecordingProgress,
    glosses: readonly string[] = DICTIONARY_ENTRIES.map((entry) => entry.am),
): string[] {
    return glosses
        .filter((gloss) => !isComplete(progress[gloss]?.total ?? 0))
        .sort((a, b) => (progress[a]?.total ?? 0) - (progress[b]?.total ?? 0));
}
