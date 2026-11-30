import { EXPORT_FILE_PREFIX, ExportFormat } from "./constants";
import type { SavedCaption } from "./types";

// Formats of the history export. Pure functions, so they can be tested
// without a database or a browser. All files are UTF-8 (Armenian text).

export interface ExportGesture {
    gloss: string;
    classId: number | null;
    confidence: number;
    recognizedAt: string | null;
}

export interface ExportSession {
    id: string;
    status: string;
    startedAt: string | null;
    endedAt: string | null;
    gestures: ExportGesture[];
}

/** The filters that were active when the export was made (null: everything). */
export interface ExportFilters {
    q: string | null;
    favoritesOnly: boolean;
    nlp: string;
    from: string | null;
    to: string | null;
}

export interface HistoryExport {
    exportedAt: Date;
    /** Minutes to subtract from UTC to get the user's local time (Date.getTimezoneOffset). */
    tzOffset: number;
    filters: ExportFilters | null;
    /** Oldest first. */
    items: SavedCaption[];
    sessions: ExportSession[];
}

export const EXPORT_CONTENT_TYPE: Record<ExportFormat, string> = {
    [ExportFormat.TXT]: "text/plain; charset=utf-8",
    [ExportFormat.CSV]: "text/csv; charset=utf-8",
    [ExportFormat.JSON]: "application/json; charset=utf-8",
};

const UTF8_BOM = "﻿";
const CSV_LINE_BREAK = "\r\n";
const CSV_COLUMNS = [
    "savedAt",
    "text",
    "isNlpGenerated",
    "language",
    "isFavorite",
    "glosses",
    "confidence",
] as const;
const GLOSS_SEPARATOR = " → ";
const SESSION_ID_LENGTH = 8;

function pad(value: number): string {
    return String(value).padStart(2, "0");
}

/** The date ("YYYY-MM-DD") and time ("HH:MM") of an instant in the user's time zone. */
function localParts(value: string | Date, tzOffset: number): { date: string; time: string } {
    const shifted = new Date(new Date(value).getTime() - tzOffset * 60_000);
    return {
        date: `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`,
        time: `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`,
    };
}

/** "signum-history-YYYY-MM-DD.csv", the date being the user's local date. */
export function exportFilename(
    format: ExportFormat,
    now: Date,
    tzOffset = now.getTimezoneOffset(),
) {
    return `${EXPORT_FILE_PREFIX}-${localParts(now, tzOffset).date}.${format}`;
}

function savedTime(item: SavedCaption): string {
    return item.savedAt ?? item.createdAt;
}

// ----------------------------------------------------------------- text

export function formatTxt(data: HistoryExport): string {
    const exported = localParts(data.exportedAt, data.tzOffset);
    const lines: string[] = [
        "SIGNUM saved history",
        `Exported: ${exported.date} ${exported.time}`,
        `Sentences: ${data.items.length}`,
    ];

    // Group by day, then by session, keeping the order of the items.
    let day = "";
    let session = "";
    for (const item of data.items) {
        const when = localParts(savedTime(item), data.tzOffset);
        if (when.date !== day) {
            day = when.date;
            session = "";
            lines.push("", `== ${day} ==`);
        }
        if (item.sessionId !== session) {
            session = item.sessionId;
            lines.push("", `Session ${session.slice(0, SESSION_ID_LENGTH)}`);
        }

        lines.push(`  ${when.time}  ${item.text}`);

        const details: string[] = [];
        if (item.glosses.length > 0) details.push(`signs: ${item.glosses.join(GLOSS_SEPARATOR)}`);
        details.push(item.isNlpGenerated ? "NLP" : "raw glosses");
        details.push(item.language);
        if (item.isFavorite) details.push("pinned");
        if (item.confidence !== null) {
            details.push(`confidence ${Math.round(item.confidence * 100)}%`);
        }
        lines.push(`         ${details.join(" | ")}`);
    }
    return lines.join("\n") + "\n";
}

// ------------------------------------------------------------------ csv

/**
 * A value that a spreadsheet would run as a formula ("=", "+", "-", "@", tab,
 * carriage return) gets a leading apostrophe, so that exported text can never
 * execute when the file is opened in Excel.
 */
export function neutralizeFormula(value: string): string {
    return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

export function csvField(value: string): string {
    return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function formatCsv(data: HistoryExport): string {
    const rows = data.items.map((item) =>
        [
            savedTime(item),
            csvField(neutralizeFormula(item.text)),
            String(item.isNlpGenerated),
            item.language,
            String(item.isFavorite),
            csvField(neutralizeFormula(item.glosses.join(GLOSS_SEPARATOR))),
            item.confidence === null ? "" : String(item.confidence),
        ].join(","),
    );
    // The byte order mark makes Excel read the file as UTF-8 (Armenian letters).
    return UTF8_BOM + [CSV_COLUMNS.join(","), ...rows].join(CSV_LINE_BREAK) + CSV_LINE_BREAK;
}

// ----------------------------------------------------------------- json

export function formatJson(data: HistoryExport): string {
    return (
        JSON.stringify(
            {
                exportedAt: data.exportedAt.toISOString(),
                filters: data.filters,
                count: data.items.length,
                captions: data.items.map((item) => ({
                    id: item.id,
                    sessionId: item.sessionId,
                    savedAt: item.savedAt,
                    createdAt: item.createdAt,
                    text: item.text,
                    originalText: item.originalText,
                    isNlpGenerated: item.isNlpGenerated,
                    language: item.language,
                    isFavorite: item.isFavorite,
                    confidence: item.confidence,
                    glosses: item.glosses,
                })),
                sessions: data.sessions,
            },
            null,
            2,
        ) + "\n"
    );
}

export function formatExport(format: ExportFormat, data: HistoryExport): string {
    if (format === ExportFormat.CSV) return formatCsv(data);
    if (format === ExportFormat.JSON) return formatJson(data);
    return formatTxt(data);
}
