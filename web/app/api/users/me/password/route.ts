import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { User } from "@/lib/db";
import { getUserId } from "@/lib/session-auth";
import { changePasswordSchema } from "@/lib/schemas";
import { ERROR_MESSAGES, ProfileErrorCode } from "@/lib/constants";
import { logger } from "@/lib/logger";
import type { UserRecord } from "@/lib/user-dto";

const BCRYPT_ROUNDS = 10;

export async function PATCH(req: Request) {
    const userId = getUserId(req);
    if (!userId) return NextResponse.json({ error: ERROR_MESSAGES.UNAUTHORIZED }, { status: 401 });

    const body: unknown = await req.json().catch(() => null);
    const parsed = changePasswordSchema.safeParse(body);
    if (!parsed.success) {
        return NextResponse.json({ error: ERROR_MESSAGES.INVALID_INPUT }, { status: 400 });
    }
    const { currentPassword, newPassword } = parsed.data;

    const user = await User.findByPk(userId);
    if (!user) return NextResponse.json({ error: ERROR_MESSAGES.NOT_FOUND }, { status: 404 });
    const { passwordHash } = user.get() as UserRecord;

    // Accounts that sign in with Google only have no password to change.
    if (!passwordHash) {
        return NextResponse.json(
            { error: ERROR_MESSAGES.NO_LOCAL_PASSWORD, code: ProfileErrorCode.NO_LOCAL_PASSWORD },
            { status: 403 },
        );
    }
    if (!(await bcrypt.compare(currentPassword, passwordHash))) {
        return NextResponse.json(
            {
                error: ERROR_MESSAGES.CURRENT_PASSWORD_INCORRECT,
                code: ProfileErrorCode.INVALID_CURRENT_PASSWORD,
            },
            { status: 403 },
        );
    }
    if (currentPassword === newPassword) {
        return NextResponse.json(
            { error: ERROR_MESSAGES.PASSWORD_UNCHANGED, code: ProfileErrorCode.PASSWORD_UNCHANGED },
            { status: 400 },
        );
    }

    await user.update({ passwordHash: await bcrypt.hash(newPassword, BCRYPT_ROUNDS) });
    logger.info("APP", `User ${userId} changed their password`, { audit: true });
    return NextResponse.json({ success: true });
}
