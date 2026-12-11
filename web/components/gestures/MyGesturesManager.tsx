"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, FlaskConical, Hand, Pencil, Plus, Square, Trash2, Video, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useAuth } from "@/components/AuthProvider";
import CameraFeed from "@/components/CameraFeed";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { parseSession, readRawSession } from "@/lib/authStorage";
import { assessCapture, toRecordingFrame } from "@/lib/collection";
import {
    AppRoute,
    COLLECT_COUNTDOWN_SECONDS,
    COLLECT_MAX_DURATION_MS,
    COLLECT_MIN_DURATION_MS,
    CUSTOM_GESTURE_LABEL_MAX_LENGTH,
    CUSTOM_GESTURE_MAX_SAMPLES,
    CUSTOM_GESTURE_MIN_SAMPLES,
    Language,
    ServerState,
} from "@/lib/constants";
import {
    createCustomGestureRequest,
    deleteCustomGestureRequest,
    fetchCustomGestures,
    renameCustomGestureRequest,
    testCustomGestureRequest,
} from "@/lib/customGesturesClient";
import { normalizeLanguage } from "@/lib/language";
import type { CustomGestureItem, CustomGestureSampleFrame } from "@/lib/types";
import type { LandmarkFrame } from "@/lib/useHolisticLandmarks";

type Phase = "idle" | "countdown" | "recording" | "saving" | "testing";

export default function MyGesturesManager() {
    const { t, i18n } = useTranslation();
    const { status: authStatus } = useAuth();

    const [gestures, setGestures] = useState<CustomGestureItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [label, setLabel] = useState("");
    const [variant, setVariant] = useState<Language>(() => normalizeLanguage(i18n.language));
    const [samples, setSamples] = useState<CustomGestureSampleFrame[][]>([]);

    const [phase, setPhase] = useState<Phase>("idle");
    const [mode, setMode] = useState<"sample" | "test">("sample");
    const [seconds, setSeconds] = useState(COLLECT_COUNTDOWN_SECONDS);
    const [cameraOn, setCameraOn] = useState(false);
    const [captureError, setCaptureError] = useState<string | null>(null);
    const [testResult, setTestResult] = useState<{
        matched: boolean;
        label: string | null;
        confidence: number;
    } | null>(null);

    const [editingId, setEditingId] = useState<string | null>(null);
    const [editDraft, setEditDraft] = useState("");

    const capturingRef = useRef(false);
    const framesRef = useRef<LandmarkFrame[]>([]);
    const startedAtRef = useRef(0);
    const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const limitRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const finishRef = useRef<() => void>(() => {});
    const modeRef = useRef<"sample" | "test">("sample");

    const authenticated = authStatus === "authenticated";
    const getToken = useCallback(() => parseSession(readRawSession())?.token ?? null, []);

    const clearTimers = useCallback(() => {
        if (countdownRef.current) clearInterval(countdownRef.current);
        if (limitRef.current) clearTimeout(limitRef.current);
        countdownRef.current = null;
        limitRef.current = null;
    }, []);

    useEffect(() => () => clearTimers(), [clearTimers]);

    useEffect(() => {
        if (!authenticated) return;
        const token = getToken();
        if (!token) return;
        let cancelled = false;
        void fetchCustomGestures(token).then((items) => {
            if (!cancelled) {
                if (items) setGestures(items);
                setLoading(false);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [authenticated, getToken]);

    const handleLandmarks = useCallback((frame: LandmarkFrame) => {
        if (capturingRef.current) framesRef.current.push(frame);
    }, []);

    const finishCapture = useCallback(async () => {
        if (!capturingRef.current) return;
        capturingRef.current = false;
        clearTimers();
        const durationMs = Math.round(performance.now() - startedAtRef.current);
        const captured = framesRef.current;
        framesRef.current = [];

        const assessment = assessCapture(captured);
        if (durationMs < COLLECT_MIN_DURATION_MS || !assessment.ok) {
            const reason = assessment.ok ? "tooShort" : assessment.reason;
            setCaptureError(t(`collect.rejected.${reason}`));
            setPhase("idle");
            return;
        }

        const compact = captured.map(toRecordingFrame);
        if (modeRef.current === "test") {
            setPhase("testing");
            const res = await testCustomGestureRequest(compact, gestures);
            if (res) {
                setTestResult(res);
            } else {
                toast.error(t("gestures.testError"));
            }
            setPhase("idle");
            return;
        }

        setSamples((prev) => [...prev, compact].slice(0, CUSTOM_GESTURE_MAX_SAMPLES));
        setCaptureError(null);
        setPhase("idle");
    }, [clearTimers, gestures, t]);

    useEffect(() => {
        finishRef.current = () => void finishCapture();
    }, [finishCapture]);

    const beginCountdown = (nextMode: "sample" | "test") => {
        if (!cameraOn || phase !== "idle") return;
        if (nextMode === "sample" && samples.length >= CUSTOM_GESTURE_MAX_SAMPLES) return;
        if (nextMode === "test" && gestures.length === 0) return;

        modeRef.current = nextMode;
        setMode(nextMode);
        setCaptureError(null);
        if (nextMode === "test") setTestResult(null);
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

    const handleSaveGesture = async () => {
        const token = getToken();
        const trimmed = label.trim();
        if (!token || !trimmed || samples.length < CUSTOM_GESTURE_MIN_SAMPLES) return;

        setPhase("saving");
        const res = await createCustomGestureRequest(token, {
            label: trimmed,
            language: variant,
            samples,
        });
        setPhase("idle");

        if (res.status === "created") {
            setGestures((prev) => [res.gesture, ...prev]);
            setLabel("");
            setSamples([]);
            toast.success(t("gestures.created"));
        } else if (res.status === "duplicate") {
            toast.error(t("gestures.duplicate"));
        } else {
            toast.error(t("gestures.saveError"));
        }
    };

    const handleRename = async (id: string) => {
        const token = getToken();
        const trimmed = editDraft.trim();
        if (!token || !trimmed) return;
        const res = await renameCustomGestureRequest(token, id, trimmed);
        if (res.status === "updated") {
            setGestures((prev) => prev.map((g) => (g.id === id ? res.gesture : g)));
            setEditingId(null);
            toast.success(t("gestures.renamed"));
        } else if (res.status === "duplicate") {
            toast.error(t("gestures.duplicate"));
        } else {
            toast.error(t("gestures.saveError"));
        }
    };

    const handleDelete = async (id: string) => {
        const token = getToken();
        if (!token) return;
        const ok = await deleteCustomGestureRequest(token, id);
        if (ok) {
            setGestures((prev) => prev.filter((g) => g.id !== id));
            toast.success(t("gestures.deleted"));
        } else {
            toast.error(t("gestures.deleteError"));
        }
    };

    if (authStatus === "loading") return null;

    if (!authenticated) {
        return (
            <Alert>
                <AlertDescription className="flex flex-wrap items-center gap-3">
                    {t("gestures.loginRequired")}
                    <Button asChild size="sm">
                        <Link href={AppRoute.LOGIN}>{t("nav.login")}</Link>
                    </Button>
                </AlertDescription>
            </Alert>
        );
    }

    const busy = phase !== "idle";

    return (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <Card>
                <CardHeader>
                    <CardTitle>{t("gestures.recordTitle")}</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-4">
                    <div className="flex flex-wrap items-center gap-3">
                        <Input
                            value={label}
                            onChange={(e) => setLabel(e.target.value)}
                            maxLength={CUSTOM_GESTURE_LABEL_MAX_LENGTH}
                            placeholder={t("gestures.labelPlaceholder")}
                            aria-label={t("gestures.labelField")}
                            className="flex-1"
                            disabled={busy}
                        />
                        <div
                            className="flex gap-1.5"
                            role="group"
                            aria-label={t("collect.variantLabel")}
                        >
                            {[Language.HY_WM, Language.HY_AM].map((code) => (
                                <Button
                                    key={code}
                                    type="button"
                                    size="sm"
                                    variant={variant === code ? "default" : "outline"}
                                    onClick={() => setVariant(code)}
                                    disabled={busy}
                                >
                                    {code}
                                </Button>
                            ))}
                        </div>
                    </div>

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

                    <div className="flex flex-wrap items-center gap-2">
                        {phase === "recording" ? (
                            <Button
                                type="button"
                                variant="destructive"
                                onClick={() => finishRef.current()}
                            >
                                <Square className="size-4" />
                                {t("collect.stop")}
                            </Button>
                        ) : (
                            <>
                                <Button
                                    type="button"
                                    onClick={() => beginCountdown("sample")}
                                    disabled={
                                        !cameraOn ||
                                        busy ||
                                        samples.length >= CUSTOM_GESTURE_MAX_SAMPLES
                                    }
                                >
                                    <Video className="size-4" />
                                    {t("gestures.recordSample", {
                                        current: samples.length,
                                        min: CUSTOM_GESTURE_MIN_SAMPLES,
                                        max: CUSTOM_GESTURE_MAX_SAMPLES,
                                    })}
                                </Button>
                                <Button
                                    type="button"
                                    variant="secondary"
                                    onClick={() => beginCountdown("test")}
                                    disabled={!cameraOn || busy || gestures.length === 0}
                                >
                                    <FlaskConical className="size-4" />
                                    {phase === "testing"
                                        ? t("gestures.testing")
                                        : t("gestures.testButton")}
                                </Button>
                            </>
                        )}

                        {samples.length > 0 && (
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => setSamples([])}
                                disabled={busy}
                            >
                                {t("gestures.clearSamples")}
                            </Button>
                        )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/30 px-4 py-3">
                        <span className="text-sm text-muted-foreground">
                            {t("gestures.samplesProgress", {
                                count: samples.length,
                                min: CUSTOM_GESTURE_MIN_SAMPLES,
                                max: CUSTOM_GESTURE_MAX_SAMPLES,
                            })}
                        </span>
                        <Button
                            type="button"
                            size="sm"
                            onClick={() => void handleSaveGesture()}
                            disabled={
                                busy || !label.trim() || samples.length < CUSTOM_GESTURE_MIN_SAMPLES
                            }
                        >
                            <Plus className="size-4" />
                            {phase === "saving" ? t("collect.saving") : t("gestures.save")}
                        </Button>
                    </div>

                    {captureError && (
                        <Alert variant="destructive">
                            <AlertDescription>{captureError}</AlertDescription>
                        </Alert>
                    )}

                    {mode === "test" && testResult && (
                        <Alert>
                            <AlertDescription>
                                {testResult.matched && testResult.label
                                    ? t("gestures.testMatched", {
                                          label: testResult.label,
                                          confidence: Math.round(testResult.confidence * 100),
                                      })
                                    : t("gestures.testNoMatch")}
                            </AlertDescription>
                        </Alert>
                    )}
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle>{t("gestures.listTitle")}</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                    {loading ? (
                        <p className="text-sm text-muted-foreground">{t("gestures.loading")}</p>
                    ) : gestures.length === 0 ? (
                        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                            {t("gestures.empty")}
                        </p>
                    ) : (
                        <ul className="flex flex-col gap-2">
                            {gestures.map((g) => (
                                <li
                                    key={g.id}
                                    className="flex items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3 py-2.5"
                                >
                                    <div className="min-w-0 flex-1">
                                        {editingId === g.id ? (
                                            <div className="flex items-center gap-1.5">
                                                <Input
                                                    value={editDraft}
                                                    onChange={(e) => setEditDraft(e.target.value)}
                                                    maxLength={CUSTOM_GESTURE_LABEL_MAX_LENGTH}
                                                    className="h-8"
                                                />
                                                <Button
                                                    type="button"
                                                    size="icon"
                                                    variant="ghost"
                                                    className="size-8"
                                                    onClick={() => void handleRename(g.id)}
                                                    aria-label={t("history.save")}
                                                >
                                                    <Check className="size-4" />
                                                </Button>
                                                <Button
                                                    type="button"
                                                    size="icon"
                                                    variant="ghost"
                                                    className="size-8"
                                                    onClick={() => setEditingId(null)}
                                                    aria-label={t("history.cancel")}
                                                >
                                                    <X className="size-4" />
                                                </Button>
                                            </div>
                                        ) : (
                                            <div className="flex flex-col gap-1">
                                                <span
                                                    lang={g.language}
                                                    className="flex items-center gap-1.5 font-medium"
                                                >
                                                    <Hand className="size-3.5 text-primary" />
                                                    {g.label}
                                                </span>
                                                <div className="flex flex-wrap gap-1.5">
                                                    <Badge
                                                        variant="outline"
                                                        className="text-[10px]"
                                                    >
                                                        {g.language}
                                                    </Badge>
                                                    <Badge
                                                        variant="secondary"
                                                        className="text-[10px]"
                                                    >
                                                        {t("gestures.sampleCount", {
                                                            count: g.sampleCount,
                                                        })}
                                                    </Badge>
                                                </div>
                                            </div>
                                        )}
                                    </div>

                                    {editingId !== g.id && (
                                        <div className="flex shrink-0 items-center gap-1">
                                            <Button
                                                type="button"
                                                size="icon"
                                                variant="ghost"
                                                className="size-8"
                                                onClick={() => {
                                                    setEditingId(g.id);
                                                    setEditDraft(g.label);
                                                }}
                                                aria-label={t("history.edit")}
                                            >
                                                <Pencil className="size-4" />
                                            </Button>
                                            <Button
                                                type="button"
                                                size="icon"
                                                variant="ghost"
                                                className="size-8 text-destructive"
                                                onClick={() => void handleDelete(g.id)}
                                                aria-label={t("history.delete")}
                                            >
                                                <Trash2 className="size-4" />
                                            </Button>
                                        </div>
                                    )}
                                </li>
                            ))}
                        </ul>
                    )}
                </CardContent>
            </Card>
        </div>
    );
}
