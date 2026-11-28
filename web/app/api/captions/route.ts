import { NextResponse } from "next/server";
import { getUserId } from "@/lib/session-auth";
import { ERROR_MESSAGES } from "@/lib/constants";
import { historyQuerySchema, saveCaptionSchema } from "@/lib/schemas";
import {
    deleteAllSavedCaptions,
    listSavedCaptions,
    saveCaption,
} from "@/lib/repositories/savedCaptions";
import { logger } from "@/lib/logger";

// The saved history of the signed-in user. Every handler requires the user and
// the repository scopes all queries to that user.

export async function GET(req: Request) {
    const userId = getUserId(req);
    if (!userId) return NextResponse.json({ error: ERROR_MESSAGES.UNAUTHORIZED }, { status: 401 });

    const params = Object.fromEntries(new URL(req.url).searchParams);
    const parsed = historyQuerySchema.safeParse(params);
    if (!parsed.success) {
        return NextResponse.json({ error: ERROR_MESSAGES.INVALID_INPUT }, { status: 400 });
    }
    return NextResponse.json(await listSavedCaptions(userId, parsed.data));
}

export async function POST(req: Request) {
    const userId = getUserId(req);
    if (!userId) return NextResponse.json({ error: ERROR_MESSAGES.UNAUTHORIZED }, { status: 401 });

    const parsed = saveCaptionSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
        return NextResponse.json({ error: ERROR_MESSAGES.INVALID_INPUT }, { status: 400 });
    }

    const result = await saveCaption(userId, parsed.data);
    if (!result) {
        return NextResponse.json({ error: ERROR_MESSAGES.SESSION_NOT_FOUND }, { status: 404 });
    }
    logger.info("APP", "Caption saved to history", {
        audit: true,
        sessionId: parsed.data.sessionId,
    });
    return NextResponse.json(result.caption, { status: result.created ? 201 : 200 });
}

export async function DELETE(req: Request) {
    const userId = getUserId(req);
    if (!userId) return NextResponse.json({ error: ERROR_MESSAGES.UNAUTHORIZED }, { status: 401 });

    const deleted = await deleteAllSavedCaptions(userId);
    logger.info("APP", `Deleted all saved captions (${deleted})`, { audit: true });
    return NextResponse.json({ deleted });
}
