import { NextResponse } from "next/server";
import { ERROR_MESSAGES } from "@/lib/constants";
import { getPracticeStats, recordPracticeAttempt } from "@/lib/repositories/practice";
import { practiceAttemptSchema } from "@/lib/schemas";
import { getUserId } from "@/lib/session-auth";

export async function GET(req: Request) {
    const userId = getUserId(req);
    if (!userId) return NextResponse.json({ error: ERROR_MESSAGES.UNAUTHORIZED }, { status: 401 });
    return NextResponse.json(await getPracticeStats(userId));
}

export async function POST(req: Request) {
    const userId = getUserId(req);
    if (!userId) return NextResponse.json({ error: ERROR_MESSAGES.UNAUTHORIZED }, { status: 401 });

    const parsed = practiceAttemptSchema.safeParse(await req.json());
    if (!parsed.success) {
        return NextResponse.json({ error: ERROR_MESSAGES.INVALID_INPUT }, { status: 400 });
    }

    return NextResponse.json(await recordPracticeAttempt(userId, parsed.data.passed));
}
