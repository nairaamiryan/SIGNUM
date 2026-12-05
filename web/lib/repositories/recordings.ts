import { QueryTypes } from "sequelize";
import { LandmarkRecording, sequelize } from "@/lib/db";
import { COLLECT_MAX_RECORDINGS_PER_USER } from "@/lib/constants";
import type { RecordingFrame, RecordingProgress } from "@/lib/collection";
import type { Language } from "@/lib/constants";

// Landmark recordings of the guided data collection (KAN-50).

export interface NewRecording {
    gloss: string;
    language: Language;
    durationMs: number;
    frames: RecordingFrame[];
}

/** One recording as the training export reads it; it carries no information about the user. */
export interface ExportedRecording {
    id: string;
    gloss: string;
    language: string;
    durationMs: number;
    frames: RecordingFrame[];
    createdAt: string;
}

/** The counts of every recorded sign: the user's own and everyone's. */
export async function getRecordingProgress(userId: string): Promise<RecordingProgress> {
    const rows = await sequelize.query<{ gloss: string; mine: string; total: string }>(
        `SELECT "gloss",
                COUNT(*) FILTER (WHERE "userId" = :userId) AS mine,
                COUNT(*) AS total
           FROM "landmark_recordings"
          GROUP BY "gloss"`,
        { replacements: { userId }, type: QueryTypes.SELECT },
    );
    const progress: RecordingProgress = {};
    for (const row of rows) {
        progress[row.gloss] = { mine: Number(row.mine), total: Number(row.total) };
    }
    return progress;
}

/** Saves a recording, or returns null when the user already recorded this sign too often. */
export async function createRecording(
    userId: string,
    data: NewRecording,
    now: Date = new Date(),
): Promise<{ id: string } | null> {
    const existing = await LandmarkRecording.count({ where: { userId, gloss: data.gloss } });
    if (existing >= COLLECT_MAX_RECORDINGS_PER_USER) return null;

    const row = await LandmarkRecording.create({
        userId,
        gloss: data.gloss,
        language: data.language,
        frameCount: data.frames.length,
        durationMs: data.durationMs,
        frames: data.frames,
        consentAt: now,
    });
    return { id: String((row as unknown as { id: string }).id) };
}

/** A page of all recordings for the training export, oldest first (a stable order). */
export async function listRecordingsForExport(
    offset: number,
    limit: number,
): Promise<{ total: number; recordings: ExportedRecording[] }> {
    const { count, rows } = await LandmarkRecording.findAndCountAll({
        order: [
            ["createdAt", "ASC"],
            ["id", "ASC"],
        ],
        offset,
        limit,
    });
    return {
        total: count,
        recordings: rows.map((row) => {
            const data = (row as unknown as { get: () => Record<string, unknown> }).get();
            const created = data.createdAt;
            return {
                id: String(data.id),
                gloss: String(data.gloss),
                language: String(data.language),
                durationMs: Number(data.durationMs),
                frames: data.frames as RecordingFrame[],
                createdAt: created instanceof Date ? created.toISOString() : String(created),
            };
        }),
    };
}
