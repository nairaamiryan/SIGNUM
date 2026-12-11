import { NextResponse } from "next/server";
import { ERROR_MESSAGES, HttpStatus } from "@/lib/constants";
import { listCustomGesturesForSession } from "@/lib/repositories/customGestures";
import { isServiceRequest } from "@/lib/service-auth";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
    if (!isServiceRequest(req)) {
        return NextResponse.json(
            { error: ERROR_MESSAGES.UNAUTHORIZED },
            { status: HttpStatus.UNAUTHORIZED },
        );
    }

    const { id } = await params;
    const gestures = await listCustomGesturesForSession(id);
    if (gestures === null) {
        return NextResponse.json(
            { error: ERROR_MESSAGES.SESSION_NOT_FOUND },
            { status: HttpStatus.NOT_FOUND },
        );
    }
    return NextResponse.json({ gestures });
}
