"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Search, Star, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useAuth } from "@/components/AuthProvider";
import ExportMenu, { type ExportScope } from "@/components/history/ExportMenu";
import HistoryItem from "@/components/history/HistoryItem";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { parseSession, readRawSession } from "@/lib/authStorage";
import {
    deleteAllSavedCaptionsRequest,
    deleteSavedCaptionRequest,
    exportSavedCaptions,
    type HistoryFilters,
    fetchSavedCaptions,
    updateSavedCaptionRequest,
} from "@/lib/captionsClient";
import {
    AppRoute,
    HISTORY_PAGE_SIZE,
    HISTORY_SEARCH_DEBOUNCE_MS,
    HISTORY_SEARCH_MAX_LENGTH,
    NlpFilter,
    type ExportFormat,
} from "@/lib/constants";
import { saveBlobAs } from "@/lib/download";
import { groupHistory, type HistoryGroup } from "@/lib/historyGrouping";
import { useTtsPlayback } from "@/lib/useTtsPlayback";
import type { SavedCaption, SavedCaptionPage } from "@/lib/types";

const NLP_OPTIONS = [NlpFilter.ALL, NlpFilter.NLP, NlpFilter.RAW] as const;

const dateFormat = new Intl.DateTimeFormat("hy", { day: "numeric", month: "long" });
const dateYearFormat = new Intl.DateTimeFormat("hy", {
    day: "numeric",
    month: "long",
    year: "numeric",
});

function currentToken(): string | null {
    return parseSession(readRawSession())?.token ?? null;
}

export default function HistoryPage() {
    const { t } = useTranslation();
    const router = useRouter();
    const { status } = useAuth();
    const tts = useTtsPlayback();

    const [query, setQuery] = useState("");
    const [debouncedQuery, setDebouncedQuery] = useState("");
    const [favoritesOnly, setFavoritesOnly] = useState(false);
    const [nlp, setNlp] = useState<NlpFilter>(NlpFilter.ALL);
    const [date, setDate] = useState("");
    const [page, setPage] = useState(1);
    const [reloadKey, setReloadKey] = useState(0);
    // Changes whenever the list has to be fetched again.
    const requestKey = JSON.stringify([page, debouncedQuery, favoritesOnly, nlp, date, reloadKey]);

    // The last answer of the server and the request it answers.
    const [loaded, setLoaded] = useState<{
        key: string;
        data: SavedCaptionPage | null;
        failed: boolean;
    } | null>(null);
    const [confirmingDeleteAll, setConfirmingDeleteAll] = useState(false);

    // The history belongs to a signed-in user.
    useEffect(() => {
        if (status === "unauthenticated") router.replace(AppRoute.LOGIN);
    }, [status, router]);

    // Search while typing, but not on every key.
    useEffect(() => {
        const timer = setTimeout(() => {
            setDebouncedQuery(query);
            setPage(1);
        }, HISTORY_SEARCH_DEBOUNCE_MS);
        return () => clearTimeout(timer);
    }, [query]);

    useEffect(() => {
        if (status !== "authenticated") return;
        const token = currentToken();
        if (!token) return;

        let cancelled = false;
        fetchSavedCaptions(token, {
            page,
            pageSize: HISTORY_PAGE_SIZE,
            q: debouncedQuery,
            favoritesOnly,
            nlp,
            date,
        })
            .then((result) => {
                if (!cancelled) setLoaded({ key: requestKey, data: result, failed: false });
            })
            .catch(() => {
                // Keep showing the last list; only say that the refresh failed.
                if (!cancelled) {
                    setLoaded((previous) => ({
                        key: requestKey,
                        data: previous?.data ?? null,
                        failed: true,
                    }));
                }
            });
        return () => {
            cancelled = true;
        };
    }, [status, page, debouncedQuery, favoritesOnly, nlp, date, requestKey]);

    const data = loaded?.data ?? null;
    const loading = loaded?.key !== requestKey;
    const failed = loaded?.key === requestKey && loaded.failed;

    const reload = useCallback(() => setReloadKey((key) => key + 1), []);

    const act = useCallback(
        async (action: (token: string) => Promise<void>, successKey?: string): Promise<boolean> => {
            const token = currentToken();
            if (!token) return false;
            try {
                await action(token);
                if (successKey) toast.success(t(successKey));
                return true;
            } catch {
                toast.error(t("history.actionError"));
                return false;
            }
        },
        [t],
    );

    const handleToggleFavorite = useCallback(
        async (item: SavedCaption) => {
            const ok = await act((token) =>
                updateSavedCaptionRequest(token, item.id, { isFavorite: !item.isFavorite }).then(
                    () => undefined,
                ),
            );
            if (ok) reload();
            return ok;
        },
        [act, reload],
    );

    const handleEdit = useCallback(
        async (item: SavedCaption, text: string) => {
            const ok = await act(
                (token) =>
                    updateSavedCaptionRequest(token, item.id, { text }).then(() => undefined),
                "history.updated",
            );
            if (ok) reload();
            return ok;
        },
        [act, reload],
    );

    const handleDelete = useCallback(
        async (item: SavedCaption) => {
            const ok = await act(
                (token) => deleteSavedCaptionRequest(token, item.id),
                "history.deleted",
            );
            if (ok) {
                // Deleting the last item of a page shows the previous page.
                if (data && data.items.length === 1 && page > 1) setPage(page - 1);
                else reload();
            }
            return ok;
        },
        [act, reload, data, page],
    );

    const handleDeleteAll = async () => {
        const ok = await act((token) => deleteAllSavedCaptionsRequest(token), "history.deletedAll");
        setConfirmingDeleteAll(false);
        if (ok) {
            setPage(1);
            reload();
        }
    };

    const filtered =
        debouncedQuery.trim() !== "" || favoritesOnly || nlp !== NlpFilter.ALL || date !== "";

    const [exporting, setExporting] = useState(false);

    // Downloads the saved history; "filtered" exports what the filters show now.
    const handleExport = async (format: ExportFormat, scope: ExportScope) => {
        const token = currentToken();
        if (!token) return;
        const filters: HistoryFilters | null =
            scope === "filtered"
                ? {
                      page: 1,
                      pageSize: HISTORY_PAGE_SIZE,
                      q: debouncedQuery,
                      favoritesOnly,
                      nlp,
                      date,
                  }
                : null;

        setExporting(true);
        try {
            const file = await exportSavedCaptions(token, format, filters);
            saveBlobAs(file.blob, file.filename);
            toast.success(t("history.export.success"));
        } catch {
            toast.error(t("history.export.error"));
        } finally {
            setExporting(false);
        }
    };

    const clearFilters = () => {
        setQuery("");
        setDebouncedQuery("");
        setFavoritesOnly(false);
        setNlp(NlpFilter.ALL);
        setDate("");
        setPage(1);
    };

    const groups = useMemo(() => (data ? groupHistory(data.items, new Date()) : []), [data]);

    const groupLabel = (group: HistoryGroup): string => {
        if (group.kind === "pinned") return t("history.groups.pinned");
        if (group.kind === "today") return t("history.groups.today");
        if (group.kind === "yesterday") return t("history.groups.yesterday");
        const day = group.day as Date;
        return (
            day.getFullYear() === new Date().getFullYear() ? dateFormat : dateYearFormat
        ).format(day);
    };

    if (status !== "authenticated") {
        return (
            <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 px-4 py-8">
                <Skeleton className="h-8 w-48" />
                <Skeleton className="h-24 w-full" />
            </main>
        );
    }

    return (
        <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-8">
            <section className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex flex-col gap-1">
                    <h1 className="text-2xl font-bold tracking-tight">{t("history.title")}</h1>
                    <p className="text-muted-foreground">{t("history.description")}</p>
                </div>

                <div className="flex flex-wrap gap-2">
                    <ExportMenu
                        disabled={!data || (data.total === 0 && !filtered)}
                        filtered={filtered}
                        resultCount={data?.total ?? 0}
                        busy={exporting}
                        onExport={(format, scope) => void handleExport(format, scope)}
                    />
                    {data && data.total > 0 && !confirmingDeleteAll && (
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setConfirmingDeleteAll(true)}
                        >
                            <Trash2 />
                            {t("history.deleteAll")}
                        </Button>
                    )}
                </div>
            </section>

            {confirmingDeleteAll && (
                <Alert variant="destructive" role="alertdialog">
                    <Trash2 />
                    <AlertDescription>
                        <span className="flex flex-wrap items-center gap-2">
                            <span>{t("history.confirmDeleteAll")}</span>
                            <Button
                                type="button"
                                size="sm"
                                variant="destructive"
                                onClick={() => void handleDeleteAll()}
                            >
                                {t("history.confirm")}
                            </Button>
                            <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => setConfirmingDeleteAll(false)}
                            >
                                {t("history.cancel")}
                            </Button>
                        </span>
                    </AlertDescription>
                </Alert>
            )}

            <section aria-label={t("history.filters")} className="flex flex-col gap-3">
                <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                        type="search"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        maxLength={HISTORY_SEARCH_MAX_LENGTH}
                        placeholder={t("history.searchPlaceholder")}
                        aria-label={t("history.searchPlaceholder")}
                        className="pl-9"
                    />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <label className="flex items-center gap-2 text-sm">
                        <span className="text-muted-foreground">{t("history.dateLabel")}</span>
                        <Input
                            type="date"
                            value={date}
                            onChange={(event) => {
                                setDate(event.target.value);
                                setPage(1);
                            }}
                            className="h-9 w-auto"
                        />
                    </label>

                    <select
                        value={nlp}
                        onChange={(event) => {
                            setNlp(event.target.value as NlpFilter);
                            setPage(1);
                        }}
                        aria-label={t("history.nlpFilterLabel")}
                        className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                    >
                        {NLP_OPTIONS.map((option) => (
                            <option key={option} value={option}>
                                {t(`history.nlpFilter.${option}`)}
                            </option>
                        ))}
                    </select>

                    <Button
                        type="button"
                        size="sm"
                        variant={favoritesOnly ? "default" : "outline"}
                        aria-pressed={favoritesOnly}
                        onClick={() => {
                            setFavoritesOnly((value) => !value);
                            setPage(1);
                        }}
                    >
                        <Star />
                        {t("history.favoritesOnly")}
                    </Button>

                    {filtered && (
                        <Button type="button" size="sm" variant="ghost" onClick={clearFilters}>
                            {t("history.clearFilters")}
                        </Button>
                    )}
                </div>
            </section>

            {failed && (
                <Alert variant="destructive">
                    <AlertDescription>{t("history.loadError")}</AlertDescription>
                </Alert>
            )}

            {loading && !data && (
                <div className="flex flex-col gap-3">
                    <Skeleton className="h-20 w-full" />
                    <Skeleton className="h-20 w-full" />
                </div>
            )}

            {data && data.items.length === 0 && !failed && (
                <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
                    {filtered ? t("history.emptyFiltered") : t("history.empty")}
                </p>
            )}

            <div className={loading && data ? "opacity-60 transition-opacity" : undefined}>
                {groups.map((group) => (
                    <section key={group.key} className="mb-5 flex flex-col gap-2">
                        <h2 className="text-sm font-semibold text-muted-foreground">
                            {groupLabel(group)}
                        </h2>
                        <ul className="flex flex-col gap-2">
                            {group.items.map((item) => (
                                <HistoryItem
                                    key={item.id}
                                    item={item}
                                    onToggleFavorite={handleToggleFavorite}
                                    onEdit={handleEdit}
                                    onDelete={handleDelete}
                                    isSpeaking={
                                        tts.activeId === item.id && tts.status === "playing"
                                    }
                                    isLoadingSpeech={
                                        tts.activeId === item.id && tts.status === "loading"
                                    }
                                    onSpeak={(entry) =>
                                        void tts.speak(entry.id, entry.text, entry.language)
                                    }
                                    onStopSpeak={tts.stop}
                                />
                            ))}
                        </ul>
                    </section>
                ))}
            </div>

            {data && data.totalPages > 1 && (
                <nav
                    aria-label={t("history.pagination")}
                    className="flex items-center justify-between gap-3"
                >
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={page <= 1 || loading}
                        onClick={() => setPage(page - 1)}
                    >
                        {t("history.prev")}
                    </Button>
                    <span className="text-sm text-muted-foreground">
                        {t("history.page", { page: data.page, total: data.totalPages })}
                    </span>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={page >= data.totalPages || loading}
                        onClick={() => setPage(page + 1)}
                    >
                        {t("history.next")}
                    </Button>
                </nav>
            )}
        </main>
    );
}
