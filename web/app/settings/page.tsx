"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useAuth } from "@/components/AuthProvider";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import SettingSwitch from "@/components/settings/SettingSwitch";
import { AppRoute } from "@/lib/constants";

export default function SettingsPage() {
    const { t } = useTranslation();
    const router = useRouter();
    const { status, user, setAutoSave, setFeedbackOptIn } = useAuth();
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

    const handleFeedbackToggle = async () => {
        setSaving(true);
        try {
            await setFeedbackOptIn(!user.feedbackOptIn);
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
                    <SettingSwitch
                        id="auto-save"
                        label={t("settings.autoSave.label")}
                        description={t("settings.autoSave.description")}
                        checked={user.autoSave}
                        disabled={saving}
                        onToggle={() => void handleToggle()}
                    />
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle>{t("settings.privacy")}</CardTitle>
                </CardHeader>
                <CardContent>
                    <SettingSwitch
                        id="feedback-opt-in"
                        label={t("settings.feedbackOptIn.label")}
                        description={t("settings.feedbackOptIn.description")}
                        checked={user.feedbackOptIn}
                        disabled={saving}
                        onToggle={() => void handleFeedbackToggle()}
                    />
                </CardContent>
            </Card>
        </main>
    );
}
