import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Runs against a real PostgreSQL database with all migrations applied. It is skipped
// unless TEST_DATABASE_URL is set, for example:
//   TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/signum_test npm test
const databaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)("recognition feedback in PostgreSQL", () => {
    type Db = typeof import("./db");
    type Repo = typeof import("./repositories/feedback");
    let db: Db;
    let repo: Repo;
    let constants: typeof import("./constants");

    const createdUsers: string[] = [];
    const point: [number, number] = [0.5, 0.25];
    const frame = (t: number, hands = true) => ({
        t,
        l: null,
        r: hands ? Array.from({ length: 21 }, () => point) : null,
        p: Array.from({ length: 17 }, () => point),
    });
    const sequence = (hands = true) => ({
        frames: Array.from({ length: 12 }, (_, i) => frame(i * 100, hands)),
        glossSpans: [{ startMs: 0, endMs: 1100 }],
    });
    const base = (text = "ջուր") => ({
        language: "hy-AM" as const,
        predictedText: text,
        predictedGlosses: ["ՋՈՒՐ"],
        correctedText: "հաց",
    });

    async function newUser(optIn = false) {
        const email = `fb-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
        const user = await db.User.create({ email, passwordHash: "hash", feedbackOptIn: optIn });
        const { id } = user.get() as { id: string };
        createdUsers.push(id);
        const session = await db.RecognitionSession.create({ userId: id });
        const caption = await db.Caption.create({
            sessionId: (session.get() as { id: string }).id,
            text: "ջուր",
            glosses: ["ՋՈՒՐ"],
            language: "hy-AM",
        });
        return {
            id,
            sessionId: (session.get() as { id: string }).id,
            captionId: (caption.get() as { id: string }).id,
        };
    }

    const stored = async (id: string) =>
        (await db.RecognitionFeedback.findByPk(id))!.get() as Record<string, unknown>;

    beforeAll(async () => {
        process.env.DATABASE_URL = databaseUrl;
        db = await import("./db");
        repo = await import("./repositories/feedback");
        constants = await import("./constants");
    });

    afterAll(async () => {
        await db.User.destroy({ where: { id: createdUsers } });
        await db.sequelize.close();
    });

    it("stores the correction with language, predicted and corrected data", async () => {
        const user = await newUser();
        const result = await repo.createFeedback(user.id, {
            ...base(),
            sessionId: user.sessionId,
            correctedGlosses: ["ՀԱՑ"],
        });

        expect(result).toMatchObject({ status: "created", landmarksStored: false });
        const row = await stored((result as { id: string }).id);
        expect(row).toMatchObject({
            userId: user.id,
            sessionId: user.sessionId,
            language: "hy-AM",
            predictedText: "ջուր",
            predictedGlosses: ["ՋՈՒՐ"],
            correctedText: "հաց",
            correctedGlosses: ["ՀԱՑ"],
            landmarkSequence: null,
            landmarksConsentAt: null,
        });
    });

    it("drops the landmarks without consent, even when they are sent", async () => {
        const user = await newUser(false);
        const result = await repo.createFeedback(user.id, {
            ...base(),
            sessionId: user.sessionId,
            landmarkSequence: sequence(),
        });

        expect(result).toMatchObject({ status: "created", landmarksStored: false });
        expect(await stored((result as { id: string }).id)).toMatchObject({
            landmarkSequence: null,
            glossSpans: null,
            landmarksConsentAt: null,
        });
    });

    it("stores the landmarks when the user agrees for this correction", async () => {
        const user = await newUser(false);
        const now = new Date("2026-12-06T10:00:00.000Z");
        const result = await repo.createFeedback(
            user.id,
            { ...base(), sessionId: user.sessionId, consent: true, landmarkSequence: sequence() },
            now,
        );

        expect(result).toMatchObject({ landmarksStored: true });
        const row = await stored((result as { id: string }).id);
        expect(row.landmarkSequence).toHaveLength(12);
        expect(row.glossSpans).toEqual([{ startMs: 0, endMs: 1100 }]);
        expect((row.landmarksConsentAt as Date).toISOString()).toBe(now.toISOString());
    });

    it("uses the account opt-in when no choice is sent, and lets a refusal win", async () => {
        const user = await newUser(true);
        const byAccount = await repo.createFeedback(user.id, {
            ...base("a"),
            sessionId: user.sessionId,
            landmarkSequence: sequence(),
        });
        const refused = await repo.createFeedback(user.id, {
            ...base("b"),
            sessionId: user.sessionId,
            consent: false,
            landmarkSequence: sequence(),
        });

        expect(byAccount).toMatchObject({ landmarksStored: true });
        expect(refused).toMatchObject({ landmarksStored: false });
    });

    it("does not store landmarks without visible hands", async () => {
        const user = await newUser(true);
        const result = await repo.createFeedback(user.id, {
            ...base(),
            sessionId: user.sessionId,
            consent: true,
            landmarkSequence: sequence(false),
        });
        expect(result).toMatchObject({ status: "created", landmarksStored: false });
    });

    it("corrects a saved caption and finds its session", async () => {
        const user = await newUser();
        const result = await repo.createFeedback(user.id, { ...base(), captionId: user.captionId });

        expect(result).toMatchObject({ status: "created" });
        expect(await stored((result as { id: string }).id)).toMatchObject({
            captionId: user.captionId,
            sessionId: user.sessionId,
        });
    });

    it("refuses the session or caption of another user", async () => {
        const owner = await newUser();
        const other = await newUser();

        expect(
            await repo.createFeedback(other.id, { ...base(), sessionId: owner.sessionId }),
        ).toEqual({ status: "notFound" });
        expect(
            await repo.createFeedback(other.id, { ...base(), captionId: owner.captionId }),
        ).toEqual({ status: "notFound" });
    });

    it("limits the corrections of one caption", async () => {
        const user = await newUser();
        for (let i = 0; i < constants.FEEDBACK_MAX_PER_CAPTION; i++) {
            const done = await repo.createFeedback(user.id, {
                ...base(),
                captionId: user.captionId,
            });
            expect(done.status).toBe("created");
        }
        expect(
            await repo.createFeedback(user.id, { ...base(), captionId: user.captionId }),
        ).toEqual({
            status: "limit",
        });
    });

    it("exports corrections page by page, by language, without the user", async () => {
        const user = await newUser();
        await repo.createFeedback(user.id, {
            ...base(),
            language: "hy-WM",
            sessionId: user.sessionId,
            consent: true,
            landmarkSequence: sequence(),
        });

        const wm = await repo.listFeedbackForExport(0, 1000, "hy-WM");
        const all = await repo.listFeedbackForExport(0, 1000);

        expect(wm.feedback.length).toBeGreaterThan(0);
        expect(wm.feedback.every((f) => f.language === "hy-WM")).toBe(true);
        expect(all.total).toBeGreaterThanOrEqual(wm.total);
        const item = wm.feedback.find((f) => f.landmarkSequence !== null)!;
        expect(Object.keys(item).sort()).toEqual([
            "correctedGlosses",
            "correctedText",
            "createdAt",
            "glossSpans",
            "id",
            "landmarkSequence",
            "language",
            "predictedGlosses",
            "predictedText",
        ]);
    });

    it("deletes corrections together with the user", async () => {
        const user = await newUser();
        await repo.createFeedback(user.id, { ...base(), sessionId: user.sessionId });
        await db.User.destroy({ where: { id: user.id } });
        expect(await db.RecognitionFeedback.count({ where: { userId: user.id } })).toBe(0);
    });
});
