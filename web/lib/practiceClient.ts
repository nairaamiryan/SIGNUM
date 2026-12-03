import { ApiRoute } from "./constants";
import type { PracticeStats } from "./types";

export async function fetchPracticeStats(token: string): Promise<PracticeStats | null> {
    try {
        const res = await fetch(ApiRoute.PRACTICE, {
            headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return null;
        return (await res.json()) as PracticeStats;
    } catch {
        return null;
    }
}

export async function recordPracticeAttemptRequest(
    token: string,
    passed: boolean,
): Promise<PracticeStats | null> {
    try {
        const res = await fetch(ApiRoute.PRACTICE, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ passed }),
        });
        if (!res.ok) return null;
        return (await res.json()) as PracticeStats;
    } catch {
        return null;
    }
}
