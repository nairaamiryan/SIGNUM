import { describe, expect, it } from "vitest";
import {
    animationBounds,
    BODY_BONES,
    durationMs,
    frameAt,
    HAND_BONES,
    parseAnimation,
    POSE,
} from "./skeleton";

const hand = (x: number) => Array.from({ length: 21 }, (_, i) => [x + i, 100]).flat();
const pose = (y: number) => Array.from({ length: 12 }, (_, i) => [i * 10, y]).flat();

const raw = (
    frames: unknown[] = [
        [hand(0), null, pose(0)],
        [hand(1000), null, pose(1000)],
    ],
) => ({
    v: 1,
    id: "privet",
    gloss: "ԲԱՐԵՎ",
    fps: 25,
    frames,
});

describe("parseAnimation", () => {
    it("reads the compact format and scales the coordinates to shoulder widths", () => {
        const animation = parseAnimation(raw());
        expect(animation).not.toBeNull();
        expect(animation?.frames).toHaveLength(2);
        expect(animation?.frames[0].left).toHaveLength(21);
        expect(animation?.frames[0].right).toBeNull();
        expect(animation?.frames[0].left?.[1]).toEqual({ x: 0.001, y: 0.1 });
        expect(animation?.frames[1].pose[POSE.NECK]).toEqual({ x: 0.01, y: 1 });
    });

    it("rejects files that are not usable animations", () => {
        expect(parseAnimation(null)).toBeNull();
        expect(parseAnimation({ ...raw(), v: 2 })).toBeNull();
        expect(parseAnimation({ ...raw(), fps: 0 })).toBeNull();
        expect(parseAnimation(raw([]))).toBeNull();
        expect(parseAnimation(raw([[hand(0), null]]))).toBeNull();
        expect(parseAnimation(raw([[[1, 2, 3], null, pose(0)]]))).toBeNull();
        expect(parseAnimation(raw([[hand(0), null, [1, 2]]]))).toBeNull();
        expect(parseAnimation(raw([[hand(0), null, [...pose(0).slice(1), "x"]]]))).toBeNull();
    });
});

describe("playback frames", () => {
    const animation = parseAnimation(raw())!;

    it("has the duration of its frames", () => {
        expect(durationMs(animation)).toBe(80);
    });

    it("interpolates between two frames", () => {
        const middle = frameAt(animation, 20); // half way between frame 0 and 1 at 25 fps
        expect(middle.pose[POSE.NECK].y).toBeCloseTo(0.5);
        expect(middle.left?.[0].x).toBeCloseTo(0.5);
    });

    it("clamps before the start and after the end", () => {
        expect(frameAt(animation, -50)).toBe(animation.frames[0]);
        expect(frameAt(animation, 10_000)).toBe(animation.frames[1]);
    });

    it("uses the nearer frame when a hand appears or disappears", () => {
        const blink = parseAnimation(
            raw([
                [hand(0), null, pose(0)],
                [null, null, pose(1000)],
            ]),
        )!;
        expect(frameAt(blink, 10).left).not.toBeNull();
        expect(frameAt(blink, 30).left).toBeNull();
    });

    it("covers the whole movement with padding", () => {
        const bounds = animationBounds(animation, 0);
        expect(bounds.minY).toBeCloseTo(0);
        expect(bounds.maxY).toBeCloseTo(1);
        expect(animationBounds(animation).minY).toBeCloseTo(-0.3);
    });
});

describe("bones", () => {
    it("only connect existing points", () => {
        for (const [a, b] of HAND_BONES) expect(Math.max(a, b)).toBeLessThan(21);
        for (const [a, b] of BODY_BONES) expect(Math.max(a, b)).toBeLessThan(12);
    });
});
