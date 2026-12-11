import { NextResponse } from "next/server";
import { ERROR_MESSAGES, HttpStatus } from "@/lib/constants";
import { createCustomGesture, listCustomGestures } from "@/lib/repositories/customGestures";
import { createCustomGestureSchema } from "@/lib/schemas";
import { getUserId } from "@/lib/session-auth";

export async function GET(req: Request) {
    const userId = getUserId(req);
    if (!userId) {
        return NextResponse.json(
            { error: ERROR_MESSAGES.UNAUTHORIZED },
            { status: HttpStatus.UNAUTHORIZED },
        );
    }
    return NextResponse.json({ gestures: await listCustomGestures(userId) });
}

export async function POST(req: Request) {
    const userId = getUserId(req);
    if (!userId) {
        return NextResponse.json(
            { error: ERROR_MESSAGES.UNAUTHORIZED },
            { status: HttpStatus.UNAUTHORIZED },
        );
    }

    let body: unknown;
    try {
        body = await req.json();
    } catch {
        return NextResponse.json(
            { error: ERROR_MESSAGES.INVALID_INPUT },
            { status: HttpStatus.BAD_REQUEST },
        );
    }

    const parsed = createCustomGestureSchema.safeParse(body);
    if (!parsed.success) {
        return NextResponse.json(
            { error: ERROR_MESSAGES.INVALID_INPUT },
            { status: HttpStatus.BAD_REQUEST },
        );
    }

    const result = await createCustomGesture(userId, parsed.data);
    if (result.status === "duplicate") {
        return NextResponse.json(
            { error: "A custom gesture with this label already exists" },
            { status: HttpStatus.CONFLICT },
        );
    }
    return NextResponse.json(result.gesture, { status: 201 });
}
