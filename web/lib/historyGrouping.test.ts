import { describe, expect, it } from "vitest";
import { Language } from "./constants";
import { groupHistory } from "./historyGrouping";
import type { SavedCaption } from "./types";

const NOW = new Date(2026, 10, 28, 15, 0, 0); // 28 Nov 2026, local time

function caption(id: string, savedAt: Date, isFavorite = false): SavedCaption {
    return {
        id,
        sessionId: "s",
        text: id,
        originalText: null,
        glosses: [],
        confidence: null,
        isNlpGenerated: true,
        language: Language.HY_WM,
        isFavorite,
        savedAt: savedAt.toISOString(),
        createdAt: savedAt.toISOString(),
    };
}

describe("groupHistory", () => {
    it("groups the captions into today, yesterday and older days", () => {
        const groups = groupHistory(
            [
                caption("a", new Date(2026, 10, 28, 14, 0)),
                caption("b", new Date(2026, 10, 28, 9, 0)),
                caption("c", new Date(2026, 10, 27, 23, 59)),
                caption("d", new Date(2026, 10, 25, 12, 0)),
                caption("e", new Date(2026, 10, 25, 8, 0)),
            ],
            NOW,
        );

        expect(groups.map((g) => [g.kind, g.items.map((i) => i.id)])).toEqual([
            ["today", ["a", "b"]],
            ["yesterday", ["c"]],
            ["date", ["d", "e"]],
        ]);
        expect(groups[2].key).toBe("2026-11-25");
    });

    it("puts pinned captions in their own group, whatever the day", () => {
        const groups = groupHistory(
            [
                caption("pin1", new Date(2026, 10, 1), true),
                caption("pin2", new Date(2026, 10, 28), true),
                caption("a", new Date(2026, 10, 28, 10, 0)),
            ],
            NOW,
        );

        expect(groups.map((g) => [g.kind, g.items.map((i) => i.id)])).toEqual([
            ["pinned", ["pin1", "pin2"]],
            ["today", ["a"]],
        ]);
        expect(groups[0].day).toBeNull();
    });

    it("returns no groups for an empty list", () => {
        expect(groupHistory([], NOW)).toEqual([]);
    });

    it("uses the creation time when the caption has no saved time", () => {
        const item = { ...caption("a", new Date(2026, 10, 27, 10, 0)), savedAt: null };
        expect(groupHistory([item], NOW)[0].kind).toBe("yesterday");
    });
});
