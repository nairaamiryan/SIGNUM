"use client";

import { useState } from "react";
import {
    Check,
    ChevronDown,
    Copy,
    Loader2,
    Pencil,
    Square,
    Star,
    Trash2,
    Volume2,
    X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useAuth } from "@/components/AuthProvider";
import FeedbackAction from "@/components/feedback/FeedbackAction";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CAPTION_TEXT_MAX_LENGTH } from "@/lib/constants";
import type { SavedCaption } from "@/lib/types";

interface HistoryItemProps {
    item: SavedCaption;
    /** Each action returns true when it succeeded. */
    onToggleFavorite: (item: SavedCaption) => Promise<boolean>;
    onEdit: (item: SavedCaption, text: string) => Promise<boolean>;
    onDelete: (item: SavedCaption) => Promise<boolean>;
    isSpeaking?: boolean;
    isLoadingSpeech?: boolean;
    onSpeak?: (item: SavedCaption) => void;
    onStopSpeak?: () => void;
}

const timeFormat = new Intl.DateTimeFormat("hy", { hour: "2-digit", minute: "2-digit" });

export default function HistoryItem({
    item,
    onToggleFavorite,
    onEdit,
    onDelete,
    isSpeaking = false,
    isLoadingSpeech = false,
    onSpeak,
    onStopSpeak,
}: HistoryItemProps) {
    const { t } = useTranslation();
    const [showDetails, setShowDetails] = useState(false);
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(item.text);
    const [confirmingDelete, setConfirmingDelete] = useState(false);
    const [busy, setBusy] = useState(false);
    const { user } = useAuth();

    const run = async (action: () => Promise<boolean>): Promise<boolean> => {
        setBusy(true);
        try {
            return await action();
        } finally {
            setBusy(false);
        }
    };

    const handleCopy = async () => {
        try {
            await navigator.clipboard.writeText(item.text);
            toast.success(t("history.copied"));
        } catch {
            toast.error(t("history.actionError"));
        }
    };

    const handleSaveEdit = async () => {
        const text = draft.trim();
        if (!text) return;
        if (text === item.text) {
            setEditing(false);
            return;
        }
        if (await run(() => onEdit(item, text))) setEditing(false);
    };

    const when = item.savedAt ?? item.createdAt;

    return (
        <li className="rounded-lg border bg-card px-4 py-3">
            <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                    {editing ? (
                        <Input
                            value={draft}
                            onChange={(event) => setDraft(event.target.value)}
                            maxLength={CAPTION_TEXT_MAX_LENGTH}
                            aria-label={t("history.editLabel")}
                            autoFocus
                        />
                    ) : (
                        <p lang={item.language} className="break-words text-base">
                            {item.text}
                        </p>
                    )}

                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <time dateTime={when}>{timeFormat.format(new Date(when))}</time>
                        <Badge
                            variant={item.isNlpGenerated ? "success" : "secondary"}
                            className="px-2 py-0 text-[10px]"
                        >
                            {item.isNlpGenerated ? t("history.badge.nlp") : t("history.badge.raw")}
                        </Badge>
                        <Badge variant="outline" className="px-2 py-0 text-[10px]">
                            {t(`language.${item.language}`)}
                        </Badge>
                    </div>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                    {onSpeak && (
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-8"
                            aria-label={
                                isSpeaking || isLoadingSpeech ? t("tts.stop") : t("tts.speak")
                            }
                            title={isSpeaking || isLoadingSpeech ? t("tts.stop") : t("tts.speak")}
                            onClick={() =>
                                isSpeaking || isLoadingSpeech ? onStopSpeak?.() : onSpeak(item)
                            }
                        >
                            {isLoadingSpeech ? (
                                <Loader2 className="animate-spin" />
                            ) : isSpeaking ? (
                                <Square />
                            ) : (
                                <Volume2 />
                            )}
                        </Button>
                    )}
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-8"
                        disabled={busy}
                        aria-pressed={item.isFavorite}
                        aria-label={item.isFavorite ? t("history.unpin") : t("history.pin")}
                        title={item.isFavorite ? t("history.unpin") : t("history.pin")}
                        onClick={() => void run(() => onToggleFavorite(item))}
                    >
                        <Star className={item.isFavorite ? "fill-warning text-warning" : ""} />
                    </Button>
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-8"
                        aria-label={t("history.copy")}
                        title={t("history.copy")}
                        onClick={() => void handleCopy()}
                    >
                        <Copy />
                    </Button>
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-8"
                        disabled={busy || editing}
                        aria-label={t("history.edit")}
                        title={t("history.edit")}
                        onClick={() => {
                            setDraft(item.text);
                            setEditing(true);
                        }}
                    >
                        <Pencil />
                    </Button>
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-8"
                        disabled={busy}
                        aria-label={t("history.delete")}
                        title={t("history.delete")}
                        onClick={() => setConfirmingDelete(true)}
                    >
                        <Trash2 />
                    </Button>
                </div>
            </div>

            {editing && (
                <div className="mt-2 flex gap-2">
                    <Button
                        type="button"
                        size="sm"
                        disabled={busy || draft.trim().length === 0}
                        onClick={() => void handleSaveEdit()}
                    >
                        <Check />
                        {t("history.save")}
                    </Button>
                    <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => setEditing(false)}
                    >
                        <X />
                        {t("history.cancel")}
                    </Button>
                </div>
            )}

            {confirmingDelete && (
                <div
                    role="alertdialog"
                    aria-label={t("history.confirmDelete")}
                    className="mt-2 flex flex-wrap items-center gap-2"
                >
                    <span className="text-sm">{t("history.confirmDelete")}</span>
                    <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        disabled={busy}
                        onClick={() => void run(() => onDelete(item))}
                    >
                        {t("history.confirm")}
                    </Button>
                    <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => setConfirmingDelete(false)}
                    >
                        {t("history.cancel")}
                    </Button>
                </div>
            )}

            <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                    type="button"
                    className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                    aria-expanded={showDetails}
                    onClick={() => setShowDetails((open) => !open)}
                >
                    <ChevronDown
                        className={`size-3.5 transition-transform ${showDetails ? "rotate-180" : ""}`}
                    />
                    {showDetails ? t("history.hideDetails") : t("history.details")}
                </button>
                <FeedbackAction
                    isAuthenticated
                    predictedText={item.originalText ?? item.text}
                    predictedGlosses={item.glosses}
                    language={item.language}
                    sessionId={item.sessionId}
                    captionId={item.id}
                    accountOptIn={user?.feedbackOptIn === true}
                    onLogin={() => undefined}
                />
            </div>

            {showDetails && (
                <dl className="mt-2 flex flex-col gap-1 text-xs text-muted-foreground">
                    {item.glosses.length > 0 && (
                        <div>
                            <dt className="inline font-medium">{t("history.glosses")}: </dt>
                            <dd className="inline">{item.glosses.join(" → ")}</dd>
                        </div>
                    )}
                    {item.confidence !== null && (
                        <div>
                            <dt className="inline font-medium">{t("history.confidenceLabel")}: </dt>
                            <dd className="inline">{(item.confidence * 100).toFixed(0)}%</dd>
                        </div>
                    )}
                    {item.originalText && (
                        <div>
                            <dt className="inline font-medium">{t("history.original")}: </dt>
                            <dd className="inline">{item.originalText}</dd>
                        </div>
                    )}
                </dl>
            )}
        </li>
    );
}
