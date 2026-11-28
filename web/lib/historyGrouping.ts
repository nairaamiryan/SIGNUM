import type { SavedCaption } from "./types";

// The history page shows the saved captions in groups: the pinned ones first,
// then one group per day ("Today", "Yesterday", then the date).

export type HistoryGroupKind = "pinned" | "today" | "yesterday" | "date";

export interface HistoryGroup {
    /** Stable key of the group (React key). */
    key: string;
    kind: HistoryGroupKind;
    /** The day of a "date" group (local midnight); the same for the other day groups. */
    day: Date | null;
    items: SavedCaption[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

function startOfDay(date: Date): Date {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function dayKey(date: Date): string {
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * Groups the captions in the order they come in (pinned first, then newest
 * first), starting a new group whenever the group changes. `now` is passed in
 * so that the result does not depend on the clock.
 */
export function groupHistory(items: SavedCaption[], now: Date): HistoryGroup[] {
    const today = startOfDay(now);
    const groups: HistoryGroup[] = [];

    for (const item of items) {
        let group: Omit<HistoryGroup, "items">;

        if (item.isFavorite) {
            group = { key: "pinned", kind: "pinned", day: null };
        } else {
            const day = startOfDay(new Date(item.savedAt ?? item.createdAt));
            const daysAgo = Math.round((today.getTime() - day.getTime()) / DAY_MS);
            const kind: HistoryGroupKind =
                daysAgo === 0 ? "today" : daysAgo === 1 ? "yesterday" : "date";
            group = { key: dayKey(day), kind, day };
        }

        const last = groups[groups.length - 1];
        if (last && last.key === group.key) {
            last.items.push(item);
        } else {
            groups.push({ ...group, items: [item] });
        }
    }
    return groups;
}
