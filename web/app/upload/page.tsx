"use client";

import { useTranslation } from "react-i18next";
import VideoSubtitleGenerator from "@/components/upload/VideoSubtitleGenerator";

export default function UploadPage() {
    const { t } = useTranslation();

    return (
        <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8">
            <div>
                <h1 className="text-2xl font-semibold tracking-tight">{t("upload.title")}</h1>
                <p className="mt-1 text-sm text-muted-foreground">{t("upload.subtitle")}</p>
            </div>
            <VideoSubtitleGenerator />
        </main>
    );
}
