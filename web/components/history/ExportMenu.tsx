"use client";

import { Download } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ExportFormat } from "@/lib/constants";

export type ExportScope = "filtered" | "all";

interface ExportMenuProps {
    /** Nothing is saved yet. */
    disabled: boolean;
    /** Search or filters are active, so "current results" differ from "all". */
    filtered: boolean;
    /** How many captions the current filters match. */
    resultCount: number;
    busy: boolean;
    onExport: (format: ExportFormat, scope: ExportScope) => void;
}

const FORMATS = [ExportFormat.TXT, ExportFormat.CSV, ExportFormat.JSON] as const;

export default function ExportMenu({
    disabled,
    filtered,
    resultCount,
    busy,
    onExport,
}: ExportMenuProps) {
    const { t } = useTranslation();

    const scopes: { scope: ExportScope; label: string; empty: boolean }[] = [];
    if (filtered) {
        scopes.push({
            scope: "filtered",
            label: t("history.export.current", { count: resultCount }),
            empty: resultCount === 0,
        });
    }
    scopes.push({ scope: "all", label: t("history.export.all"), empty: false });

    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" size="sm" disabled={disabled || busy}>
                    <Download />
                    {busy ? t("history.export.busy") : t("history.export.button")}
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
                {scopes.map(({ scope, label, empty }, index) => (
                    <div key={scope}>
                        {index > 0 && <DropdownMenuSeparator />}
                        <DropdownMenuLabel>{label}</DropdownMenuLabel>
                        {FORMATS.map((format) => (
                            <DropdownMenuItem
                                key={format}
                                disabled={empty}
                                onSelect={() => onExport(format, scope)}
                            >
                                {t(`history.export.formats.${format}`)}
                            </DropdownMenuItem>
                        ))}
                    </div>
                ))}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
