"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, Pencil, Save } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CaptionEntry } from "@/lib/captionFeed";
import { AppRoute, CAPTION_TEXT_MAX_LENGTH } from "@/lib/constants";
import { SaveState } from "@/lib/useCaptionSaving";

interface SaveCaptionProps {
    entry: CaptionEntry;
    state: SaveState;
    isAuthenticated: boolean;
    /** The account has auto-save turned on. */
    autoSaveEnabled: boolean;
    /** Save the caption with the given (possibly edited) text. */
    onSave: (text: string) => void;
    /** A guest pressed Save: go to the login page. */
    onLogin: () => void;
}

export default function SaveCaption({
    entry,
    state,
    isAuthenticated,
    autoSaveEnabled,
    onSave,
    onLogin,
}: SaveCaptionProps) {
    const { t } = useTranslation();
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(entry.text);

    const saved = state === SaveState.SAVED;
    const saving = state === SaveState.SAVING;
    const emptyDraft = editing && draft.trim().length === 0;

    const handleSave = () => {
        if (!isAuthenticated) {
            onLogin();
            return;
        }
        setEditing(false);
        onSave(editing ? draft.trim() : entry.text);
    };

    return (
        <div className="mt-3 flex flex-col gap-2 border-t pt-3">
            {editing && !saved && (
                <Input
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    maxLength={CAPTION_TEXT_MAX_LENGTH}
                    aria-label={t("save.editLabel")}
                    autoFocus
                />
            )}

            <div className="flex flex-wrap items-center gap-2">
                <Button
                    type="button"
                    size="sm"
                    variant={saved ? "secondary" : "default"}
                    disabled={saved || saving || emptyDraft}
                    onClick={handleSave}
                >
                    {saved ? <Check /> : <Save />}
                    {saved ? t("save.saved") : saving ? t("save.saving") : t("save.button")}
                </Button>

                {isAuthenticated && !saved && !saving && !editing && (
                    <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setEditing(true)}
                    >
                        <Pencil />
                        {t("save.edit")}
                    </Button>
                )}
                {editing && !saved && (
                    <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                            setEditing(false);
                            setDraft(entry.text);
                        }}
                    >
                        {t("save.cancel")}
                    </Button>
                )}
            </div>

            {!isAuthenticated && (
                <p className="text-xs text-muted-foreground">{t("save.loginHint")}</p>
            )}
            {isAuthenticated && !autoSaveEnabled && !saved && (
                <p className="text-xs text-muted-foreground">
                    {t("save.autoSaveHint")}{" "}
                    <Link href={AppRoute.SETTINGS} className="underline underline-offset-2">
                        {t("save.autoSaveLink")}
                    </Link>
                </p>
            )}
        </div>
    );
}
