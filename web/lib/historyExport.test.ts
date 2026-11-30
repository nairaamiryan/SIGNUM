import { describe, expect, it } from "vitest";
import {
    csvField,
    exportFilename,
    formatCsv,
    formatExport,
    formatJson,
    formatTxt,
    neutralizeFormula,
    type HistoryExport,
} from "./historyExport";
import { ExportFormat, Language } from "./constants";
import type { SavedCaption } from "./types";

function caption(overrides: Partial<SavedCaption>): SavedCaption {
    return {
        id: "c1",
        sessionId: "11111111-aaaa-bbbb-cccc-000000000000",
        text: "Ես ջուր եմ ուզում։",
        originalText: null,
        glosses: ["ԵՍ", "ՋՈՒՐ", "ՈՒԶԵԼ"],
        confidence: 0.87,
        isNlpGenerated: true,
        language: Language.HY_WM,
        isFavorite: false,
        savedAt: "2026-11-28T10:32:00.000Z",
        createdAt: "2026-11-28T10:32:00.000Z",
        ...overrides,
    };
}

function data(items: SavedCaption[], overrides: Partial<HistoryExport> = {}): HistoryExport {
    return {
        exportedAt: new Date("2026-11-28T18:30:00.000Z"),
        tzOffset: -240, // UTC+4
        filters: null,
        items,
        sessions: [],
        ...overrides,
    };
}

describe("filename", () => {
    it("is timestamped with the local date of the user", () => {
        // 21:00 UTC is already the next day at UTC+4.
        const now = new Date("2026-11-28T21:00:00.000Z");
        expect(exportFilename(ExportFormat.CSV, now, -240)).toBe("signum-history-2026-11-29.csv");
        expect(exportFilename(ExportFormat.JSON, now, 0)).toBe("signum-history-2026-11-28.json");
    });
});

describe("csv", () => {
    it("starts with a byte order mark and has the documented columns", () => {
        const csv = formatCsv(data([caption({})]));
        expect(csv.startsWith("﻿")).toBe(true);
        const [header, row] = csv.slice(1).split("\r\n");
        expect(header).toBe("savedAt,text,isNlpGenerated,language,isFavorite,glosses,confidence");
        expect(row).toBe(
            "2026-11-28T10:32:00.000Z,Ես ջուր եմ ուզում։,true,hy-WM,false,ԵՍ → ՋՈՒՐ → ՈՒԶԵԼ,0.87",
        );
    });

    it("quotes commas, quotes and line breaks", () => {
        expect(csvField("a,b")).toBe('"a,b"');
        expect(csvField('say "hi"')).toBe('"say ""hi"""');
        expect(csvField("two\nlines")).toBe('"two\nlines"');
        expect(csvField("plain")).toBe("plain");
    });

    it("keeps text that a spreadsheet would run as a formula harmless", () => {
        expect(neutralizeFormula("=1+1")).toBe("'=1+1");
        expect(neutralizeFormula("@SUM(A1)")).toBe("'@SUM(A1)");
        expect(neutralizeFormula("-5")).toBe("'-5");
        expect(neutralizeFormula("Բարև")).toBe("Բարև");
        const csv = formatCsv(data([caption({ text: "=HYPERLINK(x)" })]));
        expect(csv).toContain("'=HYPERLINK(x)");
    });

    it("leaves an unknown confidence empty and ends every row with a line break", () => {
        const csv = formatCsv(data([caption({ confidence: null, glosses: [] })]));
        expect(csv.endsWith(",false,,\r\n")).toBe(true);
    });

    it("exports only the header for an empty history", () => {
        expect(formatCsv(data([]))).toBe(
            "﻿savedAt,text,isNlpGenerated,language,isFavorite,glosses,confidence\r\n",
        );
    });
});

describe("text", () => {
    it("groups the sentences by the local day and by session", () => {
        const text = formatTxt(
            data([
                // 22:30 UTC = 02:30 the next day at UTC+4
                caption({ id: "a", savedAt: "2026-11-27T22:30:00.000Z", text: "Առաջին" }),
                caption({ id: "b", savedAt: "2026-11-28T10:32:00.000Z", text: "Երկրորդ" }),
                caption({
                    id: "c",
                    savedAt: "2026-11-28T11:00:00.000Z",
                    text: "Երրորդ",
                    sessionId: "22222222-aaaa-bbbb-cccc-000000000000",
                    isNlpGenerated: false,
                    isFavorite: true,
                    confidence: null,
                }),
            ]),
        );

        expect(text).toContain("SIGNUM saved history");
        expect(text).toContain("Exported: 2026-11-28 22:30");
        expect(text).toContain("Sentences: 3");
        // Both of the first two sentences are on 28 November (local time).
        expect(text.match(/== 2026-11-28 ==/g)).toHaveLength(1);
        expect(text).toContain("  02:30  Առաջին");
        expect(text).toContain("  14:32  Երկրորդ");
        expect(text).toContain("Session 11111111");
        expect(text).toContain("Session 22222222");
        expect(text).toContain("signs: ԵՍ → ՋՈՒՐ → ՈՒԶԵԼ | NLP | hy-WM | confidence 87%");
        expect(text).toContain("raw glosses | hy-WM | pinned");
    });

    it("starts a new day heading when the day changes", () => {
        const text = formatTxt(
            data([
                caption({ savedAt: "2026-11-25T08:00:00.000Z" }),
                caption({ savedAt: "2026-11-28T08:00:00.000Z" }),
            ]),
        );
        expect(text).toContain("== 2026-11-25 ==");
        expect(text).toContain("== 2026-11-28 ==");
    });
});

describe("json", () => {
    it("holds the captions, the filters and the sessions with their gestures", () => {
        const json = JSON.parse(
            formatJson(
                data([caption({ originalText: "Ես ջուր եմ ուզում" })], {
                    filters: { q: "ջուր", favoritesOnly: false, nlp: "nlp", from: null, to: null },
                    sessions: [
                        {
                            id: "11111111-aaaa-bbbb-cccc-000000000000",
                            status: "ENDED",
                            startedAt: "2026-11-28T10:00:00.000Z",
                            endedAt: "2026-11-28T11:00:00.000Z",
                            gestures: [
                                {
                                    gloss: "ՋՈՒՐ",
                                    classId: 3,
                                    confidence: 0.9,
                                    recognizedAt: "2026-11-28T10:31:00.000Z",
                                },
                            ],
                        },
                    ],
                }),
            ),
        );

        expect(json.count).toBe(1);
        expect(json.exportedAt).toBe("2026-11-28T18:30:00.000Z");
        expect(json.filters.q).toBe("ջուր");
        expect(json.captions[0]).toMatchObject({
            text: "Ես ջուր եմ ուզում։",
            originalText: "Ես ջուր եմ ուզում",
            isNlpGenerated: true,
            glosses: ["ԵՍ", "ՋՈՒՐ", "ՈՒԶԵԼ"],
        });
        expect(json.sessions[0].gestures[0].gloss).toBe("ՋՈՒՐ");
    });

    it("picks the format by name", () => {
        const input = data([caption({})]);
        expect(formatExport(ExportFormat.JSON, input)).toBe(formatJson(input));
        expect(formatExport(ExportFormat.CSV, input)).toBe(formatCsv(input));
        expect(formatExport(ExportFormat.TXT, input)).toBe(formatTxt(input));
    });
});
