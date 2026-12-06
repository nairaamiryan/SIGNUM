import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    createFeedback: vi.fn(),
    listFeedbackForExport: vi.fn(),
}));

vi.mock("@/lib/repositories/feedback", () => mocks);
vi.mock("@/lib/db", () => ({}));
// The secret of the tokens is read when the module loads, so the check is replaced.
vi.mock("@/lib/auth", () => ({
    verifyToken: (value: string) => (value === "good-token" ? { sub: "user-1" } : null),
}));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));

import { GET as exportFeedback } from "@/app/api/internal/feedback/route";
import { POST as postFeedback } from "@/app/api/feedback/route";
import { DICTIONARY_ENTRIES } from "@/lib/dictionary";

const GLOSS = DICTIONARY_ENTRIES[0].am;
const OTHER = DICTIONARY_ENTRIES[1].am;
const UUID = "3f8a1c52-6d1e-4b7a-9a3e-0c5d2b7e4f10";
const point = (): [number, number] => [0.5, 0.5];
const frame = (t: number) => ({
    t,
    l: null,
    r: Array.from({ length: 21 }, point),
    p: Array.from({ length: 17 }, point),
});
const sequence = (spans = 1) => ({
    frames: Array.from({ length: 12 }, (_, i) => frame(i * 100)),
    glossSpans: Array.from({ length: spans }, () => ({ startMs: 0, endMs: 1000 })),
});
const feedback = (overrides: Record<string, unknown> = {}) => ({
    sessionId: UUID,
    language: "hy-AM",
    predictedText: "Ես ջուր եմ ուզում։",
    predictedGlosses: [GLOSS],
    correctedText: "Ես հաց եմ ուզում։",
    ...overrides,
});

function post(body: unknown, auth: string | null = "good-token"): Request {
    return new Request("http://localhost/api/feedback", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
        },
        body: typeof body === "string" ? body : JSON.stringify(body),
    });
}

beforeEach(() => {
    vi.clearAllMocks();
    process.env.SERVICE_API_KEY = "service-key";
    mocks.createFeedback.mockResolvedValue({
        status: "created",
        id: "f-1",
        landmarksStored: false,
    });
});

describe("POST /api/feedback", () => {
    it("saves a text correction", async () => {
        const response = await postFeedback(post(feedback()));

        expect(response.status).toBe(201);
        expect(await response.json()).toEqual({ id: "f-1", landmarksStored: false });
        const [userId, data] = mocks.createFeedback.mock.calls[0];
        expect(userId).toBe("user-1");
        expect(data).toMatchObject({ language: "hy-AM", correctedText: "Ես հաց եմ ուզում։" });
        expect(data.landmarkSequence).toBeUndefined();
    });

    it("saves a correction of the signs with the landmarks and the choice of the user", async () => {
        mocks.createFeedback.mockResolvedValue({
            status: "created",
            id: "f-2",
            landmarksStored: true,
        });
        const body = feedback({
            correctedText: undefined,
            correctedGlosses: [OTHER],
            consent: true,
            landmarkSequence: sequence(),
        });

        const response = await postFeedback(post(body));

        expect(response.status).toBe(201);
        expect(await response.json()).toEqual({ id: "f-2", landmarksStored: true });
        const data = mocks.createFeedback.mock.calls[0][1];
        expect(data).toMatchObject({ correctedGlosses: [OTHER], consent: true });
        expect(data.landmarkSequence.frames).toHaveLength(12);
    });

    it("requires a signed-in user", async () => {
        expect((await postFeedback(post(feedback(), null))).status).toBe(401);
        expect((await postFeedback(post(feedback(), "bad"))).status).toBe(401);
        expect(mocks.createFeedback).not.toHaveBeenCalled();
    });

    it("refuses a request that corrects nothing", async () => {
        const response = await postFeedback(post(feedback({ correctedText: undefined })));
        expect(response.status).toBe(400);
        expect(mocks.createFeedback).not.toHaveBeenCalled();
    });

    it("accepts a corrected sign that is not in the dictionary", async () => {
        const typed = feedback({ correctedText: undefined, correctedGlosses: ["  ՄԱՅՐԻԿ "] });

        const response = await postFeedback(post(typed));

        expect(response.status).toBe(201);
        expect(mocks.createFeedback.mock.calls[0][1].correctedGlosses).toEqual(["ՄԱՅՐԻԿ"]);
    });

    it("refuses corrected signs that are empty, too long or do not match the predicted ones", async () => {
        const empty = feedback({ correctedText: undefined, correctedGlosses: ["  "] });
        const long = feedback({ correctedText: undefined, correctedGlosses: ["Ա".repeat(101)] });
        const mismatch = feedback({ correctedText: undefined, correctedGlosses: [GLOSS, OTHER] });
        expect((await postFeedback(post(empty))).status).toBe(400);
        expect((await postFeedback(post(long))).status).toBe(400);
        expect((await postFeedback(post(mismatch))).status).toBe(400);
    });

    it("refuses an unknown language, bad ids, bad spans and bad JSON", async () => {
        expect((await postFeedback(post(feedback({ language: "en" })))).status).toBe(400);
        expect((await postFeedback(post(feedback({ sessionId: "nope" })))).status).toBe(400);
        const spans = feedback({ landmarkSequence: sequence(3) });
        expect((await postFeedback(post(spans))).status).toBe(400);
        expect((await postFeedback(post("{not json"))).status).toBe(400);
    });

    it("answers 404 for a session or caption of someone else and 409 over the limit", async () => {
        mocks.createFeedback.mockResolvedValueOnce({ status: "notFound" });
        expect((await postFeedback(post(feedback()))).status).toBe(404);
        mocks.createFeedback.mockResolvedValueOnce({ status: "limit" });
        expect((await postFeedback(post(feedback()))).status).toBe(409);
    });
});

describe("GET /api/internal/feedback", () => {
    const request = (query = "", key: string | null = "service-key") =>
        new Request(`http://localhost/api/internal/feedback${query}`, {
            headers: key ? { "x-service-key": key } : {},
        });

    it("serves pages of corrections, optionally for one language", async () => {
        mocks.listFeedbackForExport.mockResolvedValue({ total: 1, feedback: [{ id: "f" }] });

        const response = await exportFeedback(request("?offset=5&limit=10&language=hy-WM"));

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ total: 1, feedback: [{ id: "f" }] });
        expect(mocks.listFeedbackForExport).toHaveBeenCalledWith(5, 10, "hy-WM");
    });

    it("uses defaults, validates the query and checks the key", async () => {
        mocks.listFeedbackForExport.mockResolvedValue({ total: 0, feedback: [] });
        await exportFeedback(request());
        expect(mocks.listFeedbackForExport).toHaveBeenCalledWith(0, 50, undefined);

        expect((await exportFeedback(request("?language=en"))).status).toBe(400);
        expect((await exportFeedback(request("?limit=100000"))).status).toBe(400);
        expect((await exportFeedback(request("", "wrong"))).status).toBe(401);
        expect((await exportFeedback(request("", null))).status).toBe(401);
    });
});
