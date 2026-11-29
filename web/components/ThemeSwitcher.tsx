"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useTheme } from "@/components/ThemeProvider";
import { Button } from "@/components/ui/button";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { isThemePreference, THEME_PREFERENCES, Theme, type ThemePreference } from "@/lib/theme";

const ICONS: Record<ThemePreference, typeof Sun> = {
    [Theme.LIGHT]: Sun,
    [Theme.DARK]: Moon,
    [Theme.SYSTEM]: Monitor,
};

export default function ThemeSwitcher() {
    const { t } = useTranslation();
    const { theme, setTheme } = useTheme();
    const CurrentIcon = ICONS[theme];

    const handleChange = (value: string) => {
        if (isThemePreference(value)) setTheme(value);
    };

    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`${t("nav.theme")}: ${t(`theme.${theme}`)}`}
                    title={t("nav.theme")}
                >
                    <CurrentIcon />
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
                <DropdownMenuRadioGroup value={theme} onValueChange={handleChange}>
                    {THEME_PREFERENCES.map((preference) => {
                        const Icon = ICONS[preference];
                        return (
                            <DropdownMenuRadioItem key={preference} value={preference}>
                                <Icon className="size-4" />
                                {t(`theme.${preference}`)}
                            </DropdownMenuRadioItem>
                        );
                    })}
                </DropdownMenuRadioGroup>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
