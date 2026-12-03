import { describe, expect, it } from "vitest";
import { DictionaryCategory, Language } from "./constants";
import {
    animationUrl,
    dictionaryBaseUrl,
    DICTIONARY_ENTRIES,
    entryText,
    filterEntries,
    foldForSearch,
    type DictionaryEntry,
} from "./dictionary";

const entries: DictionaryEntry[] = [
    { id: "privet", am: "ԲԱՐԵՎ", wm: "ԲԱՐԵՒ", category: "greetings" },
    { id: "mama", am: "ՄԱՅՐ", wm: "ՄԱՅՐ", category: "family" },
    { id: "spasibo", am: "ՇՆՈՐՀԱԿԱԼՈՒԹՅՈՒՆ", wm: "ՇՆՈՐՀԱԿԱԼՈՒԹԻՒՆ", category: "greetings" },
];

describe("catalog", () => {
    it("has unique ids and both variants for every sign", () => {
        const ids = new Set(DICTIONARY_ENTRIES.map((e) => e.id));
        expect(ids.size).toBe(DICTIONARY_ENTRIES.length);
        expect(DICTIONARY_ENTRIES.length).toBeGreaterThan(50);
        for (const entry of DICTIONARY_ENTRIES) {
            expect(entry.am).toBeTruthy();
            expect(entry.wm).toBeTruthy();
            expect(entry.id).toMatch(/^[a-z0-9-]+$/);
        }
    });
});

describe("filterEntries", () => {
    it("returns everything for an empty query and the all category", () => {
        expect(filterEntries(entries, "  ", DictionaryCategory.ALL)).toHaveLength(3);
    });

    it("finds a sign by either Armenian variant, in any letter case", () => {
        expect(filterEntries(entries, "բարեւ", DictionaryCategory.ALL).map((e) => e.id)).toEqual([
            "privet",
        ]);
        expect(filterEntries(entries, "Բարև", DictionaryCategory.ALL).map((e) => e.id)).toEqual([
            "privet",
        ]);
        expect(filterEntries(entries, "շնորհակալութիւն", DictionaryCategory.ALL)).toHaveLength(1);
        expect(filterEntries(entries, "շնորհակալությո", DictionaryCategory.ALL)).toHaveLength(1);
    });

    it("filters by category and combines it with the search", () => {
        expect(filterEntries(entries, "", DictionaryCategory.FAMILY).map((e) => e.id)).toEqual([
            "mama",
        ]);
        expect(filterEntries(entries, "մայր", DictionaryCategory.GREETINGS)).toHaveLength(0);
    });

    it("puts the signs that start with the query first", () => {
        const found = filterEntries(entries, "ՅՐ", DictionaryCategory.ALL);
        expect(found.map((e) => e.id)).toEqual(["mama"]);
        const sorted = filterEntries(entries, "ՈՐ", DictionaryCategory.ALL).map((e) => e.id);
        expect(sorted[0]).toBe("spasibo");
    });
});

describe("helpers", () => {
    it("shows the text of the chosen variant", () => {
        expect(entryText(entries[0], Language.HY_WM)).toBe("ԲԱՐԵՒ");
        expect(entryText(entries[0], Language.HY_AM)).toBe("ԲԱՐԵՎ");
    });

    it("folds the classical spelling of ev", () => {
        expect(foldForSearch("բարեւ")).toBe(foldForSearch("ԲԱՐԵՎ"));
    });

    it("builds the animation URL from the configured base, locally by default", () => {
        expect(dictionaryBaseUrl(undefined)).toBe("/dictionary");
        expect(dictionaryBaseUrl("  ")).toBe("/dictionary");
        expect(animationUrl("privet", undefined)).toBe("/dictionary/privet.json");
        expect(animationUrl("privet", "https://cdn.example.com/dictionary/")).toBe(
            "https://cdn.example.com/dictionary/privet.json",
        );
    });
});
