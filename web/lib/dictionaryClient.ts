import { animationUrl } from "./dictionary";
import { parseAnimation, type SkeletonAnimation } from "./skeleton";

export type AnimationResult =
    { status: "ready"; animation: SkeletonAnimation } | { status: "missing" } | { status: "error" };

const cache = new Map<string, AnimationResult>();

/**
 * Downloads the skeleton animation of a sign. A 404 means the sign has no animation (yet);
 * network errors are not cached so they can be retried.
 */
export async function fetchAnimation(
    id: string,
    baseUrl: string | undefined = process.env.NEXT_PUBLIC_DICTIONARY_BASE_URL,
    signal?: AbortSignal,
): Promise<AnimationResult> {
    const cached = cache.get(id);
    if (cached) return cached;
    try {
        const response = await fetch(animationUrl(id, baseUrl), { signal });
        if (response.status === 404) {
            const result: AnimationResult = { status: "missing" };
            cache.set(id, result);
            return result;
        }
        if (!response.ok) return { status: "error" };
        const animation = parseAnimation(await response.json());
        if (!animation) return { status: "error" };
        const result: AnimationResult = { status: "ready", animation };
        cache.set(id, result);
        return result;
    } catch {
        return { status: "error" };
    }
}

export function clearAnimationCache(): void {
    cache.clear();
}
