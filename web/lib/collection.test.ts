import { describe, expect, it } from "vitest";
import {
    assessCapture,
    assessRecording,
    COLLECTABLE_GLOSSES,
    isComplete,
    type RecordingFrame,
    type RecordingProgress,
    remaining,
    signsToRecord,
    toRecordingFrame,
} from "./collection";
import { COLLECT_MIN_RECORDINGS, RecordingRejection } from "./constants";
import { DICTIONARY_ENTRIES } from "./dictionary";
import type { LandmarkFrame } from "./useHolisticLandmarks";

const points = (count: number, x = 0.5, y = 0.5) =>
    Array.from({ length: count }, (_, i) => ({ x: x + i * 0.001, y, z: 0 }));

function liveFrame(overrides: Partial<LandmarkFrame> = {}): LandmarkFrame {
    return {
        timestamp: 0,
        leftHand: null,
        rightHand: points(21),
        face: null,
        pose: points(33),
        ...overrides,
    };
}

const frames = (count: number, make: (i: number) => LandmarkFrame = () => liveFrame()) =>
    Array.from({ length: count }, (_, i) => make(i));

const compact = (captured: LandmarkFrame[]): RecordingFrame[] => captured.map(toRecordingFrame);

describe("toRecordingFrame", () => {
    it("keeps x and y only, rounds them and keeps 17 pose points", () => {
        const frame = toRecordingFrame(
            liveFrame({ rightHand: points(21, 0.123456789), leftHand: null }),
        );
        expect(frame.l).toBeNull();
        expect(frame.r).toHaveLength(21);
        expect(frame.r?.[0]).toEqual([0.1235, 0.5]);
        expect(frame.p).toHaveLength(17);
        expect(frame.p?.[0]).toHaveLength(2);
    });

    it("treats a partly detected hand or pose as missing", () => {
        const frame = toRecordingFrame(liveFrame({ rightHand: points(10), pose: points(5) }));
        expect(frame.r).toBeNull();
        expect(frame.p).toBeNull();
    });
});

describe("assessRecording", () => {
    it("accepts a recording with visible hands and body", () => {
        const result = assessRecording(compact(frames(15)));
        expect(result.ok).toBe(true);
        expect(result.stats).toMatchObject({ frames: 15, activeFrames: 15, activeRatio: 1 });
    });

    it("rejects a recording without hands", () => {
        const empty = frames(15, () => liveFrame({ rightHand: null, leftHand: null }));
        expect(assessRecording(compact(empty))).toMatchObject({
            ok: false,
            reason: RecordingRejection.HANDS_MISSING,
        });
    });

    it("rejects a recording where the hands are visible in too few frames", () => {
        const sparse = frames(20, (i) => liveFrame(i < 7 ? {} : { rightHand: null }));
        expect(assessRecording(compact(sparse))).toMatchObject({
            ok: false,
            reason: RecordingRejection.HANDS_MISSING,
        });
    });

    it("accepts hands that are visible in just over half of the frames", () => {
        const half = frames(20, (i) => liveFrame(i < 12 ? {} : { rightHand: null }));
        expect(assessRecording(compact(half)).ok).toBe(true);
    });

    it("rejects a recording that is too short", () => {
        expect(assessRecording(compact(frames(3)))).toMatchObject({
            ok: false,
            reason: RecordingRejection.TOO_SHORT,
        });
    });

    it("rejects a recording that is too long", () => {
        expect(assessRecording(compact(frames(500)))).toMatchObject({
            ok: false,
            reason: RecordingRejection.TOO_SHORT,
        });
    });

    it("rejects a recording where the body is missing", () => {
        const noBody = frames(15, () => liveFrame({ pose: null }));
        expect(assessRecording(compact(noBody))).toMatchObject({
            ok: false,
            reason: RecordingRejection.BODY_MISSING,
        });
    });

    it("rejects an empty recording", () => {
        expect(assessRecording([])).toMatchObject({ ok: false });
    });
});

describe("assessCapture", () => {
    it("rejects a capture with several people in view", () => {
        const crowded = frames(15, () => liveFrame({ multiplePeople: true }));
        expect(assessCapture(crowded)).toMatchObject({
            ok: false,
            reason: RecordingRejection.MULTIPLE_PEOPLE,
        });
    });

    it("ignores a single frame with several people", () => {
        const mostlyAlone = frames(15, (i) => liveFrame({ multiplePeople: i === 0 }));
        expect(assessCapture(mostlyAlone).ok).toBe(true);
    });

    it("reports the missing hands before anything else", () => {
        const empty = frames(15, () => liveFrame({ rightHand: null, multiplePeople: true }));
        expect(assessCapture(empty)).toMatchObject({
            ok: false,
            reason: RecordingRejection.HANDS_MISSING,
        });
    });
});

describe("progress", () => {
    it("counts a sign as complete from the minimum", () => {
        expect(isComplete(COLLECT_MIN_RECORDINGS - 1)).toBe(false);
        expect(isComplete(COLLECT_MIN_RECORDINGS)).toBe(true);
        expect(remaining(2)).toBe(COLLECT_MIN_RECORDINGS - 2);
        expect(remaining(99)).toBe(0);
    });

    it("lists the signs that still need recordings, fewest first", () => {
        const [first, second] = DICTIONARY_ENTRIES.map((e) => e.am);
        const progress: RecordingProgress = {
            [first]: { mine: 5, total: 9 },
            [second]: { mine: 1, total: 3 },
        };
        const todo = signsToRecord(progress);
        expect(todo).not.toContain(first);
        expect(todo).toHaveLength(DICTIONARY_ENTRIES.length - 1);
        expect(todo[todo.length - 1]).toBe(second);
    });

    it("includes the signs users created when they are given", () => {
        const first = DICTIONARY_ENTRIES[0].am;
        const todo = signsToRecord({ [first]: { mine: 9, total: 9 } }, [first, "ՆՈՐ"]);
        expect(todo).toEqual(["ՆՈՐ"]);
    });

    it("knows every dictionary sign", () => {
        expect(COLLECTABLE_GLOSSES.size).toBe(DICTIONARY_ENTRIES.length);
        expect(COLLECTABLE_GLOSSES.has(DICTIONARY_ENTRIES[0].am)).toBe(true);
        expect(COLLECTABLE_GLOSSES.has("not a sign")).toBe(false);
    });
});
