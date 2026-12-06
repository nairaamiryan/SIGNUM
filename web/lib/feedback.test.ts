import { describe, expect, it } from "vitest";
import {
    isUsableSequence,
    landmarksAllowed,
    rememberFrame,
    sliceSequence,
    type TimedFrame,
    toTimedFrame,
} from "./feedback";
import { FEEDBACK_MARGIN_MS } from "./constants";
import type { LandmarkFrame } from "./useHolisticLandmarks";

const points = (count: number, x = 0.5) =>
    Array.from({ length: count }, (_, i) => ({ x: x + i * 0.001, y: 0.5, z: 0 }));

const frameAt = (t: number, hand = true): TimedFrame => ({
    t,
    l: null,
    r: hand ? Array.from({ length: 21 }, (): [number, number] => [0.5, 0.5]) : null,
    p: Array.from({ length: 17 }, (): [number, number] => [0.5, 0.5]),
});

const framesEvery100ms = (from: number, to: number) => {
    const list: TimedFrame[] = [];
    for (let t = from; t <= to; t += 100) list.push(frameAt(t));
    return list;
};

describe("toTimedFrame", () => {
    it("keeps the time and the compact landmarks", () => {
        const live: LandmarkFrame = {
            timestamp: 1234.6,
            leftHand: null,
            rightHand: points(21),
            face: null,
            pose: points(33),
        };
        const frame = toTimedFrame(live);
        expect(frame.t).toBe(1235);
        expect(frame.l).toBeNull();
        expect(frame.r).toHaveLength(21);
        expect(frame.p).toHaveLength(17);
    });
});

describe("rememberFrame", () => {
    it("forgets frames older than the window", () => {
        const buffer: TimedFrame[] = [];
        for (const t of [0, 1000, 2000, 5000]) rememberFrame(buffer, frameAt(t), 3000);
        expect(buffer.map((f) => f.t)).toEqual([2000, 5000]);
    });

    it("keeps everything inside the window", () => {
        const buffer: TimedFrame[] = [];
        for (const t of [0, 1000, 2000]) rememberFrame(buffer, frameAt(t), 3000);
        expect(buffer).toHaveLength(3);
    });
});

describe("sliceSequence", () => {
    const buffer = framesEvery100ms(0, 10_000);

    it("takes the utterance with a margin and counts time from its first frame", () => {
        const sequence = sliceSequence(buffer, 2000, 3000)!;
        const first = 2000 - FEEDBACK_MARGIN_MS;
        expect(sequence.frames[0].t).toBe(0);
        expect(sequence.frames.at(-1)!.t).toBe(3000 + FEEDBACK_MARGIN_MS - first);
        expect(sequence.glossSpans).toEqual([]);
    });

    it("moves the spans of the signs to the same clock", () => {
        const sequence = sliceSequence(buffer, 2000, 3000, [
            { startMs: 2000, endMs: 2400 },
            { startMs: 2600, endMs: 3000 },
        ])!;
        expect(sequence.glossSpans).toEqual([
            { startMs: FEEDBACK_MARGIN_MS, endMs: FEEDBACK_MARGIN_MS + 400 },
            { startMs: FEEDBACK_MARGIN_MS + 600, endMs: FEEDBACK_MARGIN_MS + 1000 },
        ]);
    });

    it("returns null when the browser no longer has the frames", () => {
        expect(sliceSequence(buffer, 50_000, 51_000)).toBeNull();
        expect(sliceSequence([], 0, 1000)).toBeNull();
    });
});

describe("landmarksAllowed", () => {
    it("lets the choice of the user for this correction decide", () => {
        expect(landmarksAllowed(true, false)).toBe(true);
        expect(landmarksAllowed(false, true)).toBe(false);
    });

    it("falls back to the account setting, which is off by default", () => {
        expect(landmarksAllowed(undefined, true)).toBe(true);
        expect(landmarksAllowed(undefined, false)).toBe(false);
        expect(landmarksAllowed(undefined, undefined)).toBe(false);
    });
});

describe("isUsableSequence", () => {
    it("needs hands in the frames", () => {
        const good = { frames: framesEvery100ms(0, 1500), glossSpans: [] };
        const empty = {
            frames: framesEvery100ms(0, 1500).map((f) => ({ ...f, r: null })),
            glossSpans: [],
        };
        expect(isUsableSequence(good)).toBe(true);
        expect(isUsableSequence(empty)).toBe(false);
    });
});
