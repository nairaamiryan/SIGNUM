"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { TriangleAlert, Volume2, VolumeX } from "lucide-react";
import { useTranslation } from "react-i18next";
import CameraFeed from "@/components/CameraFeed";
import { useAuth } from "@/components/AuthProvider";
import CaptionDisplay from "@/components/CaptionDisplay";
import type { CaptionEntry } from "@/lib/captionFeed";
import SaveCaption from "@/components/SaveCaption";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { parseSession, readRawSession } from "@/lib/authStorage";
import { createRecognitionSession, endRecognitionSession } from "@/lib/sessionClient";
import { useCaptionFeed } from "@/lib/useCaptionFeed";
import { useCaptionSaving } from "@/lib/useCaptionSaving";
import { useRecognitionSocket } from "@/lib/useRecognitionSocket";
import { useTtsPlayback } from "@/lib/useTtsPlayback";
import { AppRoute, ConnectionState, ServerState } from "@/lib/constants";
import FeedbackAction from "@/components/feedback/FeedbackAction";
import { rememberFrame, sliceSequence, type TimedFrame, toTimedFrame } from "@/lib/feedback";
import type { LandmarkFrame } from "@/lib/useHolisticLandmarks";

export default function Home() {
    const { t } = useTranslation();

    // Partial results, completed sentences, confidence, state and errors,
    // driven by the events of the recognition and NLP pipeline.
    const feed = useCaptionFeed();
    const activeSessionRef = useRef<{ id: string; token: string } | null>(null);
    const streamActiveRef = useRef(false);

    const router = useRouter();
    const { status: authStatus, user } = useAuth();
    const getPersistedSession = useCallback(() => activeSessionRef.current, []);
    // Saving of completed captions to the history (manual and auto-save).
    const saving = useCaptionSaving({
        captions: feed.captions,
        autoSave: user?.autoSave === true,
        getSession: getPersistedSession,
    });
    const { reset: resetSaving } = saving;

    const tts = useTtsPlayback();
    const { speak, stop: stopSpeaking } = tts;
    const [autoSpeak, setAutoSpeak] = useState(false);
    const lastAutoSpokenIdRef = useRef<number | null>(null);
    const latestCaption = feed.captions[0] ?? null;

    useEffect(() => {
        if (!autoSpeak || !latestCaption) return;
        if (lastAutoSpokenIdRef.current === latestCaption.id) return;
        lastAutoSpokenIdRef.current = latestCaption.id;
        void speak(latestCaption.id, latestCaption.text, latestCaption.language);
    }, [autoSpeak, latestCaption, speak]);

    const { connect, disconnect, send, connectionState } = useRecognitionSocket({
        onCaption: feed.onCaption,
        onPartialCaption: feed.onPartialCaption,
        onUnrecognized: feed.onUnrecognized,
        onServerState: feed.onServerState,
        onLifecycle: feed.onLifecycle,
        onWarning: feed.onWarning,
        onGlossSequence: feed.onGlossSequence,
        onSentence: feed.onSentence,
        onError: feed.onError,
    });

    // Without an open connection the server cannot be listening.
    const status =
        connectionState === ConnectionState.OPEN || feed.status === ServerState.ERROR
            ? feed.status
            : ServerState.IDLE;

    const { reset } = feed;

    // "Report / Correct" under a caption (KAN-47).
    const renderFeedback = (entry: CaptionEntry) => (
        <FeedbackAction
            key={`feedback-${entry.id}`}
            isAuthenticated={authStatus === "authenticated"}
            predictedText={entry.text}
            predictedGlosses={entry.glosses}
            language={entry.language}
            sessionId={activeSessionRef.current?.id}
            accountOptIn={user?.feedbackOptIn === true}
            getSequence={() =>
                sliceSequence(recentFramesRef.current, entry.startMs, entry.endMs, entry.glossSpans)
            }
            onLogin={() => router.push(AppRoute.LOGIN)}
        />
    );

    const closePersistedSession = useCallback(() => {
        const persisted = activeSessionRef.current;
        if (!persisted) return;
        activeSessionRef.current = null;
        void endRecognitionSession(persisted.id, persisted.token);
    }, []);

    const handleStreamReady = useCallback(() => {
        streamActiveRef.current = true;
        reset();
        resetSaving();
        const auth = parseSession(readRawSession());
        if (!auth?.token) {
            connect();
            return;
        }
        void createRecognitionSession(auth.token).then((persistedId) => {
            if (!streamActiveRef.current) {
                if (persistedId) void endRecognitionSession(persistedId, auth.token);
                return;
            }
            if (persistedId) {
                activeSessionRef.current = { id: persistedId, token: auth.token };
                connect(persistedId);
            } else {
                connect();
            }
        });
    }, [reset, resetSaving, connect]);

    const handleStreamStopped = useCallback(() => {
        streamActiveRef.current = false;
        recentFramesRef.current = [];
        disconnect();
        closePersistedSession();
        stopSpeaking();
        reset();
        resetSaving();
    }, [disconnect, closePersistedSession, stopSpeaking, reset, resetSaving]);

    useEffect(() => {
        return () => {
            streamActiveRef.current = false;
            closePersistedSession();
        };
    }, [closePersistedSession]);

    // The recent landmarks stay in the memory of the browser, so that a caption can be corrected
    // with them later (KAN-47). They are sent only when the user agrees in the correction form.
    const recentFramesRef = useRef<TimedFrame[]>([]);

    const handleLandmarksDetected = useCallback(
        (frame: LandmarkFrame) => {
            rememberFrame(recentFramesRef.current, toTimedFrame(frame));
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

    const { onFinalizeRequested, onRestartRequested } = feed;

    const handleFinalize = useCallback(() => {
        onFinalizeRequested();
        send({ type: "finalize" });
    }, [onFinalizeRequested, send]);

    const handleRepeat = useCallback(() => {
        send({ type: "repeat" });
    }, [send]);

    const handleRestart = useCallback(() => {
        onRestartRequested();
        send({ type: "restart" });
    }, [onRestartRequested, send]);

    return (
        <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-8">
            <section className="flex flex-col gap-2 text-center">
                <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t("app.title")}</h1>
                <p className="mx-auto max-w-2xl text-muted-foreground">{t("home.description")}</p>
            </section>

            {connectionState === ConnectionState.RECONNECTING && (
                <Alert variant="warning" role="status">
                    <TriangleAlert />
                    <AlertDescription>{t("connection.reconnecting")}</AlertDescription>
                </Alert>
            )}

            <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                <Card>
                    <CardHeader>
                        <CardTitle>{t("home.cameraTitle")}</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <CameraFeed
                            status={status}
                            lifecyclePhase={feed.lifecyclePhase}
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
                            <CardTitle>{t("home.captionsTitle")}</CardTitle>
                            <Button
                                type="button"
                                size="sm"
                                variant={autoSpeak ? "default" : "outline"}
                                aria-pressed={autoSpeak}
                                onClick={() => {
                                    const next = !autoSpeak;
                                    setAutoSpeak(next);
                                    if (!next) stopSpeaking();
                                }}
                            >
                                {autoSpeak ? (
                                    <Volume2 className="size-4" />
                                ) : (
                                    <VolumeX className="size-4" />
                                )}
                                {autoSpeak ? t("tts.autoSpeakOn") : t("tts.autoSpeakOff")}
                            </Button>
                        </div>
                    </CardHeader>
                    <CardContent>
                        <CaptionDisplay
                            partials={feed.partials}
                            preview={feed.preview}
                            captions={feed.captions}
                            generating={feed.generating}
                            unrecognized={feed.unrecognized}
                            ambiguous={feed.ambiguous}
                            ambiguousCandidates={feed.ambiguousCandidates}
                            warning={feed.warning}
                            error={feed.error}
                            ttsActiveId={tts.activeId}
                            ttsStatus={tts.status}
                            onSpeak={(entry) => void speak(entry.id, entry.text, entry.language)}
                            onStopSpeak={stopSpeaking}
                            latestActions={(entry) => (
                                <div className="mt-1 flex flex-wrap items-center gap-2">
                                    <SaveCaption
                                        key={entry.id}
                                        entry={entry}
                                        state={saving.stateOf(entry.id)}
                                        isAuthenticated={authStatus === "authenticated"}
                                        autoSaveEnabled={user?.autoSave === true}
                                        onSave={(text) => void saving.save(entry, text)}
                                        onLogin={() => router.push(AppRoute.LOGIN)}
                                    />
                                    {renderFeedback(entry)}
                                </div>
                            )}
                            entryActions={renderFeedback}
                        />
                    </CardContent>
                </Card>
            </div>
        </main>
    );
}
