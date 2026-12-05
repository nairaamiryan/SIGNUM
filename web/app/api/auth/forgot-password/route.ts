import { after, NextResponse } from "next/server";
import { User } from "@/lib/db";
import { sendPasswordResetEmail } from "@/lib/email";
import { issueResetToken } from "@/lib/repositories/passwordResets";
import { forgotPasswordSchema } from "@/lib/schemas";
import { ERROR_MESSAGES } from "@/lib/constants";
import { logger } from "@/lib/logger";
import type { UserRecord } from "@/lib/user-dto";

// Asks for a password reset email. The answer is always the same 200 for a well-formed
// email, whether or not an account exists, so the endpoint cannot be used to find out who
// is registered. The work for an existing account (token, email) runs after the response,
// so the response time does not give the account away either.
export async function POST(req: Request) {
    const body: unknown = await req.json().catch(() => null);
    const parsed = forgotPasswordSchema.safeParse(body);
    if (!parsed.success) {
        return NextResponse.json({ error: ERROR_MESSAGES.INVALID_INPUT }, { status: 400 });
    }
    const { email, language } = parsed.data;

    const found = await User.findOne({ where: { email } });
    const user = found?.get() as UserRecord | undefined;

    // Accounts that sign in with Google only have no password to reset.
    if (user?.passwordHash) {
        const userId = user.id;
        after(async () => {
            try {
                const token = await issueResetToken(userId);
                if (!token) return;
                const result = await sendPasswordResetEmail({ to: email, token, language });
                logger.info("APP", `Password reset requested for user ${userId} (${result})`, {
                    audit: true,
                });
            } catch (error) {
                const reason = error instanceof Error ? error.message : String(error);
                logger.error("APP", `Password reset request failed for user ${userId}: ${reason}`);
            }
        });
    }

    return NextResponse.json({ success: true });
}
