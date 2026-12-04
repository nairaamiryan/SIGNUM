import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiRoute, Language } from "./constants";
import { clearTtsCache, synthesizeSpeech } from "./ttsClient";

describe("ttsClient", () => {
    beforeEach(() => {
        clearTtsCache();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("synthesizes speech defaulting to hy-WM and caches by (text, lang)", async () => {
        const wavWm = new Blob(["wav-wm"], { type: "audio/wav" });
        const wavAm = new Blob(["wav-am"], { type: "audio/wav" });
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce({ ok: true, blob: async () => wavWm })
            .mockResolvedValueOnce({ ok: true, blob: async () => wavAm });
        vi.stubGlobal("fetch", fetchMock);

        const first = await synthesizeSpeech("Բարեւ ձեզ։");
        expect(first).toBe(wavWm);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock).toHaveBeenLastCalledWith(ApiRoute.TTS, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: "Բարեւ ձեզ։", lang: Language.HY_WM }),
            signal: undefined,
        });

        // Replay of the same (text, lang) hits client cache without calling /api/tts
        const replay = await synthesizeSpeech("  Բարեւ ձեզ։  ", Language.HY_WM);
        expect(replay).toBe(wavWm);
        expect(fetchMock).toHaveBeenCalledTimes(1);

        // Different language variant triggers synthesis for that variant
        const eastern = await synthesizeSpeech("Բարեւ ձեզ։", Language.HY_AM);
        expect(eastern).toBe(wavAm);
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("throws on empty text or failed response", async () => {
        await expect(synthesizeSpeech("   ")).rejects.toThrow();

        vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce({ ok: false, status: 503 }));
        await expect(synthesizeSpeech("Բարեւ", Language.HY_WM)).rejects.toThrow("503");
    });
});
