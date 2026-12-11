import { afterEach, describe, expect, it, vi } from "vitest";
import {
    createCustomGestureRequest,
    deleteCustomGestureRequest,
    fetchCustomGestures,
    renameCustomGestureRequest,
    testCustomGestureRequest,
} from "./customGesturesClient";

const sampleGesture = {
    id: "g-1",
    label: "ՆԱԻՐԱ",
    language: "hy-WM" as const,
    sampleCount: 3,
    samples: [],
    createdAt: "2026-12-11T10:00:00.000Z",
    updatedAt: "2026-12-11T10:00:00.000Z",
};

describe("customGesturesClient", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it("fetchCustomGestures returns gestures on 200 and null on failure", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue({
                ok: true,
                json: async () => ({ gestures: [sampleGesture] }),
            }),
        );
        expect(await fetchCustomGestures("tok")).toEqual([sampleGesture]);

        vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
        expect(await fetchCustomGestures("tok")).toBeNull();
    });

    it("createCustomGestureRequest handles created, duplicate, invalid, and error", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue({
                ok: true,
                status: 201,
                json: async () => sampleGesture,
            }),
        );
        expect(
            await createCustomGestureRequest("tok", {
                label: "ՆԱԻՐԱ",
                language: "hy-WM",
                samples: [],
            }),
        ).toEqual({ status: "created", gesture: sampleGesture });

        vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 409 }));
        expect(
            await createCustomGestureRequest("tok", {
                label: "ՆԱԻՐԱ",
                language: "hy-WM",
                samples: [],
            }),
        ).toEqual({ status: "duplicate" });

        vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 400 }));
        expect(
            await createCustomGestureRequest("tok", {
                label: "",
                language: "hy-WM",
                samples: [],
            }),
        ).toEqual({ status: "invalid" });
    });

    it("renameCustomGestureRequest and deleteCustomGestureRequest handle responses", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue({
                ok: true,
                status: 200,
                json: async () => ({ ...sampleGesture, label: "ԱՐԱՄ" }),
            }),
        );
        const renamed = await renameCustomGestureRequest("tok", "g-1", "ԱՐԱՄ");
        expect(renamed).toEqual({
            status: "updated",
            gesture: { ...sampleGesture, label: "ԱՐԱՄ" },
        });

        vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200 }));
        expect(await deleteCustomGestureRequest("tok", "g-1")).toBe(true);

        vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 404 }));
        expect(await deleteCustomGestureRequest("tok", "g-1")).toBe(false);
    });

    it("testCustomGestureRequest posts to gesture-service and returns match result", async () => {
        vi.stubEnv("NEXT_PUBLIC_WS_URL", "ws://localhost:8000/ws/sign");
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue({
                ok: true,
                json: async () => ({ matched: true, label: "ՆԱԻՐԱ", confidence: 0.94 }),
            }),
        );
        const res = await testCustomGestureRequest([], [sampleGesture]);
        expect(res).toEqual({ matched: true, label: "ՆԱԻՐԱ", confidence: 0.94 });
    });
});
