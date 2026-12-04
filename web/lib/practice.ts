import {
    DictionaryCategory,
    Language,
    PRACTICE_DECK_SIZE,
    PRACTICE_PASS_CONFIDENCE,
    PracticeDifficulty,
} from "./constants";
import {
    DICTIONARY_ENTRIES,
    type DictionaryEntry,
    entryText,
    filterEntries,
    foldForSearch,
} from "./dictionary";

export interface PracticePhraseDefinition {
    id: string;
    glossIds: readonly string[];
    am: string;
    wm: string;
}

export interface PracticePrompt {
    id: string;
    difficulty: PracticeDifficulty;
    entries: DictionaryEntry[];
    /** Display text in Eastern Armenian (hy-AM). */
    labelAm: string;
    /** Display text in Western Armenian (hy-WM). */
    labelWm: string;
}

export interface PracticeEvaluation {
    outcome: "pass" | "retry";
    recognizedText: string;
    confidence: number;
}

export interface PracticeSessionSummary {
    totalPrompts: number;
    passedCount: number;
    attempts: number;
    accuracyPercent: number;
    bestStreak: number;
}

/** Curated short phrases built strictly from supported dictionary glosses. */
export const PRACTICE_PHRASES: readonly PracticePhraseDefinition[] = [
    {
        id: "privet-drug",
        glossIds: ["privet", "drug"],
        am: "Բարև, ընկեր",
        wm: "Բարեւ, ընկեր",
    },
    {
        id: "ya-hotet-voda",
        glossIds: ["ya", "hotet", "voda"],
        am: "Ես ջուր եմ ուզում",
        wm: "Ես ջուր կ՚ուզեմ",
    },
    {
        id: "ya-lyubit-semya",
        glossIds: ["ya", "lyubit", "semya"],
        am: "Ես սիրում եմ ընտանիքս",
        wm: "Ես կը սիրեմ ընտանիքս",
    },
    {
        id: "pomogi-ya",
        glossIds: ["pomogi", "ya"],
        am: "Օգնիր ինձ",
        wm: "Օգնէ ինծի",
    },
    {
        id: "kupit-hleb",
        glossIds: ["kupit", "hleb"],
        am: "Հաց գնել",
        wm: "Հաց գնել",
    },
    {
        id: "idti-dom",
        glossIds: ["idti", "dom"],
        am: "Գնալ տուն",
        wm: "Երթալ տուն",
    },
    {
        id: "ty-znat-yazyk",
        glossIds: ["ty", "znat", "yazyk"],
        am: "Դու գիտես լեզուն",
        wm: "Դուն գիտես լեզուն",
    },
    {
        id: "chto-delat-segodnya",
        glossIds: ["chto", "delat", "segodnya"],
        am: "Ի՞նչ անել այսօր",
        wm: "Ի՞նչ ընել այսօր",
    },
    {
        id: "ya-ponimat-ty",
        glossIds: ["ya", "ponimat", "ty"],
        am: "Ես քեզ հասկանում եմ",
        wm: "Ես քեզ կը հասկնամ",
    },
    {
        id: "skazat-do-svidaniya",
        glossIds: ["skazat", "do-svidaniya"],
        am: "Ասել ցտեսություն",
        wm: "Ըսել ցտեսութիւն",
    },
];

const ENTRY_BY_ID = new Map(DICTIONARY_ENTRIES.map((e) => [e.id, e]));

function shuffleItems<T>(items: readonly T[], rng: () => number = Math.random): T[] {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

export function promptText(prompt: PracticePrompt, language: Language): string {
    return language === Language.HY_WM ? prompt.labelWm : prompt.labelAm;
}

/**
 * Builds a deck of practice prompts for the requested difficulty level and category.
 */
export function buildPracticeDeck(
    difficulty: PracticeDifficulty,
    category: DictionaryCategory = DictionaryCategory.ALL,
    limit: number = PRACTICE_DECK_SIZE,
    rng: () => number = Math.random,
): PracticePrompt[] {
    if (difficulty === PracticeDifficulty.PHRASES) {
        const allPrompts: PracticePrompt[] = [];
        for (const phrase of PRACTICE_PHRASES) {
            const entries = phrase.glossIds
                .map((id) => ENTRY_BY_ID.get(id))
                .filter((e): e is DictionaryEntry => Boolean(e));
            if (entries.length !== phrase.glossIds.length) continue;
            allPrompts.push({
                id: phrase.id,
                difficulty: PracticeDifficulty.PHRASES,
                entries,
                labelAm: phrase.am,
                labelWm: phrase.wm,
            });
        }
        const matching =
            category === DictionaryCategory.ALL
                ? allPrompts
                : allPrompts.filter((p) => p.entries.some((e) => e.category === category));
        const pool = matching.length > 0 ? matching : allPrompts;
        return shuffleItems(pool, rng).slice(0, limit);
    }

    const filtered = filterEntries(DICTIONARY_ENTRIES, "", category);
    const pool = filtered.length > 0 ? filtered : DICTIONARY_ENTRIES;
    return shuffleItems(pool, rng)
        .slice(0, limit)
        .map((entry) => ({
            id: entry.id,
            difficulty: PracticeDifficulty.WORDS,
            entries: [entry],
            labelAm: entryText(entry, Language.HY_AM),
            labelWm: entryText(entry, Language.HY_WM),
        }));
}

/**
 * Evaluates a live SPOTER caption against the currently active target dictionary entry.
 * Matches across both Eastern and Western Armenian spellings via `foldForSearch`.
 */
export function evaluatePracticeAttempt({
    expectedEntry,
    recognizedGlosses,
    confidence,
    minConfidence = PRACTICE_PASS_CONFIDENCE,
}: {
    expectedEntry: DictionaryEntry;
    recognizedGlosses: readonly string[];
    confidence: number;
    minConfidence?: number;
}): PracticeEvaluation {
    const recognizedText = recognizedGlosses.join(" ").trim();
    const expectedVariants = new Set([
        foldForSearch(expectedEntry.am),
        foldForSearch(expectedEntry.wm),
    ]);

    const matched =
        confidence >= minConfidence &&
        recognizedGlosses.some((g) => expectedVariants.has(foldForSearch(g)));

    return {
        outcome: matched ? "pass" : "retry",
        recognizedText,
        confidence,
    };
}

export function computePracticeSummary({
    totalPrompts,
    passedCount,
    attempts,
    bestStreak,
}: {
    totalPrompts: number;
    passedCount: number;
    attempts: number;
    bestStreak: number;
}): PracticeSessionSummary {
    const accuracyPercent = attempts > 0 ? Math.round((passedCount / attempts) * 100) : 0;
    return {
        totalPrompts,
        passedCount,
        attempts,
        accuracyPercent,
        bestStreak,
    };
}
