import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { resetPasswordWithToken } from "@/lib/repositories/passwordResets";
import { resetPasswordSchema } from "@/lib/schemas";
import { ERROR_MESSAGES, ResetErrorCode } from "@/lib/constants";
import { logger } from "@/lib/logger";

const BCRYPT_ROUNDS = 10;

// Sets a new password with the token from the reset email. A token works once and only
// until it expires; an unknown, expired or used token all get the same answer.
export async function POST(req: Request) {
    const body: unknown = await req.json().catch(() => null);
    const parsed = resetPasswordSchema.safeParse(body);
    if (!parsed.success) {
        return NextResponse.json({ error: ERROR_MESSAGES.INVALID_INPUT }, { status: 400 });
    }
    const { token, password } = parsed.data;

    const userId = await resetPasswordWithToken(token, await bcrypt.hash(password, BCRYPT_ROUNDS));
    if (!userId) {
        logger.warn("APP", "Password reset with an invalid or expired token", { audit: true });
        return NextResponse.json(
            { error: ERROR_MESSAGES.INVALID_RESET_TOKEN, code: ResetErrorCode.INVALID_TOKEN },
            { status: 400 },
        );
    }

    logger.info("APP", `User ${userId} reset their password with an email link`, { audit: true });
    return NextResponse.json({ success: true });
}
