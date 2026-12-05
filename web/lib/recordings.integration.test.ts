import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Runs against a real PostgreSQL database with all migrations applied. It is skipped
// unless TEST_DATABASE_URL is set, for example:
//   TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/signum_test npm test
const databaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)("landmark recordings in PostgreSQL", () => {
    type Db = typeof import("./db");
    type Repo = typeof import("./repositories/recordings");
    let db: Db;
    let repo: Repo;
    let constants: typeof import("./constants");

    const createdUsers: string[] = [];
    const point: [number, number] = [0.5, 0.25];
    const frame = () => ({
        l: null,
        r: Array.from({ length: 21 }, () => point),
        p: Array.from({ length: 17 }, () => point),
    });
    const sample = (gloss: string) => ({
        gloss,
        language: "hy-AM" as const,
        durationMs: 2000,
        frames: Array.from({ length: 10 }, frame),
    });

    async function newUser(): Promise<string> {
        const email = `rec-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
        const row = await db.User.create({ email, passwordHash: "hash" });
        const { id } = row.get() as { id: string };
        createdUsers.push(id);
        return id;
    }

    beforeAll(async () => {
        process.env.DATABASE_URL = databaseUrl;
        db = await import("./db");
        repo = await import("./repositories/recordings");
        constants = await import("./constants");
    });

    afterAll(async () => {
        await db.User.destroy({ where: { id: createdUsers } });
        await db.sequelize.close();
    });

    it("saves a recording and counts it for the user and for everyone", async () => {
        const first = await newUser();
        const second = await newUser();
        const gloss = `ՓՈՐՁ-${Date.now()}`;

        await repo.createRecording(first, sample(gloss));
        await repo.createRecording(first, sample(gloss));
        await repo.createRecording(second, sample(gloss));

        expect((await repo.getRecordingProgress(first))[gloss]).toEqual({ mine: 2, total: 3 });
        expect((await repo.getRecordingProgress(second))[gloss]).toEqual({ mine: 1, total: 3 });
    });

    it("stores the frames and the consent time", async () => {
        const userId = await newUser();
        const now = new Date("2026-12-06T10:00:00.000Z");
        const saved = await repo.createRecording(userId, sample("ՊԱՀ"), now);

        const row = await db.LandmarkRecording.findByPk(saved!.id);
        const data = row!.get() as {
            frames: unknown[];
            frameCount: number;
            consentAt: Date;
            userId: string;
        };
        expect(data.frameCount).toBe(10);
        expect(data.frames).toHaveLength(10);
        expect(data.frames[0]).toEqual(frame());
        expect(data.consentAt.toISOString()).toBe(now.toISOString());
        expect(data.userId).toBe(userId);
    });

    it("refuses a user's recording over the limit", async () => {
        const userId = await newUser();
        const gloss = `ՍԱՀՄԱՆ-${Date.now()}`;
        for (let i = 0; i < constants.COLLECT_MAX_RECORDINGS_PER_USER; i++) {
            await repo.createRecording(userId, sample(gloss));
        }

        expect(await repo.createRecording(userId, sample(gloss))).toBeNull();
        expect((await repo.getRecordingProgress(userId))[gloss].mine).toBe(
            constants.COLLECT_MAX_RECORDINGS_PER_USER,
        );
    });

    it("exports recordings page by page without the user", async () => {
        const userId = await newUser();
        await repo.createRecording(userId, sample("ԱՐՏԱՀԱՆ"));

        const page = await repo.listRecordingsForExport(0, 1);
        const all = await repo.listRecordingsForExport(0, 1000);

        expect(page.recordings).toHaveLength(1);
        expect(page.total).toBe(all.total);
        expect(Object.keys(page.recordings[0]).sort()).toEqual([
            "createdAt",
            "durationMs",
            "frames",
            "gloss",
            "id",
            "language",
        ]);
    });

    it("deletes recordings together with the user", async () => {
        const userId = await newUser();
        await repo.createRecording(userId, sample("ՋՆՋՈՒՄ"));
        await db.User.destroy({ where: { id: userId } });

        expect(await db.LandmarkRecording.count({ where: { userId } })).toBe(0);
    });
});
