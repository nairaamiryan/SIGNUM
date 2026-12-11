import { NextResponse } from "next/server";
import { ERROR_MESSAGES, HttpStatus } from "@/lib/constants";
import { deleteCustomGesture, renameCustomGesture } from "@/lib/repositories/customGestures";
import { renameCustomGestureSchema } from "@/lib/schemas";
import { getUserId } from "@/lib/session-auth";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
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

    const parsed = renameCustomGestureSchema.safeParse(body);
    if (!parsed.success) {
        return NextResponse.json(
            { error: ERROR_MESSAGES.INVALID_INPUT },
            { status: HttpStatus.BAD_REQUEST },
        );
    }

    const { id } = await params;
    const result = await renameCustomGesture(userId, id, parsed.data.label);
    if (result.status === "not_found") {
        return NextResponse.json(
            { error: ERROR_MESSAGES.NOT_FOUND },
            { status: HttpStatus.NOT_FOUND },
        );
    }
    if (result.status === "duplicate") {
        return NextResponse.json(
            { error: "A custom gesture with this label already exists" },
            { status: HttpStatus.CONFLICT },
        );
    }
    return NextResponse.json(result.gesture);
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
    const userId = getUserId(req);
    if (!userId) {
        return NextResponse.json(
            { error: ERROR_MESSAGES.UNAUTHORIZED },
            { status: HttpStatus.UNAUTHORIZED },
        );
    }

    const { id } = await params;
    const deleted = await deleteCustomGesture(userId, id);
    if (!deleted) {
        return NextResponse.json(
            { error: ERROR_MESSAGES.NOT_FOUND },
            { status: HttpStatus.NOT_FOUND },
        );
    }
    return NextResponse.json({ ok: true });
}
