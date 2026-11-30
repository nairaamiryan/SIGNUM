"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { CaptionEntry } from "./captionFeed";
import { saveCaptionRequest } from "./captionsClient";
import { SentenceStatus } from "./constants";

export const SaveState = {
    IDLE: "idle",
    SAVING: "saving",
    SAVED: "saved",
} as const;
export type SaveState = (typeof SaveState)[keyof typeof SaveState];

/** The persisted recognition session the captions of the current stream belong to. */
export interface PersistedSession {
    id: string;
    token: string;
}

interface Options {
    /** Completed captions of the current stream, newest first. */
    captions: CaptionEntry[];
    /** Save new captions without a click (the account setting). */
    autoSave: boolean;
    getSession: () => PersistedSession | null;
}

/**
 * Saving of completed captions to the user's history: manual save (with an
 * optional edited text) and auto-save of every new caption. A caption is
 * saved once; its state ("saving", "saved") is kept per caption.
 */
export function useCaptionSaving({ captions, autoSave, getSession }: Options) {
    const { t } = useTranslation();
    const [states, setStates] = useState<Record<number, SaveState>>({});
    // Captions already saved or being saved: they are never saved twice.
    const handled = useRef(new Set<number>());
    // Captions that were on screen before; auto-save only takes new ones.
    const seen = useRef(new Set<number>());

    const save = useCallback(
        async (entry: CaptionEntry, text: string, silent = false): Promise<boolean> => {
            if (handled.current.has(entry.id)) return true;
            const session = getSession();
            if (!session) {
                toast.error(t("save.noSession"));
                return false;
            }

            handled.current.add(entry.id);
            setStates((current) => ({ ...current, [entry.id]: SaveState.SAVING }));
            try {
                await saveCaptionRequest(session.token, {
                    sessionId: session.id,
                    text,
                    // The recognized text, sent only when the user edited it.
                    ...(text !== entry.text ? { originalText: entry.text } : {}),
                    glosses: entry.glosses,
                    confidence: entry.confidence,
                    isNlpGenerated: entry.status !== SentenceStatus.FALLBACK,
                    // The language it was recognized in, not the one selected now.
                    language: entry.language,
                });
                setStates((current) => ({ ...current, [entry.id]: SaveState.SAVED }));
                if (!silent) toast.success(t("save.success"));
                return true;
            } catch {
                handled.current.delete(entry.id);
                setStates((current) => ({ ...current, [entry.id]: SaveState.IDLE }));
                toast.error(t("save.error"));
                return false;
            }
        },
        [getSession, t],
    );

    useEffect(() => {
        for (const entry of captions) {
            if (seen.current.has(entry.id)) continue;
            seen.current.add(entry.id);
            // Later, so that the state of the save is not set while this effect runs.
            if (autoSave) queueMicrotask(() => void save(entry, entry.text, true));
        }
    }, [captions, autoSave, save]);

    /** Forget everything: a new recognition stream starts. */
    const reset = useCallback(() => {
        handled.current.clear();
        seen.current.clear();
        setStates({});
    }, []);

    const stateOf = useCallback((id: number): SaveState => states[id] ?? SaveState.IDLE, [states]);

    return { save, stateOf, reset };
}
