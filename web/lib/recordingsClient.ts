import { ApiRoute, type Language, RecordingRejection } from "./constants";
import type { RecordingFrame, RecordingProgress } from "./collection";

// Browser calls of the guided data collection (KAN-50).

export async function fetchRecordingProgress(token: string): Promise<RecordingProgress | null> {
    try {
        const res = await fetch(ApiRoute.RECORDINGS, {
            headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return null;
        return (await res.json()) as RecordingProgress;
    } catch {
        return null;
    }
}

export type SaveRecordingResult =
    | { status: "saved"; progress: { mine: number; total: number } }
    | { status: "rejected"; reason: RecordingRejection | null }
    | { status: "limit" }
    | { status: "error" };

const REJECTIONS: readonly string[] = Object.values(RecordingRejection);

export async function saveRecordingRequest(
    token: string,
    recording: {
        gloss: string;
        language: Language;
        durationMs: number;
        frames: RecordingFrame[];
    },
): Promise<SaveRecordingResult> {
    try {
        const res = await fetch(ApiRoute.RECORDINGS, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
            },
            // Saving is only possible after the user ticked the consent box.
            body: JSON.stringify({ ...recording, consent: true }),
        });
        if (res.status === 201) {
            const data = (await res.json()) as { progress: { mine: number; total: number } };
            return { status: "saved", progress: data.progress };
        }
        if (res.status === 422) {
            const data = (await res.json().catch(() => ({}))) as { reason?: string };
            const reason = REJECTIONS.includes(data.reason ?? "")
                ? (data.reason as RecordingRejection)
                : null;
            return { status: "rejected", reason };
        }
        if (res.status === 409) return { status: "limit" };
        return { status: "error" };
    } catch {
        return { status: "error" };
    }
}
