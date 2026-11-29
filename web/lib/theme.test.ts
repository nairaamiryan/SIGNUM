import { beforeEach, describe, expect, it } from "vitest";
import {
    applyTheme,
    DEFAULT_THEME,
    isThemePreference,
    normalizeTheme,
    readStoredTheme,
    resolveTheme,
    storeTheme,
    THEME_INIT_SCRIPT,
    THEME_STORAGE_KEY,
} from "./theme";

describe("theme", () => {
    it("defaults to system", () => {
        expect(DEFAULT_THEME).toBe("system");
        expect(normalizeTheme(undefined)).toBe("system");
        expect(normalizeTheme("purple")).toBe("system");
    });

    it("validates preferences", () => {
        expect(isThemePreference("light")).toBe(true);
        expect(isThemePreference("dark")).toBe(true);
        expect(isThemePreference("system")).toBe(true);
        expect(isThemePreference("auto")).toBe(false);
    });

    it("lets a manual choice override the OS preference", () => {
        expect(resolveTheme("light", true)).toBe("light");
        expect(resolveTheme("dark", false)).toBe("dark");
        expect(resolveTheme("system", true)).toBe("dark");
        expect(resolveTheme("system", false)).toBe("light");
    });

    it("exposes a storage-safe init script keyed on the same storage key", () => {
        expect(THEME_INIT_SCRIPT).toContain(THEME_STORAGE_KEY);
        expect(THEME_INIT_SCRIPT).toContain("prefers-color-scheme: dark");
        expect(() => new Function(THEME_INIT_SCRIPT)).not.toThrow();
    });
});

describe("theme storage and DOM", () => {
    const store = new Map<string, string>();

    beforeEach(() => {
        store.clear();
        const fake = {
            getItem: (key: string) => store.get(key) ?? null,
            setItem: (key: string, value: string) => void store.set(key, value),
        };
        Object.defineProperty(globalThis, "localStorage", { value: fake, configurable: true });
    });

    it("round-trips and rejects bad stored values", () => {
        expect(readStoredTheme()).toBe("system");
        storeTheme("dark");
        expect(readStoredTheme()).toBe("dark");
        store.set(THEME_STORAGE_KEY, "garbage");
        expect(readStoredTheme()).toBe("system");
    });

    it("falls back to system when storage throws", () => {
        Object.defineProperty(globalThis, "localStorage", {
            value: {
                getItem: () => {
                    throw new Error("blocked");
                },
                setItem: () => {
                    throw new Error("blocked");
                },
            },
            configurable: true,
        });
        expect(readStoredTheme()).toBe("system");
        expect(() => storeTheme("light")).not.toThrow();
    });

    it("applies the class, data attribute and color-scheme", () => {
        const classes = new Set<string>();
        const root = {
            classList: {
                toggle: (name: string, on: boolean) =>
                    on ? classes.add(name) : classes.delete(name),
            },
            dataset: {} as Record<string, string>,
            style: {} as Record<string, string>,
        } as unknown as HTMLElement;
        applyTheme("dark", root);
        expect(classes.has("dark")).toBe(true);
        expect(root.dataset.theme).toBe("dark");
        expect(root.style.colorScheme).toBe("dark");
        applyTheme("light", root);
        expect(classes.has("dark")).toBe(false);
        expect(root.dataset.theme).toBe("light");
    });
});
