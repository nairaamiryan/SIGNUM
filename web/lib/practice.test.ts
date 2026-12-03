import { describe, expect, it } from "vitest";
import { DictionaryCategory, Language, PracticeDifficulty } from "./constants";
import { DICTIONARY_ENTRIES } from "./dictionary";
import {
    buildPracticeDeck,
    computePracticeSummary,
    evaluatePracticeAttempt,
    PRACTICE_PHRASES,
    promptText,
} from "./practice";

describe("practice deck and phrases", () => {
    it("every curated phrase resolves cleanly to dictionary entries", () => {
        const deck = buildPracticeDeck(
            PracticeDifficulty.PHRASES,
            DictionaryCategory.ALL,
            PRACTICE_PHRASES.length,
            () => 0.5,
        );
        expect(deck.length).toBe(PRACTICE_PHRASES.length);
        for (const prompt of deck) {
            expect(prompt.entries.length).toBeGreaterThanOrEqual(2);
        }
    });

    it("builds a single-word deck filtered by category", () => {
        const deck = buildPracticeDeck(
            PracticeDifficulty.WORDS,
            DictionaryCategory.GREETINGS,
            5,
            () => 0,
        );
        expect(deck.length).toBeGreaterThan(0);
        expect(deck.length).toBeLessThanOrEqual(5);
        for (const prompt of deck) {
            expect(prompt.difficulty).toBe(PracticeDifficulty.WORDS);
            expect(prompt.entries[0].category).toBe(DictionaryCategory.GREETINGS);
        }
    });

    it("formats prompts in the active Armenian variant", () => {
        const [phrase] = buildPracticeDeck(PracticeDifficulty.PHRASES, DictionaryCategory.ALL, 1);
        expect(promptText(phrase, Language.HY_AM)).toBe(phrase.labelAm);
        expect(promptText(phrase, Language.HY_WM)).toBe(phrase.labelWm);
    });
});

describe("evaluatePracticeAttempt", () => {
    const privet = DICTIONARY_ENTRIES.find((e) => e.id === "privet")!;

    it("passes when the recognized gloss matches in either Armenian variant", () => {
        expect(
            evaluatePracticeAttempt({
                expectedEntry: privet,
                recognizedGlosses: ["ԲԱՐԵՒ"],
                confidence: 0.85,
            }),
        ).toEqual({ outcome: "pass", recognizedText: "ԲԱՐԵՒ", confidence: 0.85 });

        expect(
            evaluatePracticeAttempt({
                expectedEntry: privet,
                recognizedGlosses: ["բարև"],
                confidence: 0.6,
            }),
        ).toEqual({ outcome: "pass", recognizedText: "բարև", confidence: 0.6 });
    });

    it("retries when gloss differs or confidence is below threshold", () => {
        expect(
            evaluatePracticeAttempt({
                expectedEntry: privet,
                recognizedGlosses: ["ՋՈՒՐ"],
                confidence: 0.9,
            }).outcome,
        ).toBe("retry");

        expect(
            evaluatePracticeAttempt({
                expectedEntry: privet,
                recognizedGlosses: ["ԲԱՐԵՎ"],
                confidence: 0.1,
            }).outcome,
        ).toBe("retry");
    });
});

describe("computePracticeSummary", () => {
    it("computes accuracy percent and handles zero attempts", () => {
        expect(
            computePracticeSummary({ totalPrompts: 8, passedCount: 6, attempts: 8, bestStreak: 4 }),
        ).toEqual({
            totalPrompts: 8,
            passedCount: 6,
            attempts: 8,
            accuracyPercent: 75,
            bestStreak: 4,
        });

        expect(
            computePracticeSummary({ totalPrompts: 8, passedCount: 0, attempts: 0, bestStreak: 0 })
                .accuracyPercent,
        ).toBe(0);
    });
});
