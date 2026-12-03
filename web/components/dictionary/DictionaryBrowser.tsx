"use client";

import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import SkeletonPlayer from "@/components/dictionary/SkeletonPlayer";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { DICTIONARY_SEARCH_MAX_LENGTH, DictionaryCategory, Language } from "@/lib/constants";
import {
    DICTIONARY_CATEGORIES,
    DICTIONARY_ENTRIES,
    entryText,
    filterEntries,
} from "@/lib/dictionary";
import { type AnimationResult, fetchAnimation } from "@/lib/dictionaryClient";
import { normalizeLanguage } from "@/lib/language";
import { cn } from "@/lib/utils";

export default function DictionaryBrowser() {
    const { t, i18n } = useTranslation();
    const language = normalizeLanguage(i18n.language);
    const other = language === Language.HY_WM ? Language.HY_AM : Language.HY_WM;

    const [query, setQuery] = useState("");
    const [category, setCategory] = useState<DictionaryCategory>(DictionaryCategory.ALL);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [results, setResults] = useState<Record<string, AnimationResult>>({});
    const [retryKey, setRetryKey] = useState(0);

    const entries = useMemo(
        () => filterEntries(DICTIONARY_ENTRIES, query, category),
        [query, category],
    );
    const selected = DICTIONARY_ENTRIES.find((e) => e.id === selectedId) ?? null;
    const result = selectedId ? results[selectedId] : undefined;

    // Download the animation of the selected sign (a failed download can be retried).
    useEffect(() => {
        if (!selectedId) return;
        const controller = new AbortController();
        void fetchAnimation(selectedId, undefined, controller.signal).then((value) => {
            if (!controller.signal.aborted)
                setResults((prev) => ({ ...prev, [selectedId]: value }));
        });
        return () => controller.abort();
    }, [selectedId, retryKey]);

    const retry = () => {
        if (!selectedId) return;
        setResults((prev) => {
            const next = { ...prev };
            delete next[selectedId];
            return next;
        });
        setRetryKey((value) => value + 1);
    };

    return (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,28rem)]">
            <section aria-label={t("dictionary.listLabel")} className="flex min-w-0 flex-col gap-4">
                <div className="relative">
                    <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                        type="search"
                        value={query}
                        maxLength={DICTIONARY_SEARCH_MAX_LENGTH}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder={t("dictionary.searchPlaceholder")}
                        aria-label={t("dictionary.searchLabel")}
                        className="pl-9"
                    />
                </div>

                <div
                    className="flex flex-wrap gap-2"
                    role="group"
                    aria-label={t("dictionary.categoryLabel")}
                >
                    {DICTIONARY_CATEGORIES.map((value) => (
                        <Button
                            key={value}
                            type="button"
                            size="sm"
                            variant={category === value ? "default" : "outline"}
                            aria-pressed={category === value}
                            onClick={() => setCategory(value)}
                        >
                            {t(`dictionary.categories.${value}`)}
                        </Button>
                    ))}
                </div>

                <p className="text-sm text-muted-foreground" aria-live="polite">
                    {t("dictionary.resultsCount", { count: entries.length })}
                </p>

                {entries.length === 0 ? (
                    <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                        {t("dictionary.noResults")}
                    </p>
                ) : (
                    <ul className="grid gap-2 sm:grid-cols-2">
                        {entries.map((entry) => {
                            const text = entryText(entry, language);
                            const otherText = entryText(entry, other);
                            return (
                                <li key={entry.id}>
                                    <button
                                        type="button"
                                        onClick={() => setSelectedId(entry.id)}
                                        aria-pressed={entry.id === selectedId}
                                        data-testid="dictionary-entry"
                                        className={cn(
                                            "flex w-full flex-col gap-1 rounded-lg border bg-card p-3 text-left transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none",
                                            entry.id === selectedId && "border-primary bg-accent",
                                        )}
                                    >
                                        <span lang={language} className="font-medium">
                                            {text}
                                        </span>
                                        <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs text-muted-foreground">
                                            <span lang={other}>
                                                {otherText !== text ? otherText : ""}
                                            </span>
                                            <Badge
                                                variant="secondary"
                                                className="max-w-full truncate"
                                            >
                                                {t(`dictionary.categories.${entry.category}`)}
                                            </Badge>
                                        </span>
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </section>

            <aside
                aria-label={t("dictionary.playerLabel")}
                className="h-fit rounded-xl border bg-card p-4 lg:sticky lg:top-20"
            >
                {!selected && (
                    <p className="py-10 text-center text-sm text-muted-foreground">
                        {t("dictionary.selectPrompt")}
                    </p>
                )}

                {selected && (
                    <div className="flex flex-col gap-3">
                        <h2
                            lang={language}
                            className="text-xl font-semibold"
                            data-testid="dictionary-title"
                        >
                            {entryText(selected, language)}
                        </h2>

                        {!result && (
                            <Skeleton
                                className="aspect-square w-full"
                                aria-label={t("dictionary.loading")}
                            />
                        )}

                        {result?.status === "ready" && (
                            <SkeletonPlayer
                                key={result.animation.id}
                                animation={result.animation}
                                label={entryText(selected, language)}
                            />
                        )}

                        {result?.status === "missing" && (
                            <Alert>
                                <AlertDescription>{t("dictionary.notAvailable")}</AlertDescription>
                            </Alert>
                        )}

                        {result?.status === "error" && (
                            <Alert variant="destructive">
                                <AlertDescription className="flex flex-wrap items-center gap-3">
                                    {t("dictionary.loadError")}
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        onClick={retry}
                                    >
                                        {t("dictionary.retry")}
                                    </Button>
                                </AlertDescription>
                            </Alert>
                        )}
                    </div>
                )}
            </aside>
        </div>
    );
}
