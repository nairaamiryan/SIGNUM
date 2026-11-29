"use client";

import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useSyncExternalStore,
} from "react";
import {
    applyTheme,
    DEFAULT_THEME,
    readStoredTheme,
    resolveTheme,
    storeTheme,
    THEME_STORAGE_KEY,
    type ResolvedTheme,
    type ThemePreference,
} from "@/lib/theme";

const DARK_QUERY = "(prefers-color-scheme: dark)";

interface ThemeContextValue {
    /** What the user picked: light, dark or system. */
    theme: ThemePreference;
    /** What is actually shown right now. */
    resolvedTheme: ResolvedTheme;
    setTheme: (theme: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

const preferenceListeners = new Set<() => void>();

function subscribePreference(listener: () => void): () => void {
    preferenceListeners.add(listener);
    const onStorage = (event: StorageEvent) => {
        if (event.key === THEME_STORAGE_KEY || event.key === null) listener();
    };
    window.addEventListener("storage", onStorage);
    return () => {
        preferenceListeners.delete(listener);
        window.removeEventListener("storage", onStorage);
    };
}

function subscribeSystemDark(listener: () => void): () => void {
    const query = window.matchMedia(DARK_QUERY);
    query.addEventListener("change", listener);
    return () => query.removeEventListener("change", listener);
}

const getSystemDark = () => window.matchMedia(DARK_QUERY).matches;

export function ThemeProvider({ children }: { children: React.ReactNode }) {
    const theme = useSyncExternalStore(subscribePreference, readStoredTheme, () => DEFAULT_THEME);
    const systemDark = useSyncExternalStore(subscribeSystemDark, getSystemDark, () => false);
    const resolvedTheme = resolveTheme(theme, systemDark);

    useEffect(() => {
        applyTheme(resolvedTheme);
    }, [resolvedTheme]);

    const setTheme = useCallback((next: ThemePreference) => {
        storeTheme(next);
        preferenceListeners.forEach((listener) => listener());
    }, []);

    const value = useMemo(
        () => ({ theme, resolvedTheme, setTheme }),
        [theme, resolvedTheme, setTheme],
    );

    return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
    const context = useContext(ThemeContext);
    if (!context) throw new Error("useTheme must be used inside <ThemeProvider>");
    return context;
}
