import { COLLECT_CUSTOM_SIGN_MAX_LENGTH } from "./constants";
import { DICTIONARY_ENTRIES, foldForSearch, type DictionaryEntry } from "./dictionary";

// Signs that users add on the collect page (KAN-52), shared by the page and the server.

// Letters and digits in words separated by one space or hyphen.
const NAME_PATTERN = /^[\p{L}\p{N}]+(?:[ -][\p{L}\p{N}]+)*$/u;

/**
 * The text a new sign is stored with: trimmed, single spaces, upper case and the reformed
 * "ԵՎ", so the same word typed twice is the same sign. Null when it is not a valid name.
 */
export function normalizeSignName(input: string): string | null {
    const text = input.trim().replace(/\s+/g, " ").toLocaleUpperCase("hy").replace(/ԵՒ/g, "ԵՎ");
    if (!text || text.length > COLLECT_CUSTOM_SIGN_MAX_LENGTH || !NAME_PATTERN.test(text)) {
        return null;
    }
    return text;
}

/** The canonical text of the dictionary sign that is written like this name, if any. */
export function findDictionaryGloss(name: string): string | null {
    const key = foldForSearch(name);
    const entry = DICTIONARY_ENTRIES.find(
        (candidate) => foldForSearch(candidate.am) === key || foldForSearch(candidate.wm) === key,
    );
    return entry?.am ?? null;
}

/** A created sign shaped like a dictionary entry: the same text in both variants. */
export function customSignEntry(gloss: string): DictionaryEntry {
    return { id: `custom-${gloss}`, am: gloss, wm: gloss, category: "everyday" };
}
