export const THEME_STORAGE_KEY = "signum.theme";

export const Theme = {
    LIGHT: "light",
    DARK: "dark",
    SYSTEM: "system",
} as const;

export type ThemePreference = (typeof Theme)[keyof typeof Theme];
export type ResolvedTheme = typeof Theme.LIGHT | typeof Theme.DARK;

export const THEME_PREFERENCES: readonly ThemePreference[] = [
    Theme.LIGHT,
    Theme.DARK,
    Theme.SYSTEM,
];
export const DEFAULT_THEME: ThemePreference = Theme.SYSTEM;

export function isThemePreference(value: unknown): value is ThemePreference {
    return THEME_PREFERENCES.some((theme) => theme === value);
}

export function normalizeTheme(value: unknown): ThemePreference {
    return isThemePreference(value) ? value : DEFAULT_THEME;
}

/** A manual choice always wins; "system" follows the operating system. */
export function resolveTheme(
    preference: ThemePreference,
    systemPrefersDark: boolean,
): ResolvedTheme {
    if (preference === Theme.SYSTEM) return systemPrefersDark ? Theme.DARK : Theme.LIGHT;
    return preference;
}

export function readStoredTheme(): ThemePreference {
    try {
        return normalizeTheme(localStorage.getItem(THEME_STORAGE_KEY));
    } catch {
        return DEFAULT_THEME;
    }
}

export function storeTheme(preference: ThemePreference): void {
    try {
        localStorage.setItem(THEME_STORAGE_KEY, preference);
    } catch {
        // Storage can be unavailable; the choice then lasts until the page is reloaded.
    }
}

/** Sets the class/attribute/color-scheme that globals.css keys the dark tokens on. */
export function applyTheme(
    resolved: ResolvedTheme,
    root: HTMLElement = document.documentElement,
): void {
    root.classList.toggle("dark", resolved === Theme.DARK);
    root.dataset.theme = resolved;
    root.style.colorScheme = resolved;
}

/**
 * Runs in <head> before first paint so a stored choice (or the OS setting) is
 * applied without a light-to-dark flash. Mirrors readStoredTheme + resolveTheme.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var p=localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});if(p!=="light"&&p!=="dark")p="system";var d=p==="dark"||(p==="system"&&window.matchMedia("(prefers-color-scheme: dark)").matches);var r=document.documentElement;r.classList.toggle("dark",d);r.dataset.theme=d?"dark":"light";r.style.colorScheme=d?"dark":"light";}catch(e){}})();`;
