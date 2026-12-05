import { describe, expect, it } from "vitest";
import {
    buildResetUrl,
    cooldownStart,
    generateResetToken,
    hashResetToken,
    resetExpiry,
    resolveAppUrl,
    retentionStart,
} from "./passwordReset";
import {
    PASSWORD_RESET_COOLDOWN_SECONDS,
    PASSWORD_RESET_RETENTION_HOURS,
    PASSWORD_RESET_TTL_MINUTES,
} from "./constants";

const NOW = new Date("2026-12-05T10:00:00.000Z");

describe("reset tokens", () => {
    it("creates long, URL-safe and different tokens", () => {
        const first = generateResetToken();
        const second = generateResetToken();
        expect(first).not.toBe(second);
        expect(first).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    });

    it("stores a SHA-256 hash that is not the token", () => {
        const token = generateResetToken();
        const hash = hashResetToken(token);
        expect(hash).toMatch(/^[0-9a-f]{64}$/);
        expect(hash).not.toContain(token);
        expect(hashResetToken(token)).toBe(hash);
        expect(hashResetToken(`${token}x`)).not.toBe(hash);
    });
});

describe("reset lifetime", () => {
    it("expires within the 15-30 minutes the ticket asks for", () => {
        expect(PASSWORD_RESET_TTL_MINUTES).toBeGreaterThanOrEqual(15);
        expect(PASSWORD_RESET_TTL_MINUTES).toBeLessThanOrEqual(30);
        expect(resetExpiry(NOW).getTime() - NOW.getTime()).toBe(
            PASSWORD_RESET_TTL_MINUTES * 60_000,
        );
    });

    it("counts the cooldown and the retention backwards from now", () => {
        expect(NOW.getTime() - cooldownStart(NOW).getTime()).toBe(
            PASSWORD_RESET_COOLDOWN_SECONDS * 1000,
        );
        expect(NOW.getTime() - retentionStart(NOW).getTime()).toBe(
            PASSWORD_RESET_RETENTION_HOURS * 3_600_000,
        );
    });
});

describe("resolveAppUrl", () => {
    it("uses the configured address without a trailing slash", () => {
        expect(resolveAppUrl(" https://signum.app/ ", true)).toBe("https://signum.app");
    });

    it("falls back to the local server in development only", () => {
        expect(resolveAppUrl(undefined, false)).toBe("http://localhost:3000");
        expect(resolveAppUrl("", false)).toBe("http://localhost:3000");
        expect(resolveAppUrl(undefined, true)).toBeNull();
        expect(resolveAppUrl("  ", true)).toBeNull();
    });
});

describe("buildResetUrl", () => {
    it("points to the reset page with the encoded token", () => {
        expect(buildResetUrl("https://signum.app/", "a b/c")).toBe(
            "https://signum.app/reset-password?token=a%20b%2Fc",
        );
    });
});
