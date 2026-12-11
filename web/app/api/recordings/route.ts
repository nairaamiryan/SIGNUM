import { NextResponse } from "next/server";
import { assessRecording, COLLECTABLE_GLOSSES } from "@/lib/collection";
import { ERROR_MESSAGES } from "@/lib/constants";
import { customSignExists } from "@/lib/repositories/customSigns";
import { createRecording, getRecordingProgress } from "@/lib/repositories/recordings";
import { recordingSchema } from "@/lib/schemas";
import { getUserId } from "@/lib/session-auth";

// Guided data collection (KAN-50). GET returns how many recordings every sign has;
// POST saves one landmark recording after the same quality check the page ran. There is no
// limit per user and sign.

export async function GET(req: Request) {
    const userId = getUserId(req);
    if (!userId) return NextResponse.json({ error: ERROR_MESSAGES.UNAUTHORIZED }, { status: 401 });
    return NextResponse.json(await getRecordingProgress(userId));
}

export async function POST(req: Request) {
    const userId = getUserId(req);
    if (!userId) return NextResponse.json({ error: ERROR_MESSAGES.UNAUTHORIZED }, { status: 401 });

    const body: unknown = await req.json().catch(() => null);
    const parsed = recordingSchema.safeParse(body);
    if (!parsed.success) {
        return NextResponse.json({ error: ERROR_MESSAGES.INVALID_INPUT }, { status: 400 });
    }
    const { gloss, language, durationMs, frames } = parsed.data;
    const recording = { gloss, language, durationMs, frames };

    // A dictionary sign or a sign that a user created on the collect page.
    if (!COLLECTABLE_GLOSSES.has(gloss) && !(await customSignExists(gloss))) {
        return NextResponse.json({ error: ERROR_MESSAGES.INVALID_INPUT }, { status: 400 });
    }

    const assessment = assessRecording(recording.frames);
    if (!assessment.ok) {
        return NextResponse.json(
            { error: ERROR_MESSAGES.RECORDING_REJECTED, reason: assessment.reason },
            { status: 422 },
        );
    }

    const saved = await createRecording(userId, recording);
    return NextResponse.json(
        { id: saved.id, progress: (await getRecordingProgress(userId))[recording.gloss] },
        { status: 201 },
    );
}
