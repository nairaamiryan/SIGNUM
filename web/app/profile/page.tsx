"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/components/AuthProvider";
import AccountForm from "@/components/profile/AccountForm";
import AvatarSection from "@/components/profile/AvatarSection";
import PasswordSection from "@/components/profile/PasswordSection";
import { Skeleton } from "@/components/ui/skeleton";
import { AppRoute } from "@/lib/constants";

export default function ProfilePage() {
    const { t } = useTranslation();
    const router = useRouter();
    const { status, user } = useAuth();

    useEffect(() => {
        if (status === "unauthenticated") router.replace(AppRoute.LOGIN);
    }, [status, router]);

    if (status !== "authenticated" || !user) {
        return (
            <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-4 py-8">
                <Skeleton className="h-8 w-48" />
                <Skeleton className="h-32 w-full" />
                <Skeleton className="h-64 w-full" />
            </main>
        );
    }

    return (
        <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-8">
            <section className="flex flex-col gap-1">
                <h1 className="text-2xl font-bold tracking-tight">{t("profile.title")}</h1>
                <p className="text-muted-foreground">{t("profile.description")}</p>
            </section>

            <AvatarSection user={user} />
            {/* Keyed by the saved values so the form always starts from the stored profile. */}
            <AccountForm key={`${user.name ?? ""}|${user.email}`} user={user} />
            <PasswordSection user={user} />
        </main>
    );
}
