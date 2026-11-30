import { ApiRoute, ERROR_MESSAGES, ExportFormat, NlpFilter } from "./constants";
import { exportFilename } from "./historyExport";
import type { Language } from "./constants";
import type { SavedCaption, SavedCaptionPage } from "./types";

export class CaptionsRequestError extends Error {
    constructor(public readonly status: number) {
        super(ERROR_MESSAGES.CAPTIONS_REQUEST_FAILED);
        this.name = "CaptionsRequestError";
    }
}

/** What the user asks to see on the history page. */
export interface HistoryFilters {
    page: number;
    pageSize: number;
    /** Text to search for. */
    q: string;
    favoritesOnly: boolean;
    nlp: NlpFilter;
    /** One day as "YYYY-MM-DD" in the user's time zone, or "" for all days. */
    date: string;
}

/** What is sent to save a sentence. */
export interface SaveCaptionBody {
    sessionId: string;
    text: string;
    originalText?: string;
    glosses: string[];
    confidence?: number | null;
    isNlpGenerated: boolean;
    /** The Armenian variant the sentence was recognized in. */
    language: Language;
}

/** Start (inclusive) and end (exclusive) of a local day, as ISO timestamps. */
export function dayRange(date: string): { from: string; to: string } | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    if (!match) return null;
    const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
    const start = new Date(year, month - 1, day);
    const end = new Date(year, month - 1, day + 1);
    if (Number.isNaN(start.getTime())) return null;
    return { from: start.toISOString(), to: end.toISOString() };
}

/** Adds the search, favorites, NLP and day filters to the query. */
function addFilterParams(params: URLSearchParams, filters: HistoryFilters): void {
    const q = filters.q.trim();
    if (q) params.set("q", q);
    if (filters.favoritesOnly) params.set("favorite", "true");
    if (filters.nlp !== NlpFilter.ALL) params.set("nlp", filters.nlp);
    const range = dayRange(filters.date);
    if (range) {
        params.set("from", range.from);
        params.set("to", range.to);
    }
}

/** The query string of the history list for the given filters. */
export function buildHistoryQuery(filters: HistoryFilters): string {
    const params = new URLSearchParams();
    params.set("page", String(filters.page));
    params.set("pageSize", String(filters.pageSize));
    addFilterParams(params, filters);
    return params.toString();
}

/**
 * The query string of an export: the format, the time zone of the user and,
 * when `filters` is given, the same filters as the list (without paging).
 */
export function buildExportQuery(
    format: ExportFormat,
    filters: HistoryFilters | null,
    tzOffset: number,
): string {
    const params = new URLSearchParams();
    params.set("format", format);
    params.set("tzOffset", String(tzOffset));
    if (filters) addFilterParams(params, filters);
    return params.toString();
}

async function request<T>(url: string, token: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(url, {
        ...init,
        headers: {
            ...(init.body ? { "Content-Type": "application/json" } : {}),
            Authorization: `Bearer ${token}`,
        },
    });
    if (!response.ok) throw new CaptionsRequestError(response.status);
    return (await response.json()) as T;
}

export function saveCaptionRequest(token: string, body: SaveCaptionBody): Promise<SavedCaption> {
    return request(ApiRoute.CAPTIONS, token, { method: "POST", body: JSON.stringify(body) });
}

export function fetchSavedCaptions(
    token: string,
    filters: HistoryFilters,
): Promise<SavedCaptionPage> {
    return request(`${ApiRoute.CAPTIONS}?${buildHistoryQuery(filters)}`, token);
}

export function updateSavedCaptionRequest(
    token: string,
    id: string,
    changes: { text?: string; isFavorite?: boolean },
): Promise<SavedCaption> {
    return request(`${ApiRoute.CAPTIONS}/${encodeURIComponent(id)}`, token, {
        method: "PATCH",
        body: JSON.stringify(changes),
    });
}

export function deleteSavedCaptionRequest(token: string, id: string): Promise<void> {
    return request<unknown>(`${ApiRoute.CAPTIONS}/${encodeURIComponent(id)}`, token, {
        method: "DELETE",
    }).then(() => undefined);
}

export function deleteAllSavedCaptionsRequest(token: string): Promise<void> {
    return request<unknown>(ApiRoute.CAPTIONS, token, { method: "DELETE" }).then(() => undefined);
}

/** A file ready to be saved by the browser. */
export interface DownloadableFile {
    blob: Blob;
    filename: string;
}

/**
 * Downloads the saved history as a file. With `filters` only the matching
 * captions are exported, otherwise everything that was saved.
 */
export async function exportSavedCaptions(
    token: string,
    format: ExportFormat,
    filters: HistoryFilters | null,
    now: Date = new Date(),
): Promise<DownloadableFile> {
    const query = buildExportQuery(format, filters, now.getTimezoneOffset());
    const response = await fetch(`${ApiRoute.CAPTIONS}/export?${query}`, {
        headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new CaptionsRequestError(response.status);
    return { blob: await response.blob(), filename: exportFilename(format, now) };
}
