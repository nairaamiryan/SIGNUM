"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { Language } from "./constants";
import { synthesizeSpeech } from "./ttsClient";

export type TtsStatus = "idle" | "loading" | "playing";

/**
 * Manages single-track audio playback for synthesized Armenian sentences.
 * Automatically stops any active playback before starting another.
 */
export function useTtsPlayback() {
    const { t } = useTranslation();
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const objectUrlRef = useRef<string | null>(null);
    const abortRef = useRef<AbortController | null>(null);

    const [activeId, setActiveId] = useState<string | number | null>(null);
    const [status, setStatus] = useState<TtsStatus>("idle");

    const cleanupAudio = useCallback(() => {
        abortRef.current?.abort();
        abortRef.current = null;
        if (audioRef.current) {
            audioRef.current.pause();
            audioRef.current.src = "";
            audioRef.current = null;
        }
        if (objectUrlRef.current) {
            URL.revokeObjectURL(objectUrlRef.current);
            objectUrlRef.current = null;
        }
    }, []);

    const stop = useCallback(() => {
        cleanupAudio();
        setActiveId(null);
        setStatus("idle");
    }, [cleanupAudio]);

    useEffect(() => () => cleanupAudio(), [cleanupAudio]);

    const speak = useCallback(
        async (id: string | number, text: string, lang: Language) => {
            cleanupAudio();
            const controller = new AbortController();
            abortRef.current = controller;
            setActiveId(id);
            setStatus("loading");

            try {
                const blob = await synthesizeSpeech(text, lang, controller.signal);
                if (controller.signal.aborted) return;

                const url = URL.createObjectURL(blob);
                objectUrlRef.current = url;
                const audio = new Audio(url);
                audioRef.current = audio;

                audio.onended = () => {
                    if (audioRef.current === audio) {
                        cleanupAudio();
                        setActiveId(null);
                        setStatus("idle");
                    }
                };
                audio.onerror = () => {
                    if (audioRef.current === audio) {
                        cleanupAudio();
                        setActiveId(null);
                        setStatus("idle");
                        toast.error(t("tts.error"));
                    }
                };

                await audio.play();
                if (!controller.signal.aborted && audioRef.current === audio) {
                    setStatus("playing");
                }
            } catch (err) {
                if ((err as Error).name !== "AbortError") {
                    cleanupAudio();
                    setActiveId(null);
                    setStatus("idle");
                    toast.error(t("tts.error"));
                }
            }
        },
        [cleanupAudio, t],
    );

    return { activeId, status, speak, stop };
}
