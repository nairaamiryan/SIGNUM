import { CustomGesture, RecognitionSession } from "@/lib/db";
import type { Language } from "@/lib/constants";
import type { CustomGestureItem, CustomGestureSampleFrame } from "@/lib/types";

function serialize(row: unknown): CustomGestureItem {
    const data = (row as { get?: () => Record<string, unknown> }).get
        ? (row as { get: () => Record<string, unknown> }).get()
        : (row as Record<string, unknown>);
    const samples = Array.isArray(data.samples)
        ? (data.samples as CustomGestureSampleFrame[][])
        : [];
    const createdAt = data.createdAt;
    const updatedAt = data.updatedAt;
    return {
        id: String(data.id),
        label: String(data.label),
        language: String(data.language ?? "hy-WM") as Language,
        sampleCount: samples.length,
        samples,
        createdAt: createdAt instanceof Date ? createdAt.toISOString() : String(createdAt ?? ""),
        updatedAt: updatedAt instanceof Date ? updatedAt.toISOString() : String(updatedAt ?? ""),
    };
}

export async function listCustomGestures(userId: string): Promise<CustomGestureItem[]> {
    const rows = await CustomGesture.findAll({
        where: { userId },
        order: [["createdAt", "DESC"]],
    });
    return rows.map(serialize);
}

export async function createCustomGesture(
    userId: string,
    input: {
        label: string;
        language: Language;
        samples: CustomGestureSampleFrame[][];
    },
): Promise<{ status: "created"; gesture: CustomGestureItem } | { status: "duplicate" }> {
    const existing = await CustomGesture.findOne({ where: { userId, label: input.label } });
    if (existing) return { status: "duplicate" };

    const created = await CustomGesture.create({
        userId,
        label: input.label,
        language: input.language,
        samples: input.samples,
    });
    return { status: "created", gesture: serialize(created) };
}

export async function renameCustomGesture(
    userId: string,
    id: string,
    label: string,
): Promise<
    | { status: "updated"; gesture: CustomGestureItem }
    | { status: "not_found" }
    | { status: "duplicate" }
> {
    const row = await CustomGesture.findOne({ where: { id, userId } });
    if (!row) return { status: "not_found" };

    const duplicate = await CustomGesture.findOne({ where: { userId, label } });
    if (duplicate && String(duplicate.get("id")) !== id) {
        return { status: "duplicate" };
    }

    await row.update({ label });
    return { status: "updated", gesture: serialize(row) };
}

export async function deleteCustomGesture(userId: string, id: string): Promise<boolean> {
    const deleted = await CustomGesture.destroy({ where: { id, userId } });
    return deleted > 0;
}

export async function listCustomGesturesForSession(
    sessionId: string,
): Promise<CustomGestureItem[] | null> {
    const session = await RecognitionSession.findByPk(sessionId, { attributes: ["id", "userId"] });
    if (!session) return null;
    const userId = String(session.get("userId"));
    return listCustomGestures(userId);
}
