import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiRoute } from "./constants";
import { fetchPracticeStats, recordPracticeAttemptRequest } from "./practiceClient";

describe("practiceClient", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("fetches and updates practice stats with Bearer authorization", async () => {
        const stats = {
            totalPracticed: 5,
            totalCorrect: 4,
            currentStreak: 2,
            bestStreak: 3,
            lastPracticedAt: "2026-12-03T16:00:00.000Z",
        };
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce({ ok: true, json: async () => stats })
            .mockResolvedValueOnce({
                ok: true,
                json: async () => ({
                    ...stats,
                    totalPracticed: 6,
                    totalCorrect: 5,
                    currentStreak: 3,
                }),
            });
        vi.stubGlobal("fetch", fetchMock);

        expect(await fetchPracticeStats("tok")).toEqual(stats);
        expect(fetchMock).toHaveBeenNthCalledWith(1, ApiRoute.PRACTICE, {
            headers: { Authorization: "Bearer tok" },
        });

        const updated = await recordPracticeAttemptRequest("tok", true);
        expect(updated?.totalCorrect).toBe(5);
        expect(fetchMock).toHaveBeenNthCalledWith(2, ApiRoute.PRACTICE, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: "Bearer tok",
            },
            body: JSON.stringify({ passed: true }),
        });
    });

    it("returns null on failed requests without throwing", async () => {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce({ ok: false, status: 500 }));
        expect(await fetchPracticeStats("tok")).toBeNull();
    });
});
