import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAnimationCache, fetchAnimation } from "./dictionaryClient";

const file = {
    v: 1,
    id: "privet",
    gloss: "ԲԱՐԵՎ",
    fps: 25,
    frames: [[null, null, Array.from({ length: 24 }, () => 0)]],
};

function mockFetch(status: number, body: unknown) {
    const mock = vi.fn().mockResolvedValue({
        ok: status >= 200 && status < 300,
        status,
        json: async () => body,
    });
    vi.stubGlobal("fetch", mock);
    return mock;
}

describe("fetchAnimation", () => {
    beforeEach(() => clearAnimationCache());
    afterEach(() => vi.unstubAllGlobals());

    it("downloads and caches an animation from the configured base URL", async () => {
        const mock = mockFetch(200, file);
        const first = await fetchAnimation("privet", "https://cdn.example.com/d");
        const second = await fetchAnimation("privet", "https://cdn.example.com/d");
        expect(first.status).toBe("ready");
        expect(second).toBe(first);
        expect(mock).toHaveBeenCalledTimes(1);
        expect(mock.mock.calls[0][0]).toBe("https://cdn.example.com/d/privet.json");
    });

    it("loads from /dictionary by default", async () => {
        const mock = mockFetch(200, file);
        await fetchAnimation("privet", undefined);
        expect(mock.mock.calls[0][0]).toBe("/dictionary/privet.json");
    });

    it("reports a missing animation and remembers it", async () => {
        const mock = mockFetch(404, null);
        expect((await fetchAnimation("x", undefined)).status).toBe("missing");
        await fetchAnimation("x", undefined);
        expect(mock).toHaveBeenCalledTimes(1);
    });

    it("does not cache errors, so they can be retried", async () => {
        const mock = mockFetch(500, null);
        expect((await fetchAnimation("x", undefined)).status).toBe("error");
        await fetchAnimation("x", undefined);
        expect(mock).toHaveBeenCalledTimes(2);
    });

    it("treats an invalid file or a network failure as an error", async () => {
        mockFetch(200, { v: 1 });
        expect((await fetchAnimation("a", undefined)).status).toBe("error");
        vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
        expect((await fetchAnimation("b", undefined)).status).toBe("error");
    });
});
