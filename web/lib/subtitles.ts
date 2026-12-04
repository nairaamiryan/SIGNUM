import {
    VIDEO_ACCEPTED_EXTENSIONS,
    VIDEO_ACCEPTED_MIME_TYPES,
    VIDEO_MAX_BYTES,
    VIDEO_SAMPLE_FPS,
    type Language,
} from "./constants";
import type { LandmarkFrame } from "./useHolisticLandmarks";

export interface SubtitleCue {
    startMs: number;
    endMs: number;
    text: string;
    glosses: string[];
    status: string;
}

export interface SubtitleResponse {
    language: Language;
    cues: SubtitleCue[];
}

export function validateVideoFile(file: {
    name: string;
    type: string;
    size: number;
}): string | null {
    const lowerName = file.name.toLowerCase();
    const validExt = VIDEO_ACCEPTED_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
    const validMime =
        !file.type ||
        (VIDEO_ACCEPTED_MIME_TYPES as readonly string[]).includes(file.type.toLowerCase());
    if (!validExt || !validMime) {
        return "upload.errors.unsupportedType";
    }
    if (file.size <= 0 || file.size > VIDEO_MAX_BYTES) {
        return "upload.errors.fileTooLarge";
    }
    return null;
}

/**
 * Derives an HTTP endpoint URL on the Gesture Recognition Service from NEXT_PUBLIC_WS_URL
 * (e.g. `ws://localhost:8000/ws` -> `http://localhost:8000/subtitles`).
 */
export function gestureServiceHttpUrl(wsUrl: string | undefined, path: string): string | null {
    const raw = (wsUrl ?? "").trim();
    if (!raw) return null;
    const normalizedPath = path.startsWith("/") ? path : `/${path}`;
    const httpUrl = raw.replace(/^wss:\/\//i, "https://").replace(/^ws:\/\//i, "http://");
    try {
        const parsed = new URL(httpUrl);
        parsed.pathname = normalizedPath;
        parsed.search = "";
        parsed.hash = "";
        return parsed.toString();
    } catch {
        return `${httpUrl.replace(/\/ws\/?$/i, "").replace(/\/+$/, "")}${normalizedPath}`;
    }
}

function pad(value: number, width: number = 2): string {
    return String(Math.max(0, Math.floor(value))).padStart(width, "0");
}

function formatTimestamp(ms: number, decimalSep: "," | "."): string {
    const totalMs = Math.max(0, Math.round(ms));
    const hours = Math.floor(totalMs / 3_600_000);
    const minutes = Math.floor((totalMs % 3_600_000) / 60_000);
    const seconds = Math.floor((totalMs % 60_000) / 1000);
    const millis = totalMs % 1000;
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}${decimalSep}${pad(millis, 3)}`;
}

export function formatSrtTimestamp(ms: number): string {
    return formatTimestamp(ms, ",");
}

export function formatVttTimestamp(ms: number): string {
    return formatTimestamp(ms, ".");
}

export function formatSrt(cues: readonly SubtitleCue[]): string {
    return cues
        .map(
            (cue, index) =>
                `${index + 1}\n${formatSrtTimestamp(cue.startMs)} --> ${formatSrtTimestamp(cue.endMs)}\n${cue.text}\n`,
        )
        .join("\n");
}

export function formatVtt(cues: readonly SubtitleCue[]): string {
    const body = cues
        .map(
            (cue) =>
                `${formatVttTimestamp(cue.startMs)} --> ${formatVttTimestamp(cue.endMs)}\n${cue.text}\n`,
        )
        .join("\n");
    return body ? `WEBVTT\n\n${body}` : "WEBVTT\n";
}

function seekTo(video: HTMLVideoElement, timeSeconds: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new DOMException("Aborted", "AbortError"));
            return;
        }
        const onSeeked = () => {
            cleanup();
            resolve();
        };
        const onError = () => {
            cleanup();
            reject(new Error("Video seek failed"));
        };
        const onAbort = () => {
            cleanup();
            reject(new DOMException("Aborted", "AbortError"));
        };
        const cleanup = () => {
            video.removeEventListener("seeked", onSeeked);
            video.removeEventListener("error", onError);
            signal?.removeEventListener("abort", onAbort);
        };
        video.addEventListener("seeked", onSeeked, { once: true });
        video.addEventListener("error", onError, { once: true });
        signal?.addEventListener("abort", onAbort, { once: true });
        video.currentTime = timeSeconds;
    });
}

/**
 * Steps through an HTMLVideoElement at VIDEO_SAMPLE_FPS, extracting MediaPipe
 * Holistic landmarks per frame with exact video timestamps.
 */
export async function extractVideoLandmarks(
    video: HTMLVideoElement,
    detectFrame: (video: HTMLVideoElement, timestampMs: number) => LandmarkFrame | null,
    onProgress?: (ratio: number) => void,
    signal?: AbortSignal,
): Promise<LandmarkFrame[]> {
    const duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) {
        return [];
    }

    const stepSec = 1 / VIDEO_SAMPLE_FPS;
    const totalSteps = Math.max(1, Math.floor(duration / stepSec) + 1);
    const frames: LandmarkFrame[] = [];

    for (let i = 0; i < totalSteps; i++) {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        const timeSec = Math.min(i * stepSec, Math.max(0, duration - 0.01));
        await seekTo(video, timeSec, signal);
        const tsMs = Math.round(timeSec * 1000);
        const frame = detectFrame(video, tsMs);
        if (frame) {
            frames.push({
                ...frame,
                timestamp: tsMs,
            });
        }
        onProgress?.((i + 1) / totalSteps);
    }

    return frames;
}

export async function requestOfflineSubtitles(
    endpointUrl: string,
    frames: readonly LandmarkFrame[],
    language: Language,
    signal?: AbortSignal,
): Promise<SubtitleResponse> {
    const res = await fetch(endpointUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            language,
            frames: frames.map((f) => ({
                timestamp: f.timestamp,
                leftHand: f.leftHand,
                rightHand: f.rightHand,
                face: f.face,
                pose: f.pose,
            })),
        }),
        signal,
    });
    if (!res.ok) {
        throw new Error(`Subtitle generation failed (${res.status})`);
    }
    return (await res.json()) as SubtitleResponse;
}
