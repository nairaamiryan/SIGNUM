import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    createRecording: vi.fn(),
    getRecordingProgress: vi.fn(),
    listRecordingsForExport: vi.fn(),
    customSignExists: vi.fn(),
}));

vi.mock("@/lib/repositories/recordings", () => mocks);
vi.mock("@/lib/repositories/customSigns", () => ({ customSignExists: mocks.customSignExists }));
vi.mock("@/lib/db", () => ({}));
// The secret of the tokens is read when the module loads, so the check is replaced.
vi.mock("@/lib/auth", () => ({
    verifyToken: (value: string) => (value === "good-token" ? { sub: "user-1" } : null),
}));

import { GET as exportRecordings } from "@/app/api/internal/recordings/route";
import { GET as getProgress, POST as postRecording } from "@/app/api/recordings/route";
import { DICTIONARY_ENTRIES } from "@/lib/dictionary";

const GLOSS = DICTIONARY_ENTRIES[0].am;
const point = (): [number, number] => [0.5, 0.5];
const frame = (hands = true) => ({
    l: null,
    r: hands ? Array.from({ length: 21 }, point) : null,
    p: Array.from({ length: 17 }, point),
});
const recording = (overrides: Record<string, unknown> = {}) => ({
    gloss: GLOSS,
    language: "hy-AM",
    consent: true,
    durationMs: 2000,
    frames: Array.from({ length: 15 }, () => frame()),
    ...overrides,
});

const token = "good-token";

function post(body: unknown, auth: string | null = token): Request {
    return new Request("http://localhost/api/recordings", {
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
    mocks.createRecording.mockResolvedValue({ id: "rec-1" });
    mocks.customSignExists.mockResolvedValue(false);
    mocks.getRecordingProgress.mockResolvedValue({ [GLOSS]: { mine: 1, total: 3 } });
});

describe("POST /api/recordings", () => {
    it("saves a good recording and returns the progress of the sign", async () => {
        const response = await postRecording(post(recording()));

        expect(response.status).toBe(201);
        expect(await response.json()).toEqual({ id: "rec-1", progress: { mine: 1, total: 3 } });
        const [userId, saved] = mocks.createRecording.mock.calls[0];
        expect(userId).toBe("user-1");
        expect(saved).toMatchObject({ gloss: GLOSS, language: "hy-AM", durationMs: 2000 });
        expect(saved.frames).toHaveLength(15);
        expect(saved).not.toHaveProperty("consent");
    });

    it("requires a signed-in user", async () => {
        const response = await postRecording(post(recording(), null));
        expect(response.status).toBe(401);
        expect(mocks.createRecording).not.toHaveBeenCalled();
    });

    it("refuses a recording without the consent of the user", async () => {
        for (const consent of [false, undefined]) {
            const response = await postRecording(post(recording({ consent })));
            expect(response.status).toBe(400);
        }
        expect(mocks.createRecording).not.toHaveBeenCalled();
    });

    it("refuses an unknown sign", async () => {
        const response = await postRecording(post(recording({ gloss: "ՉԿԱ" })));
        expect(response.status).toBe(400);
        expect(mocks.customSignExists).toHaveBeenCalledWith("ՉԿԱ");
        expect(mocks.createRecording).not.toHaveBeenCalled();
    });

    it("saves a recording of a sign that a user created", async () => {
        mocks.customSignExists.mockResolvedValue(true);

        const response = await postRecording(post(recording({ gloss: "ՆՈՐ ԲԱՌ" })));

        expect(response.status).toBe(201);
        expect(mocks.createRecording.mock.calls[0][1]).toMatchObject({ gloss: "ՆՈՐ ԲԱՌ" });
    });

    it("does not look a dictionary sign up in the created signs", async () => {
        await postRecording(post(recording()));
        expect(mocks.customSignExists).not.toHaveBeenCalled();
    });

    it("refuses malformed frames and invalid JSON", async () => {
        const broken = recording({ frames: [{ l: [[0, 0]], r: null, p: null }] });
        expect((await postRecording(post(broken))).status).toBe(400);
        expect((await postRecording(post("{not json"))).status).toBe(400);
    });

    it("rejects a recording without hands with the reason", async () => {
        const empty = recording({ frames: Array.from({ length: 15 }, () => frame(false)) });

        const response = await postRecording(post(empty));

        expect(response.status).toBe(422);
        expect(await response.json()).toMatchObject({ reason: "handsMissing" });
        expect(mocks.createRecording).not.toHaveBeenCalled();
    });

    it("has no limit of recordings per user and sign", async () => {
        for (let i = 0; i < 35; i++) {
            expect((await postRecording(post(recording()))).status).toBe(201);
        }
        expect(mocks.createRecording).toHaveBeenCalledTimes(35);
    });
});

describe("GET /api/recordings", () => {
    it("returns the progress of the signs for a signed-in user", async () => {
        const response = await getProgress(
            new Request("http://localhost/api/recordings", {
                headers: { Authorization: `Bearer ${token}` },
            }),
        );
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ [GLOSS]: { mine: 1, total: 3 } });
        expect(mocks.getRecordingProgress).toHaveBeenCalledWith("user-1");
    });

    it("requires a signed-in user", async () => {
        const response = await getProgress(new Request("http://localhost/api/recordings"));
        expect(response.status).toBe(401);
    });
});

describe("GET /api/internal/recordings", () => {
    const exportRequest = (query = "", key: string | null = "service-key") =>
        new Request(`http://localhost/api/internal/recordings${query}`, {
            headers: key ? { "x-service-key": key } : {},
        });

    it("serves pages of recordings to the service", async () => {
        mocks.listRecordingsForExport.mockResolvedValue({ total: 1, recordings: [{ id: "r" }] });

        const response = await exportRecordings(exportRequest("?offset=10&limit=50"));

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ total: 1, recordings: [{ id: "r" }] });
        expect(mocks.listRecordingsForExport).toHaveBeenCalledWith(10, 50);
    });

    it("uses defaults, validates the page and checks the key", async () => {
        mocks.listRecordingsForExport.mockResolvedValue({ total: 0, recordings: [] });
        await exportRecordings(exportRequest());
        expect(mocks.listRecordingsForExport).toHaveBeenCalledWith(0, 100);

        expect((await exportRecordings(exportRequest("?limit=100000"))).status).toBe(400);
        expect((await exportRecordings(exportRequest("", "wrong"))).status).toBe(401);
        expect((await exportRecordings(exportRequest("", null))).status).toBe(401);
    });
});
