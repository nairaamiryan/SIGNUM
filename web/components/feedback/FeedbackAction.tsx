"use client";

import { useId, useMemo, useState } from "react";
import { Flag } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { parseSession, readRawSession } from "@/lib/authStorage";
import {
    AppRoute,
    FEEDBACK_GLOSS_MAX_LENGTH,
    FEEDBACK_MAX_GLOSSES,
    FEEDBACK_TEXT_MAX_LENGTH,
    type Language,
} from "@/lib/constants";
import { canonicalGloss, DICTIONARY_ENTRIES, entryText } from "@/lib/dictionary";
import type { LandmarkSequence } from "@/lib/feedback";
import { type FeedbackPayload, sendFeedbackRequest } from "@/lib/feedbackClient";
import Link from "next/link";

interface FeedbackActionProps {
    isAuthenticated: boolean;
    predictedText: string;
    predictedGlosses: string[];
    language: Language;
    sessionId?: string;
    captionId?: string;
    /** The account setting: whether landmarks are sent by default. */
    accountOptIn: boolean;
    /**
     * Gives the landmarks of the utterance (live captions only). Nothing is sent unless the
     * user ticks the consent box in the form.
     */
    getSequence?: () => LandmarkSequence | null;
    onLogin: () => void;
}

/** "Report / Correct" under a caption: the user says what was meant (KAN-47). */
export default function FeedbackAction({
    isAuthenticated,
    predictedText,
    predictedGlosses,
    language,
    sessionId,
    captionId,
    accountOptIn,
    getSequence,
    onLogin,
}: FeedbackActionProps) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const [sent, setSent] = useState(false);
    const [text, setText] = useState(predictedText);
    const [picked, setPicked] = useState<string[]>(() =>
        predictedGlosses.slice(0, FEEDBACK_MAX_GLOSSES).map(() => ""),
    );
    const [consent, setConsent] = useState(accountOptIn);
    const [busy, setBusy] = useState(false);
    const [failure, setFailure] = useState<"error" | "limit" | null>(null);
    const suggestionsId = useId();
    // Taken when the form opens: the landmarks of the utterance, if the browser still has them.
    const [sequence, setSequence] = useState<LandmarkSequence | null>(null);

    // Only suggestions: the user may type a sign that is not in the dictionary.
    const suggestions = useMemo(
        () =>
            DICTIONARY_ENTRIES.map((entry) => entryText(entry, language)).sort((a, b) =>
                a.localeCompare(b, "hy"),
            ),
        [language],
    );

    const glossesShown = predictedGlosses.slice(0, FEEDBACK_MAX_GLOSSES);
    const textChanged = text.trim() !== predictedText.trim() && text.trim().length > 0;
    const glossChanged = picked.some((value) => value.trim().length > 0);
    const canSend = !busy && (textChanged || glossChanged);

    const handleOpen = () => {
        if (!isAuthenticated) {
            onLogin();
            return;
        }
        setSequence(getSequence?.() ?? null);
        setFailure(null);
        setOpen(true);
    };

    const handleSend = async () => {
        const token = parseSession(readRawSession())?.token;
        if (!token) {
            setFailure("error");
            return;
        }

        let correctedGlosses: string[] | undefined;
        if (glossChanged) {
            // A sign typed (or recognized) in either Armenian variant that is in the dictionary
            // is stored as its canonical text; any other word is stored as typed.
            correctedGlosses = glossesShown.map((gloss, index) => {
                const typed = (picked[index] ?? "").trim() || gloss;
                return canonicalGloss(typed) ?? typed;
            });
        }

        const payload: FeedbackPayload = {
            ...(sessionId ? { sessionId } : {}),
            ...(captionId ? { captionId } : {}),
            language,
            predictedText,
            predictedGlosses: glossesShown,
            ...(textChanged ? { correctedText: text.trim() } : {}),
            ...(correctedGlosses ? { correctedGlosses } : {}),
            ...(sequence ? { consent } : {}),
            ...(sequence && consent
                ? {
                      landmarkSequence: {
                          ...sequence,
                          glossSpans: sequence.glossSpans.slice(0, glossesShown.length),
                      },
                  }
                : {}),
        };

        setBusy(true);
        setFailure(null);
        const result = await sendFeedbackRequest(token, payload);
        setBusy(false);
        if (result.status === "sent") {
            setSent(true);
            setOpen(false);
            toast.success(
                result.landmarksStored ? t("feedback.thanksWithLandmarks") : t("feedback.thanks"),
            );
        } else {
            setFailure(result.status);
        }
    };

    return (
        <>
            <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={sent}
                aria-expanded={open}
                onClick={() => (open ? setOpen(false) : handleOpen())}
            >
                <Flag />
                {sent ? t("feedback.sent") : t("feedback.button")}
            </Button>

            {open && (
                <form
                    className="mt-2 flex w-full basis-full flex-col gap-3 rounded-md border bg-muted/30 p-3 text-sm"
                    onSubmit={(event) => {
                        event.preventDefault();
                        void handleSend();
                    }}
                >
                    <p className="text-muted-foreground">{t("feedback.intro")}</p>

                    <label className="flex flex-col gap-1">
                        <span className="font-medium">{t("feedback.correctText")}</span>
                        <Input
                            value={text}
                            lang={language}
                            maxLength={FEEDBACK_TEXT_MAX_LENGTH}
                            onChange={(event) => setText(event.target.value)}
                        />
                    </label>

                    {glossesShown.length > 0 && (
                        <fieldset className="flex flex-col gap-2">
                            <legend className="font-medium">{t("feedback.correctSigns")}</legend>
                            <p className="text-xs text-muted-foreground">
                                {t("feedback.signsHint")}
                            </p>
                            <datalist id={suggestionsId}>
                                {suggestions.map((word) => (
                                    <option key={word} value={word} />
                                ))}
                            </datalist>
                            {glossesShown.map((gloss, index) => (
                                <label key={index} className="flex flex-wrap items-center gap-2">
                                    <span className="min-w-24" lang={language}>
                                        {gloss}
                                    </span>
                                    <Input
                                        className="h-9 w-56"
                                        lang={language}
                                        list={suggestionsId}
                                        value={picked[index] ?? ""}
                                        maxLength={FEEDBACK_GLOSS_MAX_LENGTH}
                                        placeholder={t("feedback.asRecognized")}
                                        aria-label={`${t("feedback.intended")}: ${gloss}`}
                                        onChange={(event) =>
                                            setPicked((current) =>
                                                current.map((value, i) =>
                                                    i === index ? event.target.value : value,
                                                ),
                                            )
                                        }
                                    />
                                </label>
                            ))}
                        </fieldset>
                    )}

                    {sequence && (
                        <label className="flex items-start gap-2">
                            <input
                                type="checkbox"
                                className="mt-1 size-4"
                                checked={consent}
                                onChange={(event) => setConsent(event.target.checked)}
                            />
                            <span>
                                {t("feedback.consent")}{" "}
                                <Link
                                    href={AppRoute.SETTINGS}
                                    className="underline underline-offset-2"
                                >
                                    {t("feedback.consentSettings")}
                                </Link>
                            </span>
                        </label>
                    )}

                    {failure && (
                        <p role="alert" className="text-destructive">
                            {t(`feedback.failure.${failure}`)}
                        </p>
                    )}

                    <div className="flex gap-2">
                        <Button type="submit" size="sm" disabled={!canSend}>
                            {busy ? t("feedback.sending") : t("feedback.send")}
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setOpen(false)}
                        >
                            {t("feedback.cancel")}
                        </Button>
                    </div>
                </form>
            )}
        </>
    );
}
