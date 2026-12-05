import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Runs against a real PostgreSQL database with all migrations applied. It is skipped
// unless TEST_DATABASE_URL is set, for example:
//   TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/signum_test npm test
const databaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)("password reset tokens in PostgreSQL", () => {
    type Db = typeof import("./db");
    type Repo = typeof import("./repositories/passwordResets");
    let db: Db;
    let repo: Repo;
    let hashing: typeof import("./passwordReset");

    const createdUsers: string[] = [];
    const MINUTE = 60_000;
    const base = new Date("2026-12-05T10:00:00.000Z");
    const at = (minutes: number) => new Date(base.getTime() + minutes * MINUTE);

    async function newUser(): Promise<string> {
        const email = `reset-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
        const row = await db.User.create({ email, passwordHash: "old-hash" });
        const { id } = row.get() as { id: string };
        createdUsers.push(id);
        return id;
    }

    async function passwordHashOf(userId: string): Promise<string> {
        const row = await db.User.findByPk(userId);
        return (row!.get() as { passwordHash: string }).passwordHash;
    }

    beforeAll(async () => {
        process.env.DATABASE_URL = databaseUrl;
        db = await import("./db");
        repo = await import("./repositories/passwordResets");
        hashing = await import("./passwordReset");
    });

    afterAll(async () => {
        await db.User.destroy({ where: { id: createdUsers } });
        await db.sequelize.close();
    });

    it("stores only the hash of the token", async () => {
        const userId = await newUser();

        const token = (await repo.issueResetToken(userId, base))!;

        const rows = await db.PasswordResetToken.findAll({ where: { userId } });
        expect(rows).toHaveLength(1);
        const row = rows[0].get() as { tokenHash: string; usedAt: Date | null; expiresAt: Date };
        expect(row.tokenHash).toBe(hashing.hashResetToken(token));
        expect(row.tokenHash).not.toContain(token);
        expect(row.usedAt).toBeNull();
        expect(row.expiresAt.getTime()).toBe(hashing.resetExpiry(base).getTime());
    });

    it("sets the password once and refuses the same token again", async () => {
        const userId = await newUser();
        const token = (await repo.issueResetToken(userId, base))!;

        expect(await repo.resetPasswordWithToken(token, "new-hash", at(5))).toBe(userId);
        expect(await passwordHashOf(userId)).toBe("new-hash");

        expect(await repo.resetPasswordWithToken(token, "other-hash", at(6))).toBeNull();
        expect(await passwordHashOf(userId)).toBe("new-hash");
    });

    it("lets only one of two simultaneous requests win", async () => {
        const userId = await newUser();
        const token = (await repo.issueResetToken(userId, base))!;

        const results = await Promise.all([
            repo.resetPasswordWithToken(token, "hash-a", at(1)),
            repo.resetPasswordWithToken(token, "hash-b", at(1)),
        ]);

        expect(results.filter((id) => id === userId)).toHaveLength(1);
        expect(results.filter((id) => id === null)).toHaveLength(1);
    });

    it("refuses an expired or an unknown token and keeps the password", async () => {
        const userId = await newUser();
        const token = (await repo.issueResetToken(userId, base))!;

        expect(await repo.resetPasswordWithToken(token, "late-hash", at(31))).toBeNull();
        expect(await repo.resetPasswordWithToken("unknown", "x-hash", at(1))).toBeNull();
        expect(await passwordHashOf(userId)).toBe("old-hash");
    });

    it("sends no new token during the cooldown and cancels the old one afterwards", async () => {
        const userId = await newUser();
        const first = (await repo.issueResetToken(userId, base))!;

        expect(await repo.issueResetToken(userId, new Date(base.getTime() + 10_000))).toBeNull();

        const second = (await repo.issueResetToken(userId, at(2)))!;
        expect(second).not.toBe(first);
        expect(await repo.resetPasswordWithToken(first, "stale-hash", at(3))).toBeNull();
        expect(await repo.resetPasswordWithToken(second, "fresh-hash", at(3))).toBe(userId);
    });

    it("cancels every other link when a password is reset", async () => {
        const userId = await newUser();
        const token = (await repo.issueResetToken(userId, base))!;
        const other = hashing.generateResetToken();
        await db.PasswordResetToken.create({
            userId,
            tokenHash: hashing.hashResetToken(other),
            expiresAt: at(20),
        });

        expect(await repo.resetPasswordWithToken(token, "new-hash", at(1))).toBe(userId);
        expect(await repo.resetPasswordWithToken(other, "evil-hash", at(2))).toBeNull();
        expect(await passwordHashOf(userId)).toBe("new-hash");
    });

    it("deletes tokens that expired long ago", async () => {
        const userId = await newUser();
        const old = (await repo.issueResetToken(userId, base))!;

        await repo.issueResetToken(await newUser(), at(60 * 25));

        const left = await db.PasswordResetToken.findOne({
            where: { tokenHash: hashing.hashResetToken(old) },
        });
        expect(left).toBeNull();
    });
});
