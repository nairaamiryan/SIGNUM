"use client";

import { useTranslation } from "react-i18next";
import CollectSession from "@/components/collect/CollectSession";

// Guided data collection (KAN-50): signed-in users record landmark sequences of signs.
export default function CollectPage() {
    const { t } = useTranslation();

    return (
        <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8">
            <div>
                <h1 className="text-2xl font-semibold tracking-tight">{t("collect.title")}</h1>
                <p className="mt-1 text-sm text-muted-foreground">{t("collect.subtitle")}</p>
            </div>
            <CollectSession />
        </main>
    );
}
