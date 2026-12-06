import { Caption, RecognitionFeedback, RecognitionSession, User } from "@/lib/db";
import { FEEDBACK_MAX_PER_CAPTION, type Language } from "@/lib/constants";
import { isUsableSequence, landmarksAllowed, type LandmarkSequence } from "@/lib/feedback";

// Corrections of recognition results (KAN-47).

export interface NewFeedback {
    sessionId?: string;
    captionId?: string;
    language: Language;
    predictedText: string;
    predictedGlosses: string[];
    correctedText?: string;
    correctedGlosses?: string[];
    /** The choice of the user for this correction; without it the account setting decides. */
    consent?: boolean;
    landmarkSequence?: LandmarkSequence;
}

export type CreateFeedbackResult =
    | { status: "created"; id: string; landmarksStored: boolean }
    | { status: "notFound" }
    | { status: "limit" };

/** One correction as the training export reads it; it carries no information about the user. */
export interface ExportedFeedback {
    id: string;
    language: string;
    predictedText: string;
    predictedGlosses: string[];
    correctedText: string | null;
    correctedGlosses: string[] | null;
    landmarkSequence: LandmarkSequence["frames"] | null;
    glossSpans: LandmarkSequence["glossSpans"] | null;
    createdAt: string;
}

function plain(row: unknown): Record<string, unknown> {
    return (row as { get: () => Record<string, unknown> }).get();
}

/**
 * Saves a correction. The landmarks are stored only when the user agreed (the choice sent with
 * the correction, or else the account setting) and when they are usable; otherwise the
 * correction is saved without them.
 */
export async function createFeedback(
    userId: string,
    data: NewFeedback,
    now: Date = new Date(),
): Promise<CreateFeedbackResult> {
    // Only the sessions and captions of the user can be corrected.
    if (data.sessionId) {
        const session = await RecognitionSession.findOne({
            where: { id: data.sessionId, userId },
        });
        if (!session) return { status: "notFound" };
    }
    let sessionId = data.sessionId ?? null;
    if (data.captionId) {
        const caption = await Caption.findByPk(data.captionId);
        const captionSessionId = caption ? String(plain(caption).sessionId) : null;
        const owner = captionSessionId
            ? await RecognitionSession.findOne({ where: { id: captionSessionId, userId } })
            : null;
        if (!owner) return { status: "notFound" };
        sessionId = captionSessionId;
    }

    const same = data.captionId
        ? { userId, captionId: data.captionId }
        : { userId, sessionId, predictedText: data.predictedText };
    if ((await RecognitionFeedback.count({ where: same })) >= FEEDBACK_MAX_PER_CAPTION) {
        return { status: "limit" };
    }

    let sequence: LandmarkSequence | null = null;
    if (data.landmarkSequence) {
        const account = await User.findByPk(userId);
        const optIn = account ? plain(account).feedbackOptIn === true : false;
        if (landmarksAllowed(data.consent, optIn) && isUsableSequence(data.landmarkSequence)) {
            sequence = data.landmarkSequence;
        }
    }

    const row = await RecognitionFeedback.create({
        userId,
        sessionId,
        captionId: data.captionId ?? null,
        language: data.language,
        predictedText: data.predictedText,
        predictedGlosses: data.predictedGlosses,
        correctedText: data.correctedText ?? null,
        correctedGlosses: data.correctedGlosses ?? null,
        landmarkSequence: sequence ? sequence.frames : null,
        glossSpans: sequence && sequence.glossSpans.length > 0 ? sequence.glossSpans : null,
        landmarksConsentAt: sequence ? now : null,
    });
    return { status: "created", id: String(plain(row).id), landmarksStored: sequence !== null };
}

/** A page of the corrections for retraining, oldest first (a stable order). */
export async function listFeedbackForExport(
    offset: number,
    limit: number,
    language?: Language,
): Promise<{ total: number; feedback: ExportedFeedback[] }> {
    const { count, rows } = await RecognitionFeedback.findAndCountAll({
        where: language ? { language } : {},
        order: [
            ["createdAt", "ASC"],
            ["id", "ASC"],
        ],
        offset,
        limit,
    });
    return {
        total: count,
        feedback: rows.map((row) => {
            const data = plain(row);
            const created = data.createdAt;
            return {
                id: String(data.id),
                language: String(data.language),
                predictedText: String(data.predictedText ?? ""),
                predictedGlosses: (data.predictedGlosses as string[]) ?? [],
                correctedText: (data.correctedText as string | null) ?? null,
                correctedGlosses: (data.correctedGlosses as string[] | null) ?? null,
                landmarkSequence:
                    (data.landmarkSequence as ExportedFeedback["landmarkSequence"]) ?? null,
                glossSpans: (data.glossSpans as ExportedFeedback["glossSpans"]) ?? null,
                createdAt: created instanceof Date ? created.toISOString() : String(created),
            };
        }),
    };
}
