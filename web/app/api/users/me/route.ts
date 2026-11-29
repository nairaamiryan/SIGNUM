import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { Op, UniqueConstraintError } from "sequelize";
import { sequelize, User } from "@/lib/db";
import { getUserId } from "@/lib/session-auth";
import { updateUserSchema } from "@/lib/schemas";
import { AuthProviderName, ERROR_MESSAGES, ProfileErrorCode } from "@/lib/constants";
import { logger } from "@/lib/logger";
import { toPublicUser, type UserRecord } from "@/lib/user-dto";

export async function GET(req: Request) {
    const userId = getUserId(req);
    if (!userId) return NextResponse.json({ error: ERROR_MESSAGES.UNAUTHORIZED }, { status: 401 });

    const user = await User.findByPk(userId);
    if (!user) return NextResponse.json({ error: ERROR_MESSAGES.NOT_FOUND }, { status: 404 });
    return NextResponse.json(toPublicUser(user.get() as UserRecord));
}

function refuse(error: string, code: string, status: number) {
    return NextResponse.json({ error, code }, { status });
}

export async function PATCH(req: Request) {
    const userId = getUserId(req);
    if (!userId) return NextResponse.json({ error: ERROR_MESSAGES.UNAUTHORIZED }, { status: 401 });

    const body: unknown = await req.json().catch(() => null);
    const parsed = updateUserSchema.safeParse(body);
    if (!parsed.success) {
        return NextResponse.json({ error: ERROR_MESSAGES.INVALID_INPUT }, { status: 400 });
    }
    const user = await User.findByPk(userId);
    if (!user) return NextResponse.json({ error: ERROR_MESSAGES.NOT_FOUND }, { status: 404 });

    const { currentPassword, email, ...changes } = parsed.data;
    const stored = user.get() as UserRecord;
    const updates: Record<string, unknown> = { ...changes };

    if (email !== undefined && email !== stored.email) {
        // The email of a Google account belongs to Google.
        if (stored.authProvider === AuthProviderName.GOOGLE) {
            return refuse(
                ERROR_MESSAGES.EMAIL_MANAGED_BY_PROVIDER,
                ProfileErrorCode.EMAIL_MANAGED_BY_PROVIDER,
                403,
            );
        }
        const passwordMatches =
            !!currentPassword &&
            !!stored.passwordHash &&
            (await bcrypt.compare(currentPassword, stored.passwordHash));
        if (!passwordMatches) {
            return refuse(
                ERROR_MESSAGES.CURRENT_PASSWORD_INCORRECT,
                ProfileErrorCode.INVALID_CURRENT_PASSWORD,
                403,
            );
        }

        const taken = await User.findOne({
            where: {
                id: { [Op.ne]: userId },
                [Op.and]: [
                    sequelize.where(
                        sequelize.fn("lower", sequelize.col("email")),
                        email.toLowerCase(),
                    ),
                ],
            },
        });
        if (taken) {
            return NextResponse.json(
                { error: ERROR_MESSAGES.EMAIL_ALREADY_REGISTERED },
                { status: 409 },
            );
        }
        updates.email = email;
    }

    try {
        await user.update(updates);
    } catch (error) {
        // Two people claimed the same email at the same moment.
        if (error instanceof UniqueConstraintError) {
            return NextResponse.json(
                { error: ERROR_MESSAGES.EMAIL_ALREADY_REGISTERED },
                { status: 409 },
            );
        }
        throw error;
    }
    if (updates.email) logger.info("APP", `User ${userId} changed their email`, { audit: true });
    return NextResponse.json(toPublicUser(user.get() as UserRecord));
}
