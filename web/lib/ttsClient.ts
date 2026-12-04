import {
    ApiRoute,
    DEFAULT_RECOGNITION_LANGUAGE,
    TTS_CACHE_MAX_ENTRIES,
    type Language,
} from "./constants";

const audioCache = new Map<string, Blob>();

function cacheKey(text: string, lang: Language): string {
    return `${lang}:${text.trim()}`;
}

/**
 * Synthesizes Armenian speech via `/api/tts`, caching audio blobs on the client
 * by `(text, lang)` so replaying the same sentence never triggers a duplicate request.
 */
export async function synthesizeSpeech(
    text: string,
    lang: Language = DEFAULT_RECOGNITION_LANGUAGE,
    signal?: AbortSignal,
): Promise<Blob> {
    const trimmed = text.trim();
    if (!trimmed) throw new Error("Cannot synthesize empty text");

    const key = cacheKey(trimmed, lang);
    const cached = audioCache.get(key);
    if (cached) {
        // Refresh insertion order for simple LRU eviction.
        audioCache.delete(key);
        audioCache.set(key, cached);
        return cached;
    }

    const res = await fetch(ApiRoute.TTS, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: trimmed, lang }),
        signal,
    });
    if (!res.ok) {
        throw new Error(`TTS request failed (${res.status})`);
    }

    const blob = await res.blob();
    if (audioCache.size >= TTS_CACHE_MAX_ENTRIES) {
        const oldestKey = audioCache.keys().next().value;
        if (oldestKey !== undefined) audioCache.delete(oldestKey);
    }
    audioCache.set(key, blob);
    return blob;
}

export function clearTtsCache(): void {
    audioCache.clear();
}
