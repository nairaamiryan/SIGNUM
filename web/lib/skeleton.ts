import { SKELETON_COORDINATE_SCALE, SKELETON_FORMAT_VERSION } from "./constants";

// The 2D skeleton animation of a sign (KAN-44): MediaPipe landmarks of two hands and the
// upper body, stored by `gesture-service/scripts/export_dictionary.py`.

export const HAND_POINTS = 21;
export const POSE_POINTS = 12;

export interface SkeletonFrame {
    /** 21 points (x, y) of the left hand, null when the hand is not visible. */
    left: Point[] | null;
    right: Point[] | null;
    /** 12 upper-body points, see POSE below. */
    pose: Point[];
}

export interface Point {
    x: number;
    y: number;
}

export interface SkeletonAnimation {
    id: string;
    gloss: string;
    fps: number;
    frames: SkeletonFrame[];
}

/** The indices of the 12 pose points (the SPOTER order). */
export const POSE = {
    NOSE: 0,
    NECK: 1,
    RIGHT_EYE: 2,
    LEFT_EYE: 3,
    RIGHT_EAR: 4,
    LEFT_EAR: 5,
    RIGHT_SHOULDER: 6,
    LEFT_SHOULDER: 7,
    RIGHT_ELBOW: 8,
    LEFT_ELBOW: 9,
    RIGHT_WRIST: 10,
    LEFT_WRIST: 11,
} as const;

/** The MediaPipe hand connections (landmark index pairs). */
export const HAND_BONES: ReadonlyArray<readonly [number, number]> = [
    [0, 1],
    [1, 2],
    [2, 3],
    [3, 4],
    [0, 5],
    [5, 6],
    [6, 7],
    [7, 8],
    [5, 9],
    [9, 10],
    [10, 11],
    [11, 12],
    [9, 13],
    [13, 14],
    [14, 15],
    [15, 16],
    [13, 17],
    [17, 18],
    [18, 19],
    [19, 20],
    [0, 17],
];

export const BODY_BONES: ReadonlyArray<readonly [number, number]> = [
    [POSE.NOSE, POSE.NECK],
    [POSE.RIGHT_EYE, POSE.NOSE],
    [POSE.LEFT_EYE, POSE.NOSE],
    [POSE.RIGHT_EAR, POSE.RIGHT_EYE],
    [POSE.LEFT_EAR, POSE.LEFT_EYE],
    [POSE.NECK, POSE.RIGHT_SHOULDER],
    [POSE.NECK, POSE.LEFT_SHOULDER],
    [POSE.RIGHT_SHOULDER, POSE.RIGHT_ELBOW],
    [POSE.RIGHT_ELBOW, POSE.RIGHT_WRIST],
    [POSE.LEFT_SHOULDER, POSE.LEFT_ELBOW],
    [POSE.LEFT_ELBOW, POSE.LEFT_WRIST],
];

function toPoints(flat: unknown, count: number): Point[] | null {
    if (!Array.isArray(flat) || flat.length !== count * 2) return null;
    const points: Point[] = [];
    for (let i = 0; i < count; i++) {
        const x = flat[i * 2];
        const y = flat[i * 2 + 1];
        if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x + y)) return null;
        points.push({ x: x / SKELETON_COORDINATE_SCALE, y: y / SKELETON_COORDINATE_SCALE });
    }
    return points;
}

/** Validates a downloaded animation file; null when it is not a usable animation. */
export function parseAnimation(raw: unknown): SkeletonAnimation | null {
    if (!raw || typeof raw !== "object") return null;
    const data = raw as Record<string, unknown>;
    if (data.v !== SKELETON_FORMAT_VERSION) return null;
    if (typeof data.id !== "string" || typeof data.gloss !== "string") return null;
    if (typeof data.fps !== "number" || !(data.fps > 0) || !Array.isArray(data.frames)) return null;
    if (data.frames.length === 0) return null;

    const frames: SkeletonFrame[] = [];
    for (const item of data.frames) {
        if (!Array.isArray(item) || item.length !== 3) return null;
        const pose = toPoints(item[2], POSE_POINTS);
        const left = item[0] === null ? null : toPoints(item[0], HAND_POINTS);
        const right = item[1] === null ? null : toPoints(item[1], HAND_POINTS);
        if (!pose || (item[0] !== null && !left) || (item[1] !== null && !right)) return null;
        frames.push({ left, right, pose });
    }
    return { id: data.id, gloss: data.gloss, fps: data.fps, frames };
}

export function durationMs(animation: SkeletonAnimation): number {
    return (animation.frames.length / animation.fps) * 1000;
}

function mix(a: Point[], b: Point[], t: number): Point[] {
    return a.map((p, i) => ({ x: p.x + (b[i].x - p.x) * t, y: p.y + (b[i].y - p.y) * t }));
}

/** The frame at `elapsedMs`, interpolated between the two stored frames for smooth motion. */
export function frameAt(animation: SkeletonAnimation, elapsedMs: number): SkeletonFrame {
    const last = animation.frames.length - 1;
    const position = Math.min(Math.max((elapsedMs / 1000) * animation.fps, 0), last);
    const index = Math.floor(position);
    const t = position - index;
    const a = animation.frames[index];
    if (t === 0 || index >= last) return a;
    const b = animation.frames[index + 1];
    const hand = (x: Point[] | null, y: Point[] | null) =>
        x && y ? mix(x, y, t) : t < 0.5 ? x : y;
    return {
        left: hand(a.left, b.left),
        right: hand(a.right, b.right),
        pose: mix(a.pose, b.pose, t),
    };
}

export interface Bounds {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
}

/** The area covered by the whole animation, so the view stays still while the sign moves. */
export function animationBounds(animation: SkeletonAnimation, padding = 0.3): Bounds {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const frame of animation.frames) {
        for (const points of [frame.left, frame.right, frame.pose]) {
            for (const p of points ?? []) {
                minX = Math.min(minX, p.x);
                maxX = Math.max(maxX, p.x);
                minY = Math.min(minY, p.y);
                maxY = Math.max(maxY, p.y);
            }
        }
    }
    return {
        minX: minX - padding,
        maxX: maxX + padding,
        minY: minY - padding,
        maxY: maxY + padding,
    };
}
