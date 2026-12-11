import { ApiRoute, type Language } from "./constants";
import { gestureServiceHttpUrl } from "./subtitles";
import type { CustomGestureItem, CustomGestureSampleFrame } from "./types";

export async function fetchCustomGestures(token: string): Promise<CustomGestureItem[] | null> {
    try {
        const res = await fetch(ApiRoute.CUSTOM_GESTURES, {
            headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return null;
        const data = (await res.json()) as { gestures?: CustomGestureItem[] };
        return Array.isArray(data.gestures) ? data.gestures : [];
    } catch {
        return null;
    }
}

export async function createCustomGestureRequest(
    token: string,
    payload: {
        label: string;
        language: Language;
        samples: CustomGestureSampleFrame[][];
    },
): Promise<
    | { status: "created"; gesture: CustomGestureItem }
    | { status: "duplicate" | "invalid" | "error" }
> {
    try {
        const res = await fetch(ApiRoute.CUSTOM_GESTURES, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(payload),
        });
        if (res.status === 409) return { status: "duplicate" };
        if (res.status === 400) return { status: "invalid" };
        if (!res.ok) return { status: "error" };
        return { status: "created", gesture: (await res.json()) as CustomGestureItem };
    } catch {
        return { status: "error" };
    }
}

export async function renameCustomGestureRequest(
    token: string,
    id: string,
    label: string,
): Promise<
    | { status: "updated"; gesture: CustomGestureItem }
    | { status: "duplicate" | "invalid" | "error" }
> {
    try {
        const res = await fetch(`${ApiRoute.CUSTOM_GESTURES}/${encodeURIComponent(id)}`, {
            method: "PATCH",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ label }),
        });
        if (res.status === 409) return { status: "duplicate" };
        if (res.status === 400) return { status: "invalid" };
        if (!res.ok) return { status: "error" };
        return { status: "updated", gesture: (await res.json()) as CustomGestureItem };
    } catch {
        return { status: "error" };
    }
}

export async function deleteCustomGestureRequest(token: string, id: string): Promise<boolean> {
    try {
        const res = await fetch(`${ApiRoute.CUSTOM_GESTURES}/${encodeURIComponent(id)}`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${token}` },
        });
        return res.ok;
    } catch {
        return false;
    }
}

export async function testCustomGestureRequest(
    frames: CustomGestureSampleFrame[],
    gestures: CustomGestureItem[],
): Promise<{ matched: boolean; label: string | null; confidence: number } | null> {
    const endpoint = gestureServiceHttpUrl(process.env.NEXT_PUBLIC_WS_URL, "/custom-gestures/test");
    if (!endpoint) return null;
    try {
        const res = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                frames,
                gestures: gestures.map((g) => ({
                    id: g.id,
                    label: g.label,
                    language: g.language,
                    samples: g.samples,
                })),
            }),
        });
        if (!res.ok) return null;
        return (await res.json()) as { matched: boolean; label: string | null; confidence: number };
    } catch {
        return null;
    }
}
