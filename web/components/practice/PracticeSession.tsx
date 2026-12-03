"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
    Award,
    CheckCircle2,
    Eye,
    EyeOff,
    Flame,
    RotateCcw,
    SkipForward,
    TriangleAlert,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/components/AuthProvider";
import CameraFeed from "@/components/CameraFeed";
import SkeletonPlayer from "@/components/dictionary/SkeletonPlayer";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { parseSession, readRawSession } from "@/lib/authStorage";
import {
    AppRoute,
    ConnectionState,
    DictionaryCategory,
    PRACTICE_AUTO_ADVANCE_MS,
    PRACTICE_DECK_SIZE,
    PracticeDifficulty,
    ServerState,
} from "@/lib/constants";
import { DICTIONARY_CATEGORIES, entryText } from "@/lib/dictionary";
import { type AnimationResult, fetchAnimation } from "@/lib/dictionaryClient";
import { normalizeLanguage } from "@/lib/language";
import {
    buildPracticeDeck,
    computePracticeSummary,
    evaluatePracticeAttempt,
    type PracticePrompt,
    promptText,
} from "@/lib/practice";
import { fetchPracticeStats, recordPracticeAttemptRequest } from "@/lib/practiceClient";
import type {
    LifecyclePhase,
    PracticeStats,
    ServerLifecycleMessage,
    ServerState as ServerStateType,
} from "@/lib/types";
import type { LandmarkFrame } from "@/lib/useHolisticLandmarks";
import { useRecognitionSocket } from "@/lib/useRecognitionSocket";
import { cn } from "@/lib/utils";

interface AttemptFeedback {
    outcome: "pass" | "retry";
    recognizedText: string;
    confidence: number | null;
}

function formatPercent(confidence: number | null): string {
    return confidence === null ? "—" : `${Math.round(confidence * 100)}%`;
}

export default function PracticeSession() {
    const { t, i18n } = useTranslation();
    const language = normalizeLanguage(i18n.language);
    const { status: authStatus } = useAuth();

    const [difficulty, setDifficulty] = useState<PracticeDifficulty>(PracticeDifficulty.WORDS);
    const [category, setCategory] = useState<DictionaryCategory>(DictionaryCategory.ALL);
    const [deck, setDeck] = useState<PracticePrompt[]>(() =>
        buildPracticeDeck(PracticeDifficulty.WORDS, DictionaryCategory.ALL, PRACTICE_DECK_SIZE),
    );
    const [promptIndex, setPromptIndex] = useState(0);
    const [stepIndex, setStepIndex] = useState(0);
    const [sessionFinished, setSessionFinished] = useState(false);

    const [passedCount, setPassedCount] = useState(0);
    const [attempts, setAttempts] = useState(0);
    const [streak, setStreak] = useState(0);
    const [bestStreak, setBestStreak] = useState(0);
    const [feedback, setFeedback] = useState<AttemptFeedback | null>(null);

    const [showHint, setShowHint] = useState(false);
    const [hintResult, setHintResult] = useState<Record<string, AnimationResult>>({});

    const [serverState, setServerState] = useState<ServerStateType>(ServerState.IDLE);
    const [lifecyclePhase, setLifecyclePhase] = useState<LifecyclePhase>("idle");
    const [socketError, setSocketError] = useState<string | null>(null);
    const [persistedStats, setPersistedStats] = useState<PracticeStats | null>(null);

    const autoAdvanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const currentPrompt = deck[promptIndex] ?? null;
    const activeEntry = currentPrompt?.entries[stepIndex] ?? currentPrompt?.entries[0] ?? null;

    // Load persisted PostgreSQL practice stats when signed in.
    useEffect(() => {
        if (authStatus !== "authenticated") return;
        const auth = parseSession(readRawSession());
        if (!auth?.token) return;
        let cancelled = false;
        void fetchPracticeStats(auth.token).then((stats) => {
            if (!cancelled && stats) setPersistedStats(stats);
        });
        return () => {
            cancelled = true;
        };
    }, [authStatus]);

    const visiblePersistedStats = authStatus === "authenticated" ? persistedStats : null;

    // Fetch skeleton animation only when the user opens the hint for the active sign.
    useEffect(() => {
        if (!showHint || !activeEntry) return;
        const entryId = activeEntry.id;
        if (hintResult[entryId]) return;
        const controller = new AbortController();
        void fetchAnimation(entryId, undefined, controller.signal).then((value) => {
            if (!controller.signal.aborted) {
                setHintResult((prev) => ({ ...prev, [entryId]: value }));
            }
        });
        return () => controller.abort();
    }, [showHint, activeEntry, hintResult]);

    const clearAutoAdvance = useCallback(() => {
        if (autoAdvanceTimerRef.current) {
            clearTimeout(autoAdvanceTimerRef.current);
            autoAdvanceTimerRef.current = null;
        }
    }, []);

    useEffect(() => () => clearAutoAdvance(), [clearAutoAdvance]);

    const advancePrompt = useCallback(() => {
        clearAutoAdvance();
        setFeedback(null);
        setShowHint(false);
        setStepIndex(0);
        setPromptIndex((prev) => {
            if (prev + 1 >= deck.length) {
                setSessionFinished(true);
                return prev;
            }
            return prev + 1;
        });
    }, [clearAutoAdvance, deck.length]);

    const restartRound = useCallback(
        (
            nextDifficulty: PracticeDifficulty = difficulty,
            nextCategory: DictionaryCategory = category,
        ) => {
            clearAutoAdvance();
            setDeck(buildPracticeDeck(nextDifficulty, nextCategory, PRACTICE_DECK_SIZE));
            setPromptIndex(0);
            setStepIndex(0);
            setSessionFinished(false);
            setPassedCount(0);
            setAttempts(0);
            setStreak(0);
            setBestStreak(0);
            setFeedback(null);
            setShowHint(false);
        },
        [clearAutoAdvance, difficulty, category],
    );

    const handleSelectDifficulty = (next: PracticeDifficulty) => {
        setDifficulty(next);
        restartRound(next, category);
    };

    const handleSelectCategory = (next: DictionaryCategory) => {
        setCategory(next);
        restartRound(difficulty, next);
    };

    const persistAttempt = useCallback((passed: boolean) => {
        const auth = parseSession(readRawSession());
        if (!auth?.token) return;
        void recordPracticeAttemptRequest(auth.token, passed).then((updated) => {
            if (updated) setPersistedStats(updated);
        });
    }, []);

    // Refs let stable WebSocket callbacks read the latest prompt and step.
    const evalStateRef = useRef({ currentPrompt, activeEntry, stepIndex, sessionFinished });
    useEffect(() => {
        evalStateRef.current = { currentPrompt, activeEntry, stepIndex, sessionFinished };
    }, [currentPrompt, activeEntry, stepIndex, sessionFinished]);

    const handleCaption = useCallback(
        (_text: string, gloss: string[], confidence: number) => {
            const {
                currentPrompt: prompt,
                activeEntry: target,
                stepIndex: step,
                sessionFinished: done,
            } = evalStateRef.current;
            if (done || !prompt || !target) return;

            const result = evaluatePracticeAttempt({
                expectedEntry: target,
                recognizedGlosses: gloss,
                confidence,
            });

            setAttempts((prev) => prev + 1);
            setFeedback({
                outcome: result.outcome,
                recognizedText: result.recognizedText,
                confidence: result.confidence,
            });

            if (result.outcome === "pass") {
                const isLastStep = step + 1 >= prompt.entries.length;
                if (isLastStep) {
                    setPassedCount((prev) => prev + 1);
                    setStreak((prev) => {
                        const next = prev + 1;
                        setBestStreak((best) => Math.max(best, next));
                        return next;
                    });
                    persistAttempt(true);
                    clearAutoAdvance();
                    autoAdvanceTimerRef.current = setTimeout(() => {
                        advancePrompt();
                    }, PRACTICE_AUTO_ADVANCE_MS);
                } else {
                    setStepIndex(step + 1);
                    setShowHint(false);
                }
            } else {
                setStreak(0);
                persistAttempt(false);
            }
        },
        [advancePrompt, clearAutoAdvance, persistAttempt],
    );

    const handleUnrecognized = useCallback(() => {
        if (evalStateRef.current.sessionFinished) return;
        setAttempts((prev) => prev + 1);
        setStreak(0);
        setFeedback({ outcome: "retry", recognizedText: "", confidence: null });
        persistAttempt(false);
    }, [persistAttempt]);

    const handleLifecycle = useCallback((msg: ServerLifecycleMessage) => {
        setLifecyclePhase(msg.phase);
    }, []);

    const handleServerState = useCallback((next: ServerStateType) => {
        setServerState(next);
        if (next === ServerState.LISTENING) setSocketError(null);
    }, []);

    const handleSocketError = useCallback((message: string) => {
        setSocketError(message);
    }, []);

    const { connect, disconnect, send, connectionState } = useRecognitionSocket({
        onCaption: handleCaption,
        onUnrecognized: handleUnrecognized,
        onServerState: handleServerState,
        onLifecycle: handleLifecycle,
        onError: handleSocketError,
    });

    const cameraStatus =
        connectionState === ConnectionState.OPEN || serverState === ServerState.ERROR
            ? serverState
            : ServerState.IDLE;

    const handleStreamReady = useCallback(() => {
        setSocketError(null);
        connect();
    }, [connect]);

    const handleStreamStopped = useCallback(() => {
        disconnect();
        setServerState(ServerState.IDLE);
        setLifecyclePhase("idle");
    }, [disconnect]);

    const handleLandmarksDetected = useCallback(
        (frame: LandmarkFrame) => {
            send({
                type: "landmarks",
                timestamp: frame.timestamp,
                leftHand: frame.leftHand,
                rightHand: frame.rightHand,
                face: frame.face,
                pose: frame.pose,
                multiplePeople: frame.multiplePeople,
                extraneousHands: frame.extraneousHands,
                poorIllumination: frame.poorIllumination,
            });
        },
        [send],
    );

    const handleFinalize = useCallback(() => send({ type: "finalize" }), [send]);
    const handleRepeat = useCallback(() => send({ type: "repeat" }), [send]);
    const handleRestart = useCallback(() => send({ type: "restart" }), [send]);

    const summary = useMemo(
        () =>
            computePracticeSummary({
                totalPrompts: deck.length,
                passedCount,
                attempts,
                bestStreak,
            }),
        [deck.length, passedCount, attempts, bestStreak],
    );

    const activeHint = activeEntry ? hintResult[activeEntry.id] : undefined;

    return (
        <div className="flex flex-col gap-6">
            {/* Mode & Category Controls */}
            <div className="flex flex-col gap-3 rounded-xl border bg-card p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div
                        className="flex flex-wrap items-center gap-2"
                        role="group"
                        aria-label={t("practice.difficultyLabel")}
                    >
                        <Button
                            type="button"
                            size="sm"
                            variant={
                                difficulty === PracticeDifficulty.WORDS ? "default" : "outline"
                            }
                            aria-pressed={difficulty === PracticeDifficulty.WORDS}
                            onClick={() => handleSelectDifficulty(PracticeDifficulty.WORDS)}
                        >
                            {t("practice.difficulty.words")}
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant={
                                difficulty === PracticeDifficulty.PHRASES ? "default" : "outline"
                            }
                            aria-pressed={difficulty === PracticeDifficulty.PHRASES}
                            onClick={() => handleSelectDifficulty(PracticeDifficulty.PHRASES)}
                        >
                            {t("practice.difficulty.phrases")}
                        </Button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        {visiblePersistedStats && (
                            <Badge variant="secondary" className="gap-1.5">
                                <Award className="size-3.5" />
                                {t("practice.savedStats", {
                                    correct: visiblePersistedStats.totalCorrect,
                                    total: visiblePersistedStats.totalPracticed,
                                    best: visiblePersistedStats.bestStreak,
                                })}
                            </Badge>
                        )}
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => restartRound()}
                        >
                            <RotateCcw className="size-4" />
                            {t("practice.newRound")}
                        </Button>
                    </div>
                </div>

                <div
                    className="flex flex-wrap gap-1.5"
                    role="group"
                    aria-label={t("dictionary.categoryLabel")}
                >
                    {DICTIONARY_CATEGORIES.map((value) => (
                        <Button
                            key={value}
                            type="button"
                            size="sm"
                            variant={category === value ? "secondary" : "ghost"}
                            aria-pressed={category === value}
                            onClick={() => handleSelectCategory(value)}
                        >
                            {t(`dictionary.categories.${value}`)}
                        </Button>
                    ))}
                </div>
            </div>

            {/* Session Progress & Score Bar */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg border bg-card px-4 py-2.5">
                    <p className="text-xs text-muted-foreground">{t("practice.stats.prompt")}</p>
                    <p className="text-lg font-semibold">
                        {Math.min(promptIndex + 1, deck.length)} / {deck.length}
                    </p>
                </div>
                <div className="rounded-lg border bg-card px-4 py-2.5">
                    <p className="text-xs text-muted-foreground">{t("practice.stats.score")}</p>
                    <p className="text-lg font-semibold">
                        {passedCount} / {attempts}
                    </p>
                </div>
                <div className="rounded-lg border bg-card px-4 py-2.5">
                    <p className="text-xs text-muted-foreground">{t("practice.stats.accuracy")}</p>
                    <p className="text-lg font-semibold">{summary.accuracyPercent}%</p>
                </div>
                <div className="rounded-lg border bg-card px-4 py-2.5">
                    <p className="text-xs text-muted-foreground">{t("practice.stats.streak")}</p>
                    <p className="flex items-center gap-1 text-lg font-semibold">
                        <Flame className="size-4 text-amber-500" />
                        {streak}
                    </p>
                </div>
            </div>

            {connectionState === ConnectionState.RECONNECTING && (
                <Alert variant="warning" role="status">
                    <TriangleAlert />
                    <AlertDescription>{t("connection.reconnecting")}</AlertDescription>
                </Alert>
            )}

            {socketError && (
                <Alert variant="destructive">
                    <TriangleAlert />
                    <AlertDescription>{socketError}</AlertDescription>
                </Alert>
            )}

            {sessionFinished ? (
                <Card data-testid="practice-summary">
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2">
                            <Award className="size-5 text-primary" />
                            {t("practice.summary.title")}
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-4">
                        <p className="text-sm text-muted-foreground">
                            {t("practice.summary.subtitle")}
                        </p>
                        <div className="grid gap-3 sm:grid-cols-3">
                            <div className="rounded-lg border bg-muted/40 p-3">
                                <p className="text-xs text-muted-foreground">
                                    {t("practice.summary.passed")}
                                </p>
                                <p className="text-xl font-semibold">
                                    {summary.passedCount} / {summary.totalPrompts}
                                </p>
                            </div>
                            <div className="rounded-lg border bg-muted/40 p-3">
                                <p className="text-xs text-muted-foreground">
                                    {t("practice.stats.accuracy")}
                                </p>
                                <p className="text-xl font-semibold">{summary.accuracyPercent}%</p>
                            </div>
                            <div className="rounded-lg border bg-muted/40 p-3">
                                <p className="text-xs text-muted-foreground">
                                    {t("practice.summary.bestStreak")}
                                </p>
                                <p className="text-xl font-semibold">{summary.bestStreak}</p>
                            </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                            <Button type="button" onClick={() => restartRound()}>
                                <RotateCcw className="size-4" />
                                {t("practice.playAgain")}
                            </Button>
                            <Button asChild variant="outline">
                                <Link href={AppRoute.DICTIONARY}>
                                    {t("practice.browseDictionary")}
                                </Link>
                            </Button>
                        </div>
                    </CardContent>
                </Card>
            ) : (
                <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                    <Card>
                        <CardHeader>
                            <CardTitle>{t("home.cameraTitle")}</CardTitle>
                        </CardHeader>
                        <CardContent>
                            <CameraFeed
                                status={cameraStatus}
                                lifecyclePhase={lifecyclePhase}
                                onStreamReady={handleStreamReady}
                                onStreamStopped={handleStreamStopped}
                                onLandmarksDetected={handleLandmarksDetected}
                                onFinalize={handleFinalize}
                                onRepeat={handleRepeat}
                                onRestart={handleRestart}
                            />
                        </CardContent>
                    </Card>

                    <Card>
                        <CardHeader>
                            <div className="flex items-center justify-between gap-2">
                                <CardTitle>{t("practice.promptTitle")}</CardTitle>
                                <Badge variant="outline">
                                    {t(`practice.difficulty.${difficulty}`)}
                                </Badge>
                            </div>
                        </CardHeader>
                        <CardContent className="flex flex-col gap-4">
                            {currentPrompt && (
                                <>
                                    <div className="rounded-lg border bg-muted/40 p-4 text-center">
                                        <p className="text-xs text-muted-foreground">
                                            {t("practice.performPrompt")}
                                        </p>
                                        <p
                                            lang={language}
                                            className="mt-1 text-2xl font-bold tracking-tight"
                                            data-testid="practice-target"
                                        >
                                            {promptText(currentPrompt, language)}
                                        </p>

                                        <div className="mt-3 flex flex-wrap justify-center gap-1.5">
                                            {currentPrompt.entries.map((entry, idx) => {
                                                const done = idx < stepIndex;
                                                const active = idx === stepIndex;
                                                return (
                                                    <Badge
                                                        key={`${entry.id}-${idx}`}
                                                        variant={
                                                            done
                                                                ? "success"
                                                                : active
                                                                  ? "default"
                                                                  : "secondary"
                                                        }
                                                        className={cn(
                                                            active && "ring-2 ring-primary/30",
                                                        )}
                                                    >
                                                        {done && "✓ "}
                                                        {entryText(entry, language)}
                                                    </Badge>
                                                );
                                            })}
                                        </div>
                                    </div>

                                    {feedback && (
                                        <Alert
                                            variant={
                                                feedback.outcome === "pass" ? "default" : "warning"
                                            }
                                            className={
                                                feedback.outcome === "pass"
                                                    ? "border-success/60 bg-success/10 [&>svg]:text-success"
                                                    : undefined
                                            }
                                            role="status"
                                            data-testid="practice-feedback"
                                        >
                                            {feedback.outcome === "pass" ? (
                                                <CheckCircle2 />
                                            ) : (
                                                <TriangleAlert />
                                            )}
                                            <AlertDescription className="flex flex-col gap-1">
                                                <span className="font-medium">
                                                    {feedback.outcome === "pass"
                                                        ? t("practice.feedback.pass", {
                                                              confidence: formatPercent(
                                                                  feedback.confidence,
                                                              ),
                                                          })
                                                        : feedback.recognizedText
                                                          ? t("practice.feedback.retryWithGloss", {
                                                                gloss: feedback.recognizedText,
                                                                confidence: formatPercent(
                                                                    feedback.confidence,
                                                                ),
                                                            })
                                                          : t("practice.feedback.unrecognized")}
                                                </span>
                                            </AlertDescription>
                                        </Alert>
                                    )}

                                    <div className="flex flex-wrap gap-2">
                                        <Button
                                            type="button"
                                            variant="outline"
                                            size="sm"
                                            onClick={() => setShowHint((v) => !v)}
                                        >
                                            {showHint ? (
                                                <>
                                                    <EyeOff className="size-4" />
                                                    {t("practice.hideHint")}
                                                </>
                                            ) : (
                                                <>
                                                    <Eye className="size-4" />
                                                    {t("practice.showHint")}
                                                </>
                                            )}
                                        </Button>

                                        <Button
                                            type="button"
                                            variant="secondary"
                                            size="sm"
                                            onClick={advancePrompt}
                                        >
                                            <SkipForward className="size-4" />
                                            {promptIndex + 1 >= deck.length
                                                ? t("practice.finish")
                                                : t("practice.nextPrompt")}
                                        </Button>
                                    </div>

                                    {showHint && activeEntry && (
                                        <div className="flex flex-col gap-3 rounded-lg border bg-muted/20 p-3">
                                            <div className="flex items-center justify-between gap-2">
                                                <p className="text-sm font-medium">
                                                    {t("practice.hintFor", {
                                                        gloss: entryText(activeEntry, language),
                                                    })}
                                                </p>
                                                <Link
                                                    href={AppRoute.DICTIONARY}
                                                    className="text-xs text-primary underline-offset-4 hover:underline"
                                                >
                                                    {t("practice.openDictionary")}
                                                </Link>
                                            </div>

                                            {!activeHint && (
                                                <Skeleton
                                                    className="aspect-square w-full"
                                                    aria-label={t("dictionary.loading")}
                                                />
                                            )}

                                            {activeHint?.status === "ready" && (
                                                <SkeletonPlayer
                                                    key={activeHint.animation.id}
                                                    animation={activeHint.animation}
                                                    label={entryText(activeEntry, language)}
                                                />
                                            )}

                                            {activeHint?.status === "missing" && (
                                                <Alert>
                                                    <AlertDescription>
                                                        {t("dictionary.notAvailable")}
                                                    </AlertDescription>
                                                </Alert>
                                            )}

                                            {activeHint?.status === "error" && (
                                                <Alert variant="destructive">
                                                    <AlertDescription>
                                                        {t("dictionary.loadError")}
                                                    </AlertDescription>
                                                </Alert>
                                            )}
                                        </div>
                                    )}
                                </>
                            )}
                        </CardContent>
                    </Card>
                </div>
            )}
        </div>
    );
}
