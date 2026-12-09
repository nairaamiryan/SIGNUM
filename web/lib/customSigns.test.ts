import { describe, expect, it } from "vitest";
import { COLLECT_CUSTOM_SIGN_MAX_LENGTH } from "./constants";
import { customSignEntry, findDictionaryGloss, normalizeSignName } from "./customSigns";
import { DICTIONARY_ENTRIES } from "./dictionary";

describe("normalizeSignName", () => {
    it("trims, joins spaces and writes upper case", () => {
        expect(normalizeSignName("  նոր   բառ ")).toBe("ՆՈՐ ԲԱՌ");
        expect(normalizeSignName("շնորհավոր-տարի")).toBe("ՇՆՈՐՀԱՎՈՐ-ՏԱՐԻ");
        expect(normalizeSignName("Բառ2")).toBe("ԲԱՌ2");
    });

    it("writes the reformed ԵՎ so that both spellings give one sign", () => {
        expect(normalizeSignName("եւ")).toBe("ԵՎ");
        expect(normalizeSignName("և")).toBe("ԵՎ");
    });

    it("refuses empty, too long and unusual names", () => {
        expect(normalizeSignName("   ")).toBeNull();
        expect(normalizeSignName("ա".repeat(COLLECT_CUSTOM_SIGN_MAX_LENGTH + 1))).toBeNull();
        expect(normalizeSignName("ա".repeat(COLLECT_CUSTOM_SIGN_MAX_LENGTH))).not.toBeNull();
        for (const bad of ["բառ!", "<b>", "բառ--բառ", "-բառ", "բառ_", "a/b"]) {
            expect(normalizeSignName(bad)).toBeNull();
        }
    });
});

describe("findDictionaryGloss", () => {
    it("finds a dictionary sign in either variant and spelling", () => {
        const entry = DICTIONARY_ENTRIES.find((e) => e.am !== e.wm) ?? DICTIONARY_ENTRIES[0];
        expect(findDictionaryGloss(entry.am)).toBe(entry.am);
        expect(findDictionaryGloss(entry.wm)).toBe(entry.am);
        expect(findDictionaryGloss(entry.am.toLowerCase())).toBe(entry.am);
    });

    it("does not know a new word", () => {
        expect(findDictionaryGloss("ՉԿԱՅՈՂ ԲԱՌ")).toBeNull();
    });
});

describe("customSignEntry", () => {
    it("shows the same text in both Armenian variants", () => {
        expect(customSignEntry("ՆՈՐ")).toMatchObject({ am: "ՆՈՐ", wm: "ՆՈՐ" });
    });
});
