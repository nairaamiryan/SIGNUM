"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Download, FileVideo, Loader2, Sparkles, TriangleAlert, Upload } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
    DEFAULT_RECOGNITION_LANGUAGE,
    Language,
    VIDEO_MAX_BYTES,
    VIDEO_MAX_DURATION_SECONDS,
} from "@/lib/constants";
import { saveBlobAs } from "@/lib/download";
import {
    extractVideoLandmarks,
    formatSrt,
    formatVtt,
    formatVttTimestamp,
    gestureServiceHttpUrl,
    requestOfflineSubtitles,
    type SubtitleCue,
    validateVideoFile,
} from "@/lib/subtitles";
import { useHolisticLandmarks } from "@/lib/useHolisticLandmarks";
import { cn } from "@/lib/utils";

const MAX_SIZE_MB = Math.round(VIDEO_MAX_BYTES / (1024 * 1024));

export default function VideoSubtitleGenerator() {
    const { t } = useTranslation();
    const { initialize, detectFrame, close } = useHolisticLandmarks();

    const fileInputRef = useRef<HTMLInputElement>(null);
    const playerRef = useRef<HTMLVideoElement>(null);
    const abortRef = useRef<AbortController | null>(null);

    const [file, setFile] = useState<File | null>(null);
    const [durationSec, setDurationSec] = useState<number | null>(null);
    const [outputLanguage, setOutputLanguage] = useState<Language>(DEFAULT_RECOGNITION_LANGUAGE);

    const [processing, setProcessing] = useState(false);
    const [progress, setProgress] = useState(0);
    const [stage, setStage] = useState<"extracting" | "recognizing" | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [cues, setCues] = useState<SubtitleCue[]>([]);
    const [dragActive, setDragActive] = useState(false);

    const videoUrl = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);

    useEffect(() => {
        return () => {
            if (videoUrl) URL.revokeObjectURL(videoUrl);
        };
    }, [videoUrl]);

    useEffect(() => {
        return () => {
            abortRef.current?.abort();
            close();
        };
    }, [close]);

    const vttContent = useMemo(() => (cues.length > 0 ? formatVtt(cues) : null), [cues]);
    const vttTrackUrl = useMemo(() => {
        if (!vttContent) return null;
        return URL.createObjectURL(new Blob([vttContent], { type: "text/vtt;charset=utf-8" }));
    }, [vttContent]);

    useEffect(() => {
        return () => {
            if (vttTrackUrl) URL.revokeObjectURL(vttTrackUrl);
        };
    }, [vttTrackUrl]);

    const handleSelectedFile = (next: File | null) => {
        if (!next) return;
        const validationError = validateVideoFile(next);
        if (validationError) {
            setError(t(validationError, { maxMb: MAX_SIZE_MB }));
            return;
        }
        abortRef.current?.abort();
        setFile(next);
        setDurationSec(null);
        setCues([]);
        setError(null);
        setProgress(0);
        setStage(null);
    };

    const handleMetadataLoaded = () => {
        const video = playerRef.current;
        if (!video) return;
        const dur = video.duration;
        setDurationSec(Number.isFinite(dur) ? dur : null);
        if (Number.isFinite(dur) && dur > VIDEO_MAX_DURATION_SECONDS) {
            setError(t("upload.errors.durationTooLong", { maxSec: VIDEO_MAX_DURATION_SECONDS }));
        }
    };

    const handleGenerate = async () => {
        if (!videoUrl || !file) return;
        if (durationSec !== null && durationSec > VIDEO_MAX_DURATION_SECONDS) {
            setError(t("upload.errors.durationTooLong", { maxSec: VIDEO_MAX_DURATION_SECONDS }));
            return;
        }

        const endpoint = gestureServiceHttpUrl(process.env.NEXT_PUBLIC_WS_URL, "/subtitles");
        if (!endpoint) {
            setError(t("connection.notConfigured"));
            return;
        }

        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;

        setProcessing(true);
        setError(null);
        setCues([]);
        setProgress(5);
        setStage("extracting");

        const workVideo = document.createElement("video");
        workVideo.muted = true;
        workVideo.playsInline = true;
        workVideo.preload = "auto";
        workVideo.src = videoUrl;

        try {
            await new Promise<void>((resolve, reject) => {
                workVideo.onloadedmetadata = () => resolve();
                workVideo.onerror = () => reject(new Error("Failed to load video"));
            });

            if (workVideo.duration > VIDEO_MAX_DURATION_SECONDS) {
                setError(
                    t("upload.errors.durationTooLong", { maxSec: VIDEO_MAX_DURATION_SECONDS }),
                );
                return;
            }

            await initialize();
            const frames = await extractVideoLandmarks(
                workVideo,
                detectFrame,
                (ratio) => setProgress(5 + Math.round(ratio * 75)),
                controller.signal,
            );

            if (frames.length === 0) {
                setError(t("upload.errors.noFrames"));
                return;
            }

            setStage("recognizing");
            setProgress(85);
            const result = await requestOfflineSubtitles(
                endpoint,
                frames,
                outputLanguage,
                controller.signal,
            );
            setProgress(100);
            setCues(result.cues);
            if (result.cues.length === 0) {
                setError(t("upload.errors.noCaptions"));
            }
        } catch (err) {
            if ((err as Error).name !== "AbortError") {
                setError(t("upload.errors.processingFailed"));
            }
        } finally {
            workVideo.src = "";
            setProcessing(false);
            setStage(null);
        }
    };

    const baseFileName = (file?.name ?? "subtitles").replace(/\.(mp4|webm)$/i, "");

    const handleDownloadSrt = () => {
        if (cues.length === 0) return;
        const blob = new Blob([formatSrt(cues)], { type: "application/x-subrip;charset=utf-8" });
        saveBlobAs(blob, `${baseFileName}.${outputLanguage}.srt`);
    };

    const handleDownloadVtt = () => {
        if (!vttContent) return;
        const blob = new Blob([vttContent], { type: "text/vtt;charset=utf-8" });
        saveBlobAs(blob, `${baseFileName}.${outputLanguage}.vtt`);
    };

    const handleSeek = (startMs: number) => {
        if (!playerRef.current) return;
        playerRef.current.currentTime = startMs / 1000;
        void playerRef.current.play().catch(() => {});
    };

    const tooLong = durationSec !== null && durationSec > VIDEO_MAX_DURATION_SECONDS;

    return (
        <div className="flex flex-col gap-6">
            <Card>
                <CardHeader>
                    <CardTitle>{t("upload.dropzoneTitle")}</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-4">
                    <div
                        onDragOver={(e) => {
                            e.preventDefault();
                            setDragActive(true);
                        }}
                        onDragLeave={() => setDragActive(false)}
                        onDrop={(e) => {
                            e.preventDefault();
                            setDragActive(false);
                            handleSelectedFile(e.dataTransfer.files?.[0] ?? null);
                        }}
                        className={cn(
                            "flex flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed p-8 text-center transition-colors",
                            dragActive
                                ? "border-primary bg-accent/50"
                                : "border-border bg-muted/20",
                        )}
                    >
                        <FileVideo className="size-10 text-muted-foreground" />
                        <div className="flex flex-col gap-1">
                            <p className="text-sm font-medium">{t("upload.dropzoneHint")}</p>
                            <p className="text-xs text-muted-foreground">
                                {t("upload.limits", {
                                    maxMb: MAX_SIZE_MB,
                                    maxSec: VIDEO_MAX_DURATION_SECONDS,
                                })}
                            </p>
                        </div>
                        <input
                            ref={fileInputRef}
                            type="file"
                            accept=".mp4,.webm,video/mp4,video/webm"
                            className="hidden"
                            onChange={(e) => handleSelectedFile(e.target.files?.[0] ?? null)}
                        />
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => fileInputRef.current?.click()}
                            disabled={processing}
                        >
                            <Upload className="size-4" />
                            {t("upload.chooseFile")}
                        </Button>
                        {file && (
                            <Badge variant="secondary" className="mt-1">
                                {file.name} ({(file.size / (1024 * 1024)).toFixed(1)} MB)
                            </Badge>
                        )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div
                            className="flex flex-wrap items-center gap-2"
                            role="group"
                            aria-label={t("upload.outputLanguage")}
                        >
                            <span className="text-sm font-medium">
                                {t("upload.outputLanguage")}:
                            </span>
                            <Button
                                type="button"
                                size="sm"
                                variant={outputLanguage === Language.HY_WM ? "default" : "outline"}
                                onClick={() => setOutputLanguage(Language.HY_WM)}
                                disabled={processing}
                            >
                                {t("language.hy-WM")}
                            </Button>
                            <Button
                                type="button"
                                size="sm"
                                variant={outputLanguage === Language.HY_AM ? "default" : "outline"}
                                onClick={() => setOutputLanguage(Language.HY_AM)}
                                disabled={processing}
                            >
                                {t("language.hy-AM")}
                            </Button>
                        </div>

                        <Button
                            type="button"
                            onClick={() => void handleGenerate()}
                            disabled={!file || processing || tooLong}
                        >
                            {processing ? (
                                <Loader2 className="size-4 animate-spin" />
                            ) : (
                                <Sparkles className="size-4" />
                            )}
                            {processing ? t("upload.processing") : t("upload.generate")}
                        </Button>
                    </div>

                    {processing && (
                        <div className="flex flex-col gap-1.5" aria-live="polite">
                            <div className="flex justify-between text-xs text-muted-foreground">
                                <span>
                                    {stage === "recognizing"
                                        ? t("upload.stageRecognizing")
                                        : t("upload.stageExtracting")}
                                </span>
                                <span>{progress}%</span>
                            </div>
                            <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                                <div
                                    className="h-full bg-primary transition-all duration-200"
                                    style={{ width: `${progress}%` }}
                                />
                            </div>
                        </div>
                    )}

                    {error && (
                        <Alert variant="destructive">
                            <TriangleAlert />
                            <AlertDescription>{error}</AlertDescription>
                        </Alert>
                    )}
                </CardContent>
            </Card>

            {videoUrl && (
                <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                    <Card>
                        <CardHeader>
                            <CardTitle>{t("upload.previewTitle")}</CardTitle>
                        </CardHeader>
                        <CardContent>
                            <video
                                ref={playerRef}
                                src={videoUrl}
                                controls
                                onLoadedMetadata={handleMetadataLoaded}
                                className="aspect-video w-full rounded-lg bg-black"
                            >
                                {vttTrackUrl && (
                                    <track
                                        kind="subtitles"
                                        src={vttTrackUrl}
                                        srcLang={outputLanguage}
                                        label={t(`language.${outputLanguage}`)}
                                        default
                                    />
                                )}
                            </video>
                        </CardContent>
                    </Card>

                    <Card>
                        <CardHeader>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <CardTitle>{t("upload.subtitlesTitle")}</CardTitle>
                                <div className="flex gap-2">
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        onClick={handleDownloadSrt}
                                        disabled={cues.length === 0}
                                    >
                                        <Download className="size-4" />
                                        .srt
                                    </Button>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        onClick={handleDownloadVtt}
                                        disabled={cues.length === 0}
                                    >
                                        <Download className="size-4" />
                                        .vtt
                                    </Button>
                                </div>
                            </div>
                        </CardHeader>
                        <CardContent>
                            {cues.length === 0 ? (
                                <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                                    {t("upload.noSubtitlesYet")}
                                </p>
                            ) : (
                                <ul className="flex max-h-96 flex-col gap-2 overflow-y-auto pr-1">
                                    {cues.map((cue, idx) => (
                                        <li key={`${cue.startMs}-${idx}`}>
                                            <button
                                                type="button"
                                                onClick={() => handleSeek(cue.startMs)}
                                                className="flex w-full flex-col gap-1 rounded-lg border bg-muted/30 p-3 text-left transition-colors hover:bg-accent"
                                            >
                                                <span className="font-mono text-xs text-muted-foreground">
                                                    {formatVttTimestamp(cue.startMs)} →{" "}
                                                    {formatVttTimestamp(cue.endMs)}
                                                </span>
                                                <span lang={outputLanguage} className="font-medium">
                                                    {cue.text}
                                                </span>
                                                {cue.glosses.length > 0 && (
                                                    <span className="text-xs text-muted-foreground">
                                                        {cue.glosses.join(" · ")}
                                                    </span>
                                                )}
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </CardContent>
                    </Card>
                </div>
            )}
        </div>
    );
}
