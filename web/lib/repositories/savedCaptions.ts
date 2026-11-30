import { Op, type Model } from "sequelize";
import { Caption, RecognitionSession, RecognizedGesture } from "@/lib/db";
import {
    DEFAULT_RECOGNITION_LANGUAGE,
    EXPORT_MAX_ITEMS,
    Language,
    NlpFilter,
} from "@/lib/constants";
import type { HistoryFilterQuery, HistoryQuery, SaveCaptionInput } from "@/lib/schemas";

// Saved captions are the captions a user chose to keep (or auto-saved). Every
// query here is scoped to the owner: a caption belongs to a recognition
// session, and the session belongs to a user.

export interface SavedCaptionDto {
    id: string;
    sessionId: string;
    text: string;
    originalText: string | null;
    glosses: string[];
    confidence: number | null;
    isNlpGenerated: boolean;
    /** Armenian variant the sentence was recognized in: "hy-WM" or "hy-AM". */
    language: Language;
    isFavorite: boolean;
    savedAt: string | null;
    createdAt: string;
}

export interface SavedCaptionPage {
    items: SavedCaptionDto[];
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
}

function iso(value: unknown): string | null {
    return value instanceof Date ? value.toISOString() : value ? String(value) : null;
}

export function toSavedCaptionDto(row: Model): SavedCaptionDto {
    const c = row.get() as Record<string, unknown>;
    return {
        id: String(c.id),
        sessionId: String(c.sessionId),
        text: String(c.text),
        originalText: (c.originalText as string | null) ?? null,
        glosses: (c.glosses as string[]) ?? [],
        confidence: (c.confidence as number | null) ?? null,
        isNlpGenerated: Boolean(c.isNlpGenerated),
        language: (c.language as Language | undefined) ?? DEFAULT_RECOGNITION_LANGUAGE,
        isFavorite: Boolean(c.isFavorite),
        savedAt: iso(c.savedAt),
        createdAt: iso(c.createdAt) ?? "",
    };
}

/** Joins the caption to its session and keeps only the sessions of `userId`. */
function ownedBy(userId: string) {
    return [{ model: RecognitionSession, attributes: [], where: { userId }, required: true }];
}

/** Escapes the characters that have a meaning in a LIKE pattern. */
export function escapeLike(value: string): string {
    return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export type SaveResult = { caption: SavedCaptionDto; created: boolean } | null;

/**
 * Saves a sentence to the user's history. The recognition service already
 * stores every generated sentence under the session, so the saved caption is
 * matched to that row (by its recognized text) and marked as saved instead of
 * creating a duplicate. Saving the same sentence again changes nothing.
 * Returns null when the session does not belong to the user.
 */
export async function saveCaption(userId: string, input: SaveCaptionInput): Promise<SaveResult> {
    const session = await RecognitionSession.findOne({ where: { id: input.sessionId, userId } });
    if (!session) return null;

    // The text as it was recognized, before any edit by the user.
    const recognized = input.originalText ?? input.text;
    const originalText = input.text === recognized ? null : recognized;

    const existing = await Caption.findOne({
        where: {
            sessionId: input.sessionId,
            [Op.or]: [{ text: recognized }, { originalText: recognized }],
        },
        order: [
            ["isSaved", "DESC"],
            ["createdAt", "DESC"],
        ],
    });

    if (existing) {
        if (existing.get("isSaved")) {
            return { caption: toSavedCaptionDto(existing), created: false };
        }
        await existing.update({
            text: input.text,
            originalText,
            isSaved: true,
            savedAt: new Date(),
            isNlpGenerated: input.isNlpGenerated,
            language: input.language,
        });
        return { caption: toSavedCaptionDto(existing), created: false };
    }

    const created = await Caption.create({
        sessionId: input.sessionId,
        text: input.text,
        originalText,
        glosses: input.glosses,
        confidence: input.confidence ?? null,
        isNlpGenerated: input.isNlpGenerated,
        language: input.language,
        isSaved: true,
        savedAt: new Date(),
    });
    return { caption: toSavedCaptionDto(created), created: true };
}

/** The conditions of the history filters (search, favorites, NLP, day). */
function savedWhere(query: HistoryFilterQuery): Record<string, unknown> {
    const where: Record<string, unknown> = { isSaved: true };

    if (query.q) where.text = { [Op.iLike]: `%${escapeLike(query.q)}%` };
    if (query.favorite === "true") where.isFavorite = true;
    if (query.nlp === NlpFilter.NLP) where.isNlpGenerated = true;
    if (query.nlp === NlpFilter.RAW) where.isNlpGenerated = false;
    if (query.from || query.to) {
        where.savedAt = {
            ...(query.from ? { [Op.gte]: new Date(query.from) } : {}),
            ...(query.to ? { [Op.lt]: new Date(query.to) } : {}),
        };
    }
    return where;
}

export async function listSavedCaptions(
    userId: string,
    query: HistoryQuery,
): Promise<SavedCaptionPage> {
    const where = savedWhere(query);

    const { rows, count } = await Caption.findAndCountAll({
        where,
        include: ownedBy(userId),
        // Pinned phrases first, then the newest.
        order: [
            ["isFavorite", "DESC"],
            ["savedAt", "DESC"],
        ],
        limit: query.pageSize,
        offset: (query.page - 1) * query.pageSize,
    });

    return {
        items: rows.map(toSavedCaptionDto),
        total: count,
        page: query.page,
        pageSize: query.pageSize,
        totalPages: Math.max(1, Math.ceil(count / query.pageSize)),
    };
}

async function findOwnedSaved(userId: string, id: string) {
    return Caption.findOne({ where: { id, isSaved: true }, include: ownedBy(userId) });
}

export async function updateSavedCaption(
    userId: string,
    id: string,
    patch: { text?: string; isFavorite?: boolean },
): Promise<SavedCaptionDto | null> {
    const row = await findOwnedSaved(userId, id);
    if (!row) return null;

    const changes: Record<string, unknown> = {};
    if (patch.isFavorite !== undefined) changes.isFavorite = patch.isFavorite;

    if (patch.text !== undefined && patch.text !== row.get("text")) {
        // Keep the recognized text the first time the saved text is edited.
        const recognized =
            (row.get("originalText") as string | null) ?? (row.get("text") as string);
        changes.text = patch.text;
        changes.originalText = patch.text === recognized ? null : recognized;
    }

    await row.update(changes);
    return toSavedCaptionDto(row);
}

export async function deleteSavedCaption(userId: string, id: string): Promise<boolean> {
    const row = await findOwnedSaved(userId, id);
    if (!row) return false;
    await row.destroy();
    return true;
}

/** Deletes every saved caption of the user. Returns how many were deleted. */
export async function deleteAllSavedCaptions(userId: string): Promise<number> {
    const rows = await Caption.findAll({
        attributes: ["id"],
        where: { isSaved: true },
        include: ownedBy(userId),
    });
    const ids = rows.map((row) => row.get("id") as string);
    if (ids.length === 0) return 0;
    return Caption.destroy({ where: { id: { [Op.in]: ids } } });
}

export interface ExportedGesture {
    gloss: string;
    classId: number | null;
    confidence: number;
    recognizedAt: string | null;
}

export interface ExportedSession {
    id: string;
    status: string;
    startedAt: string | null;
    endedAt: string | null;
    gestures: ExportedGesture[];
}

export interface HistoryExportData {
    items: SavedCaptionDto[];
    /** The sessions of the items, with their gestures (only when asked for). */
    sessions: ExportedSession[];
}

/**
 * The saved captions of the user that match the filters, oldest first, for an
 * export. Nothing is paged, but there is an upper limit. With `withSessions`
 * the sessions of the captions and their recognized gestures are included.
 */
export async function loadHistoryExport(
    userId: string,
    filters: HistoryFilterQuery,
    withSessions: boolean,
): Promise<HistoryExportData> {
    const rows = await Caption.findAll({
        where: savedWhere(filters),
        include: ownedBy(userId),
        order: [
            ["savedAt", "ASC"],
            ["createdAt", "ASC"],
        ],
        limit: EXPORT_MAX_ITEMS,
    });
    const items = rows.map(toSavedCaptionDto);
    if (!withSessions || items.length === 0) return { items, sessions: [] };

    const sessionIds = [...new Set(items.map((item) => item.sessionId))];
    // The sessions are looked up with the user id as well: only their own data is exported.
    const sessions = await RecognitionSession.findAll({
        where: { id: { [Op.in]: sessionIds }, userId },
        order: [["startedAt", "ASC"]],
    });
    const ownedIds = sessions.map((session) => session.get("id") as string);
    const gestures = await RecognizedGesture.findAll({
        // The landmark data is large and is not part of the export.
        attributes: ["sessionId", "gloss", "classId", "confidence", "recognizedAt"],
        where: { sessionId: { [Op.in]: ownedIds } },
        order: [["recognizedAt", "ASC"]],
    });

    const bySession = new Map<string, ExportedGesture[]>();
    for (const row of gestures) {
        const g = row.get() as Record<string, unknown>;
        const list = bySession.get(String(g.sessionId)) ?? [];
        list.push({
            gloss: String(g.gloss),
            classId: (g.classId as number | null) ?? null,
            confidence: Number(g.confidence),
            recognizedAt: iso(g.recognizedAt),
        });
        bySession.set(String(g.sessionId), list);
    }

    return {
        items,
        sessions: sessions.map((session) => {
            const s = session.get() as Record<string, unknown>;
            return {
                id: String(s.id),
                status: String(s.status),
                startedAt: iso(s.startedAt),
                endedAt: iso(s.endedAt),
                gestures: bySession.get(String(s.id)) ?? [],
            };
        }),
    };
}
