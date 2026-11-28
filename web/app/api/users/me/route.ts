import { NextResponse } from "next/server";
import { User } from "@/lib/db";
import { getUserId } from "@/lib/session-auth";
import { updateUserSchema } from "@/lib/schemas";
import { ERROR_MESSAGES } from "@/lib/constants";
import { toPublicUser, type UserRecord } from "@/lib/user-dto";

const attributes = ["id", "email", "name", "avatarUrl", "autoSave", "createdAt"];

export async function GET(req: Request) {
    const userId = getUserId(req);
    if (!userId) return NextResponse.json({ error: ERROR_MESSAGES.UNAUTHORIZED }, { status: 401 });

    const user = await User.findByPk(userId, { attributes });
    if (!user) return NextResponse.json({ error: ERROR_MESSAGES.NOT_FOUND }, { status: 404 });
    return NextResponse.json(user);
}

export async function PATCH(req: Request) {
    const userId = getUserId(req);
    if (!userId) return NextResponse.json({ error: ERROR_MESSAGES.UNAUTHORIZED }, { status: 401 });

    const parsed = updateUserSchema.safeParse(await req.json());
    if (!parsed.success) {
        return NextResponse.json({ error: ERROR_MESSAGES.INVALID_INPUT }, { status: 400 });
    }
    const user = await User.findByPk(userId);
    if (!user) return NextResponse.json({ error: ERROR_MESSAGES.NOT_FOUND }, { status: 404 });
    await user.update(parsed.data);
    return NextResponse.json(toPublicUser(user.get() as UserRecord));
}
