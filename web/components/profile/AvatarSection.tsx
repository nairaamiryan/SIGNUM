"use client";

import { useRef, useState } from "react";
import { Camera, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useAuth } from "@/components/AuthProvider";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { avatarFileError } from "@/lib/avatar";
import { resizeAvatar } from "@/lib/avatarImage";
import { AVATAR_MAX_BYTES, AVATAR_MIME_TYPES } from "@/lib/constants";
import { profileErrorKey } from "@/lib/profileClient";
import type { AuthUser } from "@/lib/types";

const MAX_MB = AVATAR_MAX_BYTES / (1024 * 1024);

export default function AvatarSection({ user }: { user: AuthUser }) {
    const { t } = useTranslation();
    const { uploadAvatar, removeAvatar } = useAuth();
    const inputRef = useRef<HTMLInputElement>(null);
    const [busy, setBusy] = useState(false);
    const [errorKey, setErrorKey] = useState<string | null>(null);

    const initial = ((user.name ?? "").trim() || user.email).slice(0, 1).toUpperCase();

    const handleFile = async (file: File | undefined) => {
        if (!file) return;
        const problem = avatarFileError(file);
        if (problem) {
            setErrorKey(problem);
            return;
        }
        setErrorKey(null);
        setBusy(true);
        try {
            await uploadAvatar(await resizeAvatar(file));
            toast.success(t("profile.avatar.updated"));
        } catch (error) {
            // A file the browser cannot decode is not an image we can use.
            setErrorKey(
                error instanceof DOMException
                    ? "profile.avatar.errors.type"
                    : profileErrorKey(error),
            );
        } finally {
            setBusy(false);
            // Lets the same file be picked again after a failure.
            if (inputRef.current) inputRef.current.value = "";
        }
    };

    const handleRemove = async () => {
        setErrorKey(null);
        setBusy(true);
        try {
            await removeAvatar();
            toast.success(t("profile.avatar.removed"));
        } catch (error) {
            setErrorKey(profileErrorKey(error));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Card>
            <CardHeader>
                <CardTitle>{t("profile.avatar.title")}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center gap-4">
                    <Avatar className="size-20 text-2xl">
                        {user.avatarUrl && (
                            <AvatarImage src={user.avatarUrl} alt={t("profile.avatar.alt")} />
                        )}
                        <AvatarFallback>{initial}</AvatarFallback>
                    </Avatar>

                    <div className="flex min-w-0 flex-col gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate font-medium">{user.name ?? user.email}</span>
                            <Badge variant="secondary">
                                {t(`profile.provider.${user.authProvider}`)}
                            </Badge>
                        </div>
                        <span className="truncate text-sm text-muted-foreground">{user.email}</span>
                        <div className="flex flex-wrap gap-2">
                            <input
                                ref={inputRef}
                                type="file"
                                accept={AVATAR_MIME_TYPES.join(",")}
                                className="sr-only"
                                tabIndex={-1}
                                aria-label={t("profile.avatar.choose")}
                                data-testid="avatar-input"
                                onChange={(event) => void handleFile(event.target.files?.[0])}
                            />
                            <Button
                                type="button"
                                size="sm"
                                disabled={busy}
                                onClick={() => inputRef.current?.click()}
                            >
                                <Camera />
                                {busy ? t("profile.avatar.uploading") : t("profile.avatar.choose")}
                            </Button>
                            {user.avatarUrl && (
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={busy}
                                    onClick={() => void handleRemove()}
                                >
                                    <Trash2 />
                                    {t("profile.avatar.remove")}
                                </Button>
                            )}
                        </div>
                    </div>
                </div>

                <p className="text-sm text-muted-foreground">
                    {t("profile.avatar.hint", { size: MAX_MB })}
                </p>
                {errorKey && (
                    <p role="alert" className="text-sm text-destructive">
                        {t(errorKey, { size: MAX_MB })}
                    </p>
                )}
            </CardContent>
        </Card>
    );
}
