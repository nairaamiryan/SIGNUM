import { NextResponse } from "next/server";
import { z } from "zod";
import { getUserId } from "@/lib/session-auth";
import { ERROR_MESSAGES } from "@/lib/constants";
import { updateSavedCaptionSchema } from "@/lib/schemas";
import { deleteSavedCaption, updateSavedCaption } from "@/lib/repositories/savedCaptions";

type Context = { params: Promise<{ id: string }> };

const idSchema = z.string().uuid();

export async function PATCH(req: Request, { params }: Context) {
    const userId = getUserId(req);
    if (!userId) return NextResponse.json({ error: ERROR_MESSAGES.UNAUTHORIZED }, { status: 401 });

    const id = idSchema.safeParse((await params).id);
    if (!id.success) return NextResponse.json({ error: ERROR_MESSAGES.NOT_FOUND }, { status: 404 });

    const parsed = updateSavedCaptionSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
        return NextResponse.json({ error: ERROR_MESSAGES.INVALID_INPUT }, { status: 400 });
    }

    const caption = await updateSavedCaption(userId, id.data, parsed.data);
    if (!caption) return NextResponse.json({ error: ERROR_MESSAGES.NOT_FOUND }, { status: 404 });
    return NextResponse.json(caption);
}

export async function DELETE(req: Request, { params }: Context) {
    const userId = getUserId(req);
    if (!userId) return NextResponse.json({ error: ERROR_MESSAGES.UNAUTHORIZED }, { status: 401 });

    const id = idSchema.safeParse((await params).id);
    if (!id.success) return NextResponse.json({ error: ERROR_MESSAGES.NOT_FOUND }, { status: 404 });

    if (!(await deleteSavedCaption(userId, id.data))) {
        return NextResponse.json({ error: ERROR_MESSAGES.NOT_FOUND }, { status: 404 });
    }
    return NextResponse.json({ deleted: 1 });
}
