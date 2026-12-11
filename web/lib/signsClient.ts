import { ApiRoute } from "./constants";

// Browser calls for the signs created on the collect page (KAN-52).

export async function fetchCustomSigns(token: string): Promise<string[] | null> {
    try {
        const res = await fetch(ApiRoute.SIGNS, { headers: { Authorization: `Bearer ${token}` } });
        if (!res.ok) return null;
        const data = (await res.json()) as { signs?: unknown };
        return Array.isArray(data.signs)
            ? data.signs.filter((sign): sign is string => typeof sign === "string")
            : null;
    } catch {
        return null;
    }
}

export type CreateSignResult =
    | { status: "ok"; gloss: string; created: boolean; custom: boolean }
    | { status: "invalid" }
    | { status: "error" };

export async function createSignRequest(token: string, name: string): Promise<CreateSignResult> {
    try {
        const res = await fetch(ApiRoute.SIGNS, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify({ name }),
        });
        if (res.status === 400) return { status: "invalid" };
        if (!res.ok) return { status: "error" };
        const data = (await res.json()) as { gloss: string; created: boolean; custom: boolean };
        return { status: "ok", gloss: data.gloss, created: data.created, custom: data.custom };
    } catch {
        return { status: "error" };
    }
}
