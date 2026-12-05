import { Op } from "sequelize";
import { PasswordResetToken, User, sequelize } from "@/lib/db";
import {
    cooldownStart,
    generateResetToken,
    hashResetToken,
    resetExpiry,
    retentionStart,
} from "@/lib/passwordReset";

/**
 * Creates a reset token for the account and returns the token to put in the email, or
 * null when a link was sent a moment ago (so nobody can flood an inbox with emails).
 * Earlier links stop working: only the newest link of an account is valid.
 */
export async function issueResetToken(
    userId: string,
    now: Date = new Date(),
): Promise<string | null> {
    const recent = await PasswordResetToken.findOne({
        where: { userId, usedAt: null, createdAt: { [Op.gt]: cooldownStart(now) } },
    });
    if (recent) return null;

    // Keep the table small: forget tokens that expired long ago.
    await PasswordResetToken.destroy({ where: { expiresAt: { [Op.lt]: retentionStart(now) } } });
    await PasswordResetToken.update({ usedAt: now }, { where: { userId, usedAt: null } });

    const token = generateResetToken();
    await PasswordResetToken.create({
        userId,
        tokenHash: hashResetToken(token),
        expiresAt: resetExpiry(now),
        // The cooldown compares against this value, so it must come from the same clock.
        createdAt: now,
    });
    return token;
}

/**
 * Sets the new password of the account the token belongs to and returns its id, or null
 * when the token is unknown, expired or already used. Marking the token as used is one
 * conditional UPDATE, so two requests with the same token cannot both succeed.
 */
export async function resetPasswordWithToken(
    token: string,
    passwordHash: string,
    now: Date = new Date(),
): Promise<string | null> {
    return sequelize.transaction(async (transaction) => {
        const [count, rows] = await PasswordResetToken.update(
            { usedAt: now },
            {
                where: {
                    tokenHash: hashResetToken(token),
                    usedAt: null,
                    expiresAt: { [Op.gt]: now },
                },
                returning: true,
                transaction,
            },
        );
        if (count === 0) return null;

        const { userId } = rows[0].get() as { userId: string };
        await User.update({ passwordHash }, { where: { id: userId }, transaction });
        // A new password also cancels every other link that was sent before.
        await PasswordResetToken.update(
            { usedAt: now },
            { where: { userId, usedAt: null }, transaction },
        );
        return userId;
    });
}
