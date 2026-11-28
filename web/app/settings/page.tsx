"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useAuth } from "@/components/AuthProvider";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { AppRoute } from "@/lib/constants";

export default function SettingsPage() {
    const { t } = useTranslation();
    const router = useRouter();
    const { status, user, setAutoSave } = useAuth();
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (status === "unauthenticated") router.replace(AppRoute.LOGIN);
    }, [status, router]);

    if (status !== "authenticated" || !user) {
        return (
            <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-4 py-8">
                <Skeleton className="h-8 w-48" />
                <Skeleton className="h-24 w-full" />
            </main>
        );
    }

    const handleToggle = async () => {
        setSaving(true);
        try {
            await setAutoSave(!user.autoSave);
            toast.success(t("settings.saved"));
        } catch {
            toast.error(t("settings.error"));
        } finally {
            setSaving(false);
        }
    };

    return (
        <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-8">
            <section className="flex flex-col gap-1">
                <h1 className="text-2xl font-bold tracking-tight">{t("settings.title")}</h1>
                <p className="text-muted-foreground">{t("settings.description")}</p>
            </section>

            <Card>
                <CardHeader>
                    <CardTitle>{t("settings.history")}</CardTitle>
                </CardHeader>
                <CardContent>
                    <div className="flex items-start justify-between gap-4">
                        <div className="flex flex-col gap-1">
                            <label id="auto-save-label" className="font-medium">
                                {t("settings.autoSave.label")}
                            </label>
                            <p id="auto-save-description" className="text-sm text-muted-foreground">
                                {t("settings.autoSave.description")}
                            </p>
                        </div>

                        <button
                            type="button"
                            role="switch"
                            aria-checked={user.autoSave}
                            aria-labelledby="auto-save-label"
                            aria-describedby="auto-save-description"
                            disabled={saving}
                            onClick={() => void handleToggle()}
                            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-transparent transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 ${
                                user.autoSave ? "bg-primary" : "bg-input"
                            }`}
                        >
                            <span
                                aria-hidden="true"
                                className={`inline-block size-5 rounded-full bg-background shadow transition-transform ${
                                    user.autoSave ? "translate-x-5" : "translate-x-0.5"
                                }`}
                            />
                        </button>
                    </div>
                </CardContent>
            </Card>
        </main>
    );
}
