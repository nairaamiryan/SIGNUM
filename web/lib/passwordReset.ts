import { createHash, randomBytes } from "node:crypto";
import {
    AppRoute,
    DEFAULT_DEV_APP_URL,
    PASSWORD_RESET_COOLDOWN_SECONDS,
    PASSWORD_RESET_RETENTION_HOURS,
    PASSWORD_RESET_TOKEN_BYTES,
    PASSWORD_RESET_TTL_MINUTES,
} from "./constants";

// Helpers of the forgotten-password flow (KAN-37). The token is a random secret that is
// only ever sent by email; the database keeps its SHA-256 hash, so a leaked table
// cannot be used to reset a password.

const MS_PER_MINUTE = 60_000;
const MS_PER_SECOND = 1000;
const MS_PER_HOUR = 3_600_000;

export function generateResetToken(): string {
    return randomBytes(PASSWORD_RESET_TOKEN_BYTES).toString("base64url");
}

/** The value stored in the database for a token (a 64-character hex string). */
export function hashResetToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
}

export function resetExpiry(now: Date = new Date()): Date {
    return new Date(now.getTime() + PASSWORD_RESET_TTL_MINUTES * MS_PER_MINUTE);
}

/** Tokens created after this moment are "recent": no new email is sent for them. */
export function cooldownStart(now: Date = new Date()): Date {
    return new Date(now.getTime() - PASSWORD_RESET_COOLDOWN_SECONDS * MS_PER_SECOND);
}

/** Tokens that expired before this moment are deleted. */
export function retentionStart(now: Date = new Date()): Date {
    return new Date(now.getTime() - PASSWORD_RESET_RETENTION_HOURS * MS_PER_HOUR);
}

/**
 * The base URL of the website (`APP_URL`), without a trailing slash. Without it the
 * links of the emails would point nowhere, so production returns null; development
 * falls back to the local server.
 */
export function resolveAppUrl(
    configured: string | undefined,
    isProduction: boolean,
): string | null {
    const value = (configured ?? "").trim().replace(/\/+$/, "");
    if (value) return value;
    return isProduction ? null : DEFAULT_DEV_APP_URL;
}

export function buildResetUrl(appUrl: string, token: string): string {
    return `${appUrl.replace(/\/+$/, "")}${AppRoute.RESET_PASSWORD}?token=${encodeURIComponent(token)}`;
}
