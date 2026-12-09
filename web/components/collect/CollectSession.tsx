"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Circle, Plus, Search, Square, Video } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useAuth } from "@/components/AuthProvider";
import CameraFeed from "@/components/CameraFeed";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { parseSession, readRawSession } from "@/lib/authStorage";
import {
    assessCapture,
    isComplete,
    remaining,
    type RecordingProgress,
    signsToRecord,
    toRecordingFrame,
} from "@/lib/collection";
import {
    AppRoute,
    COLLECT_COUNTDOWN_SECONDS,
    COLLECT_CUSTOM_SIGN_MAX_LENGTH,
    COLLECT_MAX_DURATION_MS,
    COLLECT_MIN_DURATION_MS,
    COLLECT_MIN_RECORDINGS,
    DictionaryCategory,
    DICTIONARY_SEARCH_MAX_LENGTH,
    Language,
    RecordingRejection,
    ServerState,
} from "@/lib/constants";
import { customSignEntry, normalizeSignName } from "@/lib/customSigns";
import { DICTIONARY_ENTRIES, entryText, filterEntries } from "@/lib/dictionary";
import { normalizeLanguage } from "@/lib/language";
import { fetchRecordingProgress, saveRecordingRequest } from "@/lib/recordingsClient";
import { createSignRequest, fetchCustomSigns } from "@/lib/signsClient";
import type { LandmarkFrame } from "@/lib/useHolisticLandmarks";
import { cn } from "@/lib/utils";

type Phase = "idle" | "countdown" | "recording" | "saving";

type Outcome = { kind: "rejected"; reason: RecordingRejection | null } | { kind: "error" };

export default function CollectSession() {
    const { t, i18n } = useTranslation();
    const { status: authStatus } = useAuth();

    const [consent, setConsent] = useState(false);
    const [variant, setVariant] = useState<Language>(() => normalizeLanguage(i18n.language));
    const [query, setQuery] = useState("");
    const [selected, setSelected] = useState<string | null>(null);
    const [progress, setProgress] = useState<RecordingProgress>({});
    const [customSigns, setCustomSigns] = useState<string[]>([]);
    const [creating, setCreating] = useState(false);
    const [phase, setPhase] = useState<Phase>("idle");
    const [seconds, setSeconds] = useState(COLLECT_COUNTDOWN_SECONDS);
    const [cameraOn, setCameraOn] = useState(false);
    const [outcome, setOutcome] = useState<Outcome | null>(null);

    const capturingRef = useRef(false);
    const framesRef = useRef<LandmarkFrame[]>([]);
    const startedAtRef = useRef(0);
    const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const limitRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const finishRef = useRef<() => void>(() => {});

    const authenticated = authStatus === "authenticated";
    // The dictionary and the signs users created.
    const allEntries = useMemo(
        () => [...DICTIONARY_ENTRIES, ...customSigns.map(customSignEntry)],
        [customSigns],
    );
    const entries = useMemo(
        () => filterEntries(allEntries, query, DictionaryCategory.ALL),
        [allEntries, query],
    );
    const newSignName = normalizeSignName(query);
    const selectedEntry = allEntries.find((entry) => entry.am === selected) ?? null;
    const counts = selected ? (progress[selected] ?? { mine: 0, total: 0 }) : null;
    const busy = phase !== "idle";

    const getToken = useCallback(() => parseSession(readRawSession())?.token ?? null, []);

    // Load how many recordings every sign has and the signs users created.
    useEffect(() => {
        if (!authenticated) return;
        const token = getToken();
        if (!token) return;
        let cancelled = false;
        void fetchRecordingProgress(token).then((value) => {
            if (!cancelled && value) setProgress(value);
        });
        void fetchCustomSigns(token).then((value) => {
            if (!cancelled && value) setCustomSigns(value);
        });
        return () => {
            cancelled = true;
        };
    }, [authenticated, getToken]);

    const clearTimers = useCallback(() => {
        if (countdownRef.current) clearInterval(countdownRef.current);
        if (limitRef.current) clearTimeout(limitRef.current);
        countdownRef.current = null;
        limitRef.current = null;
    }, []);

    useEffect(() => () => clearTimers(), [clearTimers]);

    // Frames arrive from the camera while recording; the handler never changes, so the
    // detection loop of the camera always calls the current one.
    const handleLandmarks = useCallback((frame: LandmarkFrame) => {
        if (capturingRef.current) framesRef.current.push(frame);
    }, []);

    const finish = useCallback(async () => {
        if (!capturingRef.current) return;
        capturingRef.current = false;
        clearTimers();
        const durationMs = Math.round(performance.now() - startedAtRef.current);
        const captured = framesRef.current;
        framesRef.current = [];
        if (!selected) {
            setPhase("idle");
            return;
        }

        const assessment = assessCapture(captured);
        if (durationMs < COLLECT_MIN_DURATION_MS || !assessment.ok) {
            setOutcome({
                kind: "rejected",
                reason: assessment.ok ? RecordingRejection.TOO_SHORT : assessment.reason,
            });
            setPhase("idle");
            return;
        }

        const token = getToken();
        if (!token) {
            setOutcome({ kind: "error" });
            setPhase("idle");
            return;
        }
        setPhase("saving");
        const result = await saveRecordingRequest(token, {
            gloss: selected,
            language: variant,
            durationMs: Math.min(durationMs, COLLECT_MAX_DURATION_MS * 2),
            frames: captured.map(toRecordingFrame),
        });
        if (result.status === "saved") {
            setProgress((prev) => ({ ...prev, [selected]: result.progress }));
            toast.success(t("collect.saved"));
        } else if (result.status === "rejected") {
            setOutcome({ kind: "rejected", reason: result.reason });
        } else {
            setOutcome({ kind: result.status });
        }
        setPhase("idle");
    }, [clearTimers, getToken, selected, t, variant]);

    useEffect(() => {
        finishRef.current = () => void finish();
    }, [finish]);

    const startRecording = () => {
        if (!selected || !consent || !cameraOn || busy) return;
        setOutcome(null);
        setSeconds(COLLECT_COUNTDOWN_SECONDS);
        setPhase("countdown");
        let left = COLLECT_COUNTDOWN_SECONDS;
        countdownRef.current = setInterval(() => {
            left -= 1;
            if (left > 0) {
                setSeconds(left);
                return;
            }
            if (countdownRef.current) clearInterval(countdownRef.current);
            countdownRef.current = null;
            framesRef.current = [];
            startedAtRef.current = performance.now();
            capturingRef.current = true;
            setPhase("recording");
            limitRef.current = setTimeout(() => finishRef.current(), COLLECT_MAX_DURATION_MS);
        }, 1000);
    };

    const cancelCountdown = () => {
        clearTimers();
        setPhase("idle");
    };

    const createSign = async () => {
        const token = getToken();
        if (!token || !newSignName || creating || busy) return;
        setCreating(true);
        const result = await createSignRequest(token, query);
        setCreating(false);
        if (result.status !== "ok") {
            toast.error(
                t(result.status === "invalid" ? "collect.createInvalid" : "collect.createError"),
            );
            return;
        }
        const { gloss } = result;
        if (result.custom) {
            setCustomSigns((prev) => (prev.includes(gloss) ? prev : [...prev, gloss]));
        }
        setSelected(gloss);
        setOutcome(null);
        setQuery("");
        toast.success(t(result.created ? "collect.signCreated" : "collect.signExists"));
    };

    const glosses = allEntries.map((entry) => entry.am);
    const pickNext = () => {
        const next = signsToRecord(progress, glosses)[0];
        if (next) {
            setSelected(next);
            setOutcome(null);
        }
    };
    const allDone = signsToRecord(progress, glosses).length === 0;

    if (authStatus === "loading") return null;

    if (!authenticated) {
        return (
            <Alert>
                <AlertDescription className="flex flex-wrap items-center gap-3">
                    {t("collect.loginRequired")}
                    <Button asChild size="sm">
                        <Link href={AppRoute.LOGIN}>{t("collect.login")}</Link>
                    </Button>
                </AlertDescription>
            </Alert>
        );
    }

    const percent = counts ? Math.min(100, (counts.total / COLLECT_MIN_RECORDINGS) * 100) : 0;
    const canRecord = !!selected && consent && cameraOn && !busy;

    return (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
            <Card>
                <CardHeader>
                    <CardTitle>{t("collect.pickSign")}</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-4">
                    <label className="flex items-start gap-2 text-sm">
                        <input
                            type="checkbox"
                            className="mt-1 size-4"
                            checked={consent}
                            onChange={(event) => setConsent(event.target.checked)}
                        />
                        <span>{t("collect.consent")}</span>
                    </label>

                    <div role="group" aria-label={t("collect.variantLabel")} className="flex gap-2">
                        {[Language.HY_AM, Language.HY_WM].map((code) => (
                            <Button
                                key={code}
                                size="sm"
                                variant={variant === code ? "default" : "outline"}
                                aria-pressed={variant === code}
                                onClick={() => setVariant(code)}
                            >
                                {code}
                            </Button>
                        ))}
                    </div>

                    <div className="relative">
                        <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
                        <Input
                            className="pl-9"
                            value={query}
                            maxLength={DICTIONARY_SEARCH_MAX_LENGTH}
                            placeholder={t("collect.searchPlaceholder")}
                            aria-label={t("collect.searchLabel")}
                            onChange={(event) => setQuery(event.target.value)}
                        />
                    </div>

                    <Button variant="outline" size="sm" onClick={pickNext} disabled={allDone}>
                        {allDone ? t("collect.allDone") : t("collect.nextSign")}
                    </Button>

                    <ul className="max-h-80 overflow-y-auto rounded-md border" role="listbox">
                        {entries.length === 0 && (
                            <li className="flex flex-col gap-2 p-3 text-sm text-muted-foreground">
                                <span>{t("collect.noResults")}</span>
                                <span>
                                    {newSignName
                                        ? t("collect.createHint", { name: newSignName })
                                        : t("collect.createInvalid", {
                                              max: COLLECT_CUSTOM_SIGN_MAX_LENGTH,
                                          })}
                                </span>
                                <Button
                                    type="button"
                                    size="sm"
                                    disabled={!newSignName || creating || busy}
                                    onClick={() => void createSign()}
                                >
                                    <Plus />
                                    {t("collect.createSign")}
                                </Button>
                            </li>
                        )}
                        {entries.map((entry) => {
                            const total = progress[entry.am]?.total ?? 0;
                            return (
                                <li
                                    key={entry.id}
                                    role="option"
                                    aria-selected={entry.am === selected}
                                >
                                    <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => {
                                            setSelected(entry.am);
                                            setOutcome(null);
                                        }}
                                        className={cn(
                                            "flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-accent disabled:opacity-60",
                                            entry.am === selected && "bg-accent font-medium",
                                        )}
                                    >
                                        <span className="flex items-center gap-2">
                                            {isComplete(total) ? (
                                                <CheckCircle2 className="size-4 text-emerald-600" />
                                            ) : (
                                                <Circle className="size-4 text-muted-foreground" />
                                            )}
                                            {entryText(entry, variant)}
                                        </span>
                                        <span
                                            className="text-xs text-muted-foreground"
                                            title={t("collect.recordingsCount", { count: total })}
                                        >
                                            {total}
                                        </span>
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                </CardContent>
            </Card>

            <div className="flex flex-col gap-4">
                <Card>
                    <CardHeader>
                        <CardTitle className="flex flex-wrap items-center justify-between gap-2">
                            <span>
                                {selectedEntry
                                    ? `${t("collect.selected")}: ${entryText(selectedEntry, variant)}`
                                    : t("collect.pickSign")}
                            </span>
                            {counts && (
                                <Badge variant={isComplete(counts.total) ? "default" : "secondary"}>
                                    {isComplete(counts.total)
                                        ? t("collect.complete")
                                        : t("collect.remaining", {
                                              count: remaining(counts.total),
                                          })}
                                </Badge>
                            )}
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-3">
                        {counts && (
                            <div className="flex flex-col gap-1">
                                <div
                                    role="progressbar"
                                    aria-valuemin={0}
                                    aria-valuemax={COLLECT_MIN_RECORDINGS}
                                    aria-valuenow={Math.min(counts.total, COLLECT_MIN_RECORDINGS)}
                                    className="h-2 overflow-hidden rounded-full bg-muted"
                                >
                                    <div
                                        className="h-full bg-primary transition-all"
                                        style={{ width: `${percent}%` }}
                                    />
                                </div>
                                <p className="text-xs text-muted-foreground">
                                    {t("collect.progress", {
                                        total: counts.total,
                                        min: COLLECT_MIN_RECORDINGS,
                                    })}{" "}
                                    · {t("collect.mine", { count: counts.mine })}
                                </p>
                            </div>
                        )}
                        <p className="text-sm text-muted-foreground">{t("collect.instructions")}</p>
                    </CardContent>
                </Card>

                <Card>
                    <CardContent className="flex flex-col gap-4 pt-6">
                        <div className="relative">
                            <CameraFeed
                                hideRecognitionControls
                                status={cameraOn ? ServerState.LISTENING : undefined}
                                onStreamReady={() => setCameraOn(true)}
                                onStreamStopped={() => {
                                    clearTimers();
                                    capturingRef.current = false;
                                    setCameraOn(false);
                                    setPhase("idle");
                                }}
                                onLandmarksDetected={handleLandmarks}
                            />
                            {phase === "countdown" && (
                                <div className="pointer-events-none absolute inset-x-0 top-1/4 text-center text-5xl font-bold text-white drop-shadow">
                                    {seconds}
                                </div>
                            )}
                        </div>

                        <div className="flex flex-wrap items-center gap-3">
                            {phase === "idle" || phase === "saving" ? (
                                <Button onClick={startRecording} disabled={!canRecord}>
                                    <Video />
                                    {phase === "saving" ? t("collect.saving") : t("collect.record")}
                                </Button>
                            ) : phase === "countdown" ? (
                                <Button variant="outline" onClick={cancelCountdown}>
                                    {t("collect.countdown", { seconds })}
                                </Button>
                            ) : (
                                <Button variant="destructive" onClick={() => finishRef.current()}>
                                    <Square />
                                    {t("collect.stop")}
                                </Button>
                            )}
                            {phase === "recording" && (
                                <Badge className="bg-red-600 text-white">
                                    {t("collect.recording")}
                                </Badge>
                            )}
                            {!consent && (
                                <span className="text-sm text-muted-foreground">
                                    {t("collect.consentRequired")}
                                </span>
                            )}
                            {consent && !cameraOn && (
                                <span className="text-sm text-muted-foreground">
                                    {t("collect.needCamera")}
                                </span>
                            )}
                        </div>

                        {outcome && (
                            <Alert variant="destructive">
                                <AlertTitle>{t("collect.rejectedTitle")}</AlertTitle>
                                <AlertDescription>
                                    {outcome.kind === "rejected" && outcome.reason
                                        ? t(`collect.rejected.${outcome.reason}`)
                                        : t("collect.error")}{" "}
                                    {outcome.kind === "rejected" && t("collect.tryAgain")}
                                </AlertDescription>
                            </Alert>
                        )}
                    </CardContent>
                </Card>
            </div>
        </div>
    );
}
