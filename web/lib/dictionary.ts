import { DICTIONARY_LOCAL_BASE_URL, DictionaryCategory, Language } from "./constants";
import catalogData from "./dictionary/catalog.json";

// The searchable catalog of signs (KAN-44). It is generated from `spoter/label_map.py` by
// `gesture-service/scripts/export_dictionary.py`; the animations are loaded one by one.

export interface DictionaryEntry {
    id: string;
    /** The gloss in Eastern Armenian (hy-AM). */
    am: string;
    /** The gloss in Western Armenian (hy-WM). */
    wm: string;
    category: Exclude<DictionaryCategory, "all">;
}

export const DICTIONARY_ENTRIES: readonly DictionaryEntry[] = catalogData as DictionaryEntry[];

/** The base URL of the animation files, without a trailing slash. */
export function dictionaryBaseUrl(configured: string | undefined): string {
    const value = (configured ?? "").trim().replace(/\/+$/, "");
    return value || DICTIONARY_LOCAL_BASE_URL;
}

export function animationUrl(id: string, configured: string | undefined): string {
    return `${dictionaryBaseUrl(configured)}/${encodeURIComponent(id)}.json`;
}

/** The text of the entry in the chosen Armenian variant. */
export function entryText(entry: DictionaryEntry, language: Language): string {
    return language === Language.HY_WM ? entry.wm : entry.am;
}

/** Makes searching independent of case and of the classical/reformed spelling of "ev" and "e". */
export function foldForSearch(value: string): string {
    return value
        .trim()
        .toLocaleUpperCase("hy")
        .replace(/ԵՒ/g, "ԵՎ")
        .replace(/Է/g, "Ե")
        .replace(/\s+/g, " ");
}

/**
 * The entries that match the query (in either Armenian variant) and the category.
 * Entries whose text starts with the query come first.
 */
export function filterEntries(
    entries: readonly DictionaryEntry[],
    query: string,
    category: DictionaryCategory,
): DictionaryEntry[] {
    const needle = foldForSearch(query);
    const inCategory =
        category === DictionaryCategory.ALL
            ? entries
            : entries.filter((e) => e.category === category);
    if (!needle) return [...inCategory];

    const scored: Array<{ entry: DictionaryEntry; rank: number }> = [];
    for (const entry of inCategory) {
        const texts = [foldForSearch(entry.am), foldForSearch(entry.wm)];
        if (texts.some((text) => text.startsWith(needle))) {
            scored.push({ entry, rank: 0 });
        } else if (texts.some((text) => text.includes(needle))) {
            scored.push({ entry, rank: 1 });
        }
    }
    return scored.sort((a, b) => a.rank - b.rank).map((s) => s.entry);
}

/** The canonical (Eastern Armenian) text of a recognized gloss written in either variant. */
export function canonicalGloss(gloss: string): string | null {
    const folded = foldForSearch(gloss);
    const entry = DICTIONARY_ENTRIES.find(
        (e) => foldForSearch(e.am) === folded || foldForSearch(e.wm) === folded,
    );
    return entry ? entry.am : null;
}

export const DICTIONARY_CATEGORIES: readonly DictionaryCategory[] =
    Object.values(DictionaryCategory);
