"use client";

import { useTranslation } from "react-i18next";
import DictionaryBrowser from "@/components/dictionary/DictionaryBrowser";

// The sign dictionary is public: it works for guests and logged-in users alike.
export default function DictionaryPage() {
    const { t } = useTranslation();

    return (
        <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8">
            <div>
                <h1 className="text-2xl font-semibold tracking-tight">{t("dictionary.title")}</h1>
                <p className="mt-1 text-sm text-muted-foreground">{t("dictionary.subtitle")}</p>
            </div>
            <DictionaryBrowser />
        </main>
    );
}
