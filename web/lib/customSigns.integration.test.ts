import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Runs against a real PostgreSQL database with all migrations applied (see
// recordings.integration.test.ts); skipped unless TEST_DATABASE_URL is set.
const databaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)("created signs in PostgreSQL", () => {
    let db: typeof import("./db");
    let signs: typeof import("./repositories/customSigns");
    let recordings: typeof import("./repositories/recordings");
    let userId = "";
    const word = `ՓՈՐՁ${Date.now()}`;

    beforeAll(async () => {
        process.env.DATABASE_URL = databaseUrl;
        db = await import("./db");
        signs = await import("./repositories/customSigns");
        recordings = await import("./repositories/recordings");
        const row = await db.User.create({
            email: `sign-${Date.now()}@example.com`,
            passwordHash: "hash",
        });
        userId = (row.get() as { id: string }).id;
    });

    afterAll(async () => {
        await db.CustomSign.destroy({ where: { gloss: word } });
        await db.LandmarkRecording.destroy({ where: { gloss: word } });
        await db.User.destroy({ where: { id: userId } });
        await db.sequelize.close();
    });

    it("creates a sign once and lists it", async () => {
        expect(await signs.customSignExists(word)).toBe(false);

        expect(await signs.createCustomSign(userId, word)).toEqual({ created: true });
        expect(await signs.createCustomSign(userId, word)).toEqual({ created: false });

        expect(await signs.customSignExists(word)).toBe(true);
        expect(await signs.listCustomSigns()).toContain(word);
    });

    it("keeps the recordings of the sign in the progress and the export", async () => {
        const frame = {
            l: null,
            r: Array.from({ length: 21 }, () => [0.5, 0.5] as [number, number]),
            p: Array.from({ length: 17 }, () => [0.5, 0.5] as [number, number]),
        };
        await recordings.createRecording(userId, {
            gloss: word,
            language: "hy-AM",
            durationMs: 2000,
            frames: Array.from({ length: 10 }, () => frame),
        });

        expect((await recordings.getRecordingProgress(userId))[word]).toEqual({
            mine: 1,
            total: 1,
        });
        const exported = await recordings.listRecordingsForExport(0, 10000);
        expect(exported.recordings.some((r) => r.gloss === word)).toBe(true);
    });

    it("keeps the sign when its creator is deleted", async () => {
        const other = await db.User.create({
            email: `sign-other-${Date.now()}@example.com`,
            passwordHash: "hash",
        });
        const otherId = (other.get() as { id: string }).id;
        const gloss = `${word}Բ`;
        await signs.createCustomSign(otherId, gloss);

        await db.User.destroy({ where: { id: otherId } });

        expect(await signs.customSignExists(gloss)).toBe(true);
        await db.CustomSign.destroy({ where: { gloss } });
    });
});
