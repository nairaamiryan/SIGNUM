import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    listCustomSigns: vi.fn(),
    createCustomSign: vi.fn(),
}));

vi.mock("@/lib/repositories/customSigns", () => mocks);
vi.mock("@/lib/db", () => ({}));
vi.mock("@/lib/auth", () => ({
    verifyToken: (value: string) => (value === "good-token" ? { sub: "user-1" } : null),
}));

import { GET, POST } from "@/app/api/signs/route";
import { DICTIONARY_ENTRIES } from "@/lib/dictionary";

function request(method: "GET" | "POST", body?: unknown, auth: string | null = "good-token") {
    return new Request("http://localhost/api/signs", {
        method,
        headers: {
            "Content-Type": "application/json",
            ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
}

beforeEach(() => {
    vi.clearAllMocks();
    mocks.listCustomSigns.mockResolvedValue(["ՆՈՐ"]);
    mocks.createCustomSign.mockResolvedValue({ created: true });
});

describe("GET /api/signs", () => {
    it("lists the created signs for a signed-in user", async () => {
        const response = await GET(request("GET"));
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ signs: ["ՆՈՐ"] });
    });

    it("requires a signed-in user", async () => {
        expect((await GET(request("GET", undefined, null))).status).toBe(401);
    });
});

describe("POST /api/signs", () => {
    it("creates a sign with the normalized text", async () => {
        const response = await POST(request("POST", { name: "  նոր  բառ " }));

        expect(response.status).toBe(201);
        expect(await response.json()).toEqual({ gloss: "ՆՈՐ ԲԱՌ", created: true, custom: true });
        expect(mocks.createCustomSign).toHaveBeenCalledWith("user-1", "ՆՈՐ ԲԱՌ");
    });

    it("answers 200 when somebody already created the sign", async () => {
        mocks.createCustomSign.mockResolvedValue({ created: false });
        const response = await POST(request("POST", { name: "նոր" }));
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ gloss: "ՆՈՐ", created: false, custom: true });
    });

    it("returns the dictionary sign instead of creating a copy", async () => {
        const entry = DICTIONARY_ENTRIES.find((e) => e.am !== e.wm) ?? DICTIONARY_ENTRIES[0];

        const response = await POST(request("POST", { name: entry.wm.toLowerCase() }));

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ gloss: entry.am, created: false, custom: false });
        expect(mocks.createCustomSign).not.toHaveBeenCalled();
    });

    it("refuses invalid names and bodies", async () => {
        for (const body of [{ name: "" }, { name: "բառ!" }, { name: 5 }, {}, "x"]) {
            expect((await POST(request("POST", body))).status).toBe(400);
        }
        expect(mocks.createCustomSign).not.toHaveBeenCalled();
    });

    it("requires a signed-in user", async () => {
        expect((await POST(request("POST", { name: "նոր" }, null))).status).toBe(401);
    });
});
