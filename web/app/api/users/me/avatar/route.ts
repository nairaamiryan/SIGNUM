import { NextResponse } from "next/server";
import { User } from "@/lib/db";
import { getUserId } from "@/lib/session-auth";
import { detectImageType, toDataUrl } from "@/lib/avatar";
import { AVATAR_MAX_BYTES, ERROR_MESSAGES } from "@/lib/constants";
import { toPublicUser, type UserRecord } from "@/lib/user-dto";

// Allow the multipart envelope around the largest accepted picture.
const MAX_REQUEST_BYTES = AVATAR_MAX_BYTES + 64 * 1024;

/** Stores the uploaded picture (form field "file") as the profile picture. */
export async function POST(req: Request) {
    const userId = getUserId(req);
    if (!userId) return NextResponse.json({ error: ERROR_MESSAGES.UNAUTHORIZED }, { status: 401 });

    const declared = Number(req.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > MAX_REQUEST_BYTES) {
        return NextResponse.json({ error: ERROR_MESSAGES.AVATAR_TOO_LARGE }, { status: 413 });
    }

    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) {
        return NextResponse.json({ error: ERROR_MESSAGES.INVALID_INPUT }, { status: 400 });
    }
    if (file.size > AVATAR_MAX_BYTES) {
        return NextResponse.json({ error: ERROR_MESSAGES.AVATAR_TOO_LARGE }, { status: 413 });
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    // The declared type is ignored: only the real content decides.
    const mimeType = detectImageType(bytes);
    if (!mimeType) {
        return NextResponse.json(
            { error: ERROR_MESSAGES.AVATAR_UNSUPPORTED_TYPE },
            { status: 415 },
        );
    }

    const user = await User.findByPk(userId);
    if (!user) return NextResponse.json({ error: ERROR_MESSAGES.NOT_FOUND }, { status: 404 });
    // The new picture replaces the old one (an upload or a Google picture).
    await user.update({ avatarUrl: toDataUrl(bytes, mimeType) });
    return NextResponse.json(toPublicUser(user.get() as UserRecord));
}

export async function DELETE(req: Request) {
    const userId = getUserId(req);
    if (!userId) return NextResponse.json({ error: ERROR_MESSAGES.UNAUTHORIZED }, { status: 401 });

    const user = await User.findByPk(userId);
    if (!user) return NextResponse.json({ error: ERROR_MESSAGES.NOT_FOUND }, { status: 404 });
    await user.update({ avatarUrl: null });
    return NextResponse.json(toPublicUser(user.get() as UserRecord));
}
