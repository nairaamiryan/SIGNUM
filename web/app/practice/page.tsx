"use client";

import { useTranslation } from "react-i18next";
import PracticeSession from "@/components/practice/PracticeSession";

// Practice mode is open to both guests and authenticated users.
export default function PracticePage() {
    const { t } = useTranslation();

    return (
        <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8">
            <div>
                <h1 className="text-2xl font-semibold tracking-tight">{t("practice.title")}</h1>
                <p className="mt-1 text-sm text-muted-foreground">{t("practice.subtitle")}</p>
            </div>
            <PracticeSession />
        </main>
    );
}
