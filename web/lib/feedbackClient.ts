import { ApiRoute, type Language } from "./constants";
import type { LandmarkSequence } from "./feedback";

// Browser call of the recognition feedback (KAN-47).

export interface FeedbackPayload {
    sessionId?: string;
    captionId?: string;
    language: Language;
    predictedText: string;
    predictedGlosses: string[];
    correctedText?: string;
    correctedGlosses?: string[];
    /** The choice of the user about the landmarks; sent whenever landmarks were available. */
    consent?: boolean;
    /** Only present when the user agreed to send them. */
    landmarkSequence?: LandmarkSequence;
}

export type SendFeedbackResult =
    { status: "sent"; landmarksStored: boolean } | { status: "limit" } | { status: "error" };

export async function sendFeedbackRequest(
    token: string,
    payload: FeedbackPayload,
): Promise<SendFeedbackResult> {
    try {
        const res = await fetch(ApiRoute.FEEDBACK, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify(payload),
        });
        if (res.status === 201) {
            const data = (await res.json()) as { landmarksStored?: boolean };
            return { status: "sent", landmarksStored: data.landmarksStored === true };
        }
        if (res.status === 409) return { status: "limit" };
        return { status: "error" };
    } catch {
        return { status: "error" };
    }
}
