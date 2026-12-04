"use client";

import Link from "next/link";
import { BookOpen, FileVideo, GraduationCap, Hand } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/components/AuthProvider";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import ThemeSwitcher from "@/components/ThemeSwitcher";
import UserMenu from "@/components/UserMenu";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { APP_NAME, AppRoute } from "@/lib/constants";

export default function Header() {
    const { t } = useTranslation();
    const { status, user } = useAuth();

    return (
        <header className="sticky top-0 z-40 border-b bg-background/80 backdrop-blur supports-[backdrop-filter]:bg-background/60">
            <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-3 px-4">
                <Link
                    href={AppRoute.HOME}
                    aria-label={APP_NAME}
                    className="flex items-center gap-2 font-semibold tracking-tight"
                >
                    <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                        <Hand className="size-4" />
                    </span>
                    <span className="hidden sm:inline">{APP_NAME}</span>
                </Link>

                <nav className="flex items-center gap-1 sm:gap-2">
                    <LanguageSwitcher />
                    <ThemeSwitcher />

                    <Button asChild variant="ghost" size="sm">
                        <Link href={AppRoute.DICTIONARY} aria-label={t("nav.dictionary")}>
                            <BookOpen className="size-4 sm:hidden" />
                            <span className="hidden sm:inline">{t("nav.dictionary")}</span>
                        </Link>
                    </Button>

                    <Button asChild variant="ghost" size="sm">
                        <Link href={AppRoute.PRACTICE} aria-label={t("nav.practice")}>
                            <GraduationCap className="size-4 sm:hidden" />
                            <span className="hidden sm:inline">{t("nav.practice")}</span>
                        </Link>
                    </Button>

                    <Button asChild variant="ghost" size="sm">
                        <Link href={AppRoute.UPLOAD} aria-label={t("nav.upload")}>
                            <FileVideo className="size-4 sm:hidden" />
                            <span className="hidden sm:inline">{t("nav.upload")}</span>
                        </Link>
                    </Button>

                    {status === "loading" && <Skeleton className="size-9 rounded-full" />}

                    {status === "authenticated" && user && (
                        <>
                            <Button asChild variant="ghost" size="sm">
                                <Link href={AppRoute.HISTORY}>{t("nav.history")}</Link>
                            </Button>
                            <UserMenu user={user} />
                        </>
                    )}

                    {status === "unauthenticated" && (
                        <>
                            <Button asChild variant="ghost" size="sm">
                                <Link href={AppRoute.LOGIN}>{t("nav.login")}</Link>
                            </Button>
                            <Button asChild size="sm">
                                <Link href={AppRoute.REGISTER}>{t("nav.register")}</Link>
                            </Button>
                        </>
                    )}
                </nav>
            </div>
        </header>
    );
}
