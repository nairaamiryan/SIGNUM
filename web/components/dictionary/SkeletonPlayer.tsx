"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { PlaybackSpeed, SKELETON_MAX_FPS } from "@/lib/constants";
import {
    animationBounds,
    BODY_BONES,
    durationMs,
    frameAt,
    HAND_BONES,
    type Point,
    type SkeletonAnimation,
} from "@/lib/skeleton";

const CANVAS_SIZE = 640;
const MIN_FRAME_INTERVAL_MS = 1000 / SKELETON_MAX_FPS;
const LEFT_HAND_COLOR = "#2563eb";
const RIGHT_HAND_COLOR = "#ea580c";
const SPEEDS = [PlaybackSpeed.HALF, PlaybackSpeed.NORMAL] as const;

function prefersReducedMotion(): boolean {
    return (
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
}

interface Props {
    animation: SkeletonAnimation;
    /** The name of the sign, for the accessible label of the drawing. */
    label: string;
}

/**
 * Draws the skeleton of a sign frame by frame on a canvas (about 30 fps, interpolated between
 * the stored frames) with Play / Pause, Replay and Speed controls. Remount it (`key`) for a
 * new animation.
 */
export default function SkeletonPlayer({ animation, label }: Props) {
    const { t } = useTranslation();
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const elapsedRef = useRef(0);
    const [playing, setPlaying] = useState(() => !prefersReducedMotion());
    const [speed, setSpeed] = useState<PlaybackSpeed>(PlaybackSpeed.NORMAL);

    const total = useMemo(() => durationMs(animation), [animation]);
    const bounds = useMemo(() => animationBounds(animation), [animation]);

    const draw = useCallback(
        (elapsed: number) => {
            const canvas = canvasRef.current;
            const ctx = canvas?.getContext("2d");
            if (!canvas || !ctx) return;

            const frame = frameAt(animation, elapsed);
            const width = bounds.maxX - bounds.minX;
            const height = bounds.maxY - bounds.minY;
            const scale = CANVAS_SIZE / Math.max(width, height);
            const offsetX = (CANVAS_SIZE - width * scale) / 2;
            const offsetY = (CANVAS_SIZE - height * scale) / 2;
            const toCanvas = (p: Point) => ({
                x: (p.x - bounds.minX) * scale + offsetX,
                y: (p.y - bounds.minY) * scale + offsetY,
            });

            ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
            ctx.lineCap = "round";
            ctx.lineJoin = "round";

            const bones = (
                points: Point[],
                list: ReadonlyArray<readonly [number, number]>,
                color: string,
                lineWidth: number,
                dotRadius: number,
            ) => {
                ctx.strokeStyle = color;
                ctx.fillStyle = color;
                ctx.lineWidth = lineWidth;
                ctx.beginPath();
                for (const [a, b] of list) {
                    const from = toCanvas(points[a]);
                    const to = toCanvas(points[b]);
                    ctx.moveTo(from.x, from.y);
                    ctx.lineTo(to.x, to.y);
                }
                ctx.stroke();
                for (const point of points) {
                    const p = toCanvas(point);
                    ctx.beginPath();
                    ctx.arc(p.x, p.y, dotRadius, 0, Math.PI * 2);
                    ctx.fill();
                }
            };

            const bodyColor = getComputedStyle(canvas).color;
            bones(frame.pose, BODY_BONES, bodyColor, 7, 6);
            if (frame.left) bones(frame.left, HAND_BONES, LEFT_HAND_COLOR, 4, 4);
            if (frame.right) bones(frame.right, HAND_BONES, RIGHT_HAND_COLOR, 4, 4);
        },
        [animation, bounds],
    );

    // The animation loop: time based, so the speed setting does not change the smoothness.
    useEffect(() => {
        draw(elapsedRef.current);
        if (!playing) return;
        let frameId = 0;
        let previous: number | null = null;
        let lastDraw = 0;
        const tick = (now: number) => {
            if (previous === null) previous = now;
            if (now - lastDraw >= MIN_FRAME_INTERVAL_MS) {
                elapsedRef.current = Math.min(elapsedRef.current + (now - previous) * speed, total);
                previous = now;
                lastDraw = now;
                draw(elapsedRef.current);
                if (elapsedRef.current >= total) {
                    setPlaying(false);
                    return;
                }
            }
            frameId = requestAnimationFrame(tick);
        };
        frameId = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frameId);
    }, [playing, speed, total, draw]);

    const togglePlay = () => {
        if (!playing && elapsedRef.current >= total) elapsedRef.current = 0; // play again
        setPlaying((value) => !value);
    };

    const replay = () => {
        elapsedRef.current = 0;
        draw(0);
        setPlaying(true);
    };

    return (
        <div className="flex flex-col gap-3">
            <div className="rounded-lg border bg-muted/30 p-2 text-foreground">
                <canvas
                    ref={canvasRef}
                    width={CANVAS_SIZE}
                    height={CANVAS_SIZE}
                    role="img"
                    aria-label={t("dictionary.canvasLabel", { gloss: label })}
                    className="mx-auto aspect-square w-full max-w-[28rem]"
                />
            </div>

            <div className="flex flex-wrap items-center gap-2">
                <Button type="button" size="sm" onClick={togglePlay}>
                    {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
                    {playing ? t("dictionary.pause") : t("dictionary.play")}
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={replay}>
                    <RotateCcw className="size-4" />
                    {t("dictionary.replay")}
                </Button>
                <div
                    role="group"
                    aria-label={t("dictionary.speed")}
                    className="ml-auto flex items-center gap-1"
                >
                    <span className="mr-1 text-sm text-muted-foreground">
                        {t("dictionary.speed")}
                    </span>
                    {SPEEDS.map((value) => (
                        <Button
                            key={value}
                            type="button"
                            size="sm"
                            variant={speed === value ? "default" : "outline"}
                            aria-pressed={speed === value}
                            onClick={() => setSpeed(value)}
                        >
                            {value}x
                        </Button>
                    ))}
                </div>
            </div>

            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <li className="flex items-center gap-1.5">
                    <span
                        className="size-2.5 rounded-full"
                        style={{ background: LEFT_HAND_COLOR }}
                    />
                    {t("dictionary.leftHand")}
                </li>
                <li className="flex items-center gap-1.5">
                    <span
                        className="size-2.5 rounded-full"
                        style={{ background: RIGHT_HAND_COLOR }}
                    />
                    {t("dictionary.rightHand")}
                </li>
                <li className="flex items-center gap-1.5">
                    <span className="size-2.5 rounded-full bg-foreground" />
                    {t("dictionary.body")}
                </li>
            </ul>
        </div>
    );
}
