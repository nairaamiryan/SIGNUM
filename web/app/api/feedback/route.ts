import { NextResponse } from "next/server";
import { ERROR_MESSAGES, HttpStatus } from "@/lib/constants";
import { logger } from "@/lib/logger";
import { createFeedback } from "@/lib/repositories/feedback";
import { feedbackSchema } from "@/lib/schemas";
import { getUserId } from "@/lib/session-auth";

// A correction of a misrecognized sign or sentence (KAN-47). Only signed-in users can send
// one. The landmarks of the utterance are kept only when the user agreed to it.
export async function POST(req: Request) {
    const userId = getUserId(req);
    if (!userId) return NextResponse.json({ error: ERROR_MESSAGES.UNAUTHORIZED }, { status: 401 });

    const parsed = feedbackSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
        return NextResponse.json({ error: ERROR_MESSAGES.INVALID_INPUT }, { status: 400 });
    }

    const result = await createFeedback(userId, parsed.data);
    if (result.status === "notFound") {
        return NextResponse.json({ error: ERROR_MESSAGES.NOT_FOUND }, { status: 404 });
    }
    if (result.status === "limit") {
        return NextResponse.json(
            { error: ERROR_MESSAGES.FEEDBACK_LIMIT_REACHED },
            { status: HttpStatus.CONFLICT },
        );
    }
    logger.info("APP", `Recognition feedback saved (landmarks stored: ${result.landmarksStored})`, {
        audit: true,
    });
    return NextResponse.json(
        { id: result.id, landmarksStored: result.landmarksStored },
        { status: 201 },
    );
}
