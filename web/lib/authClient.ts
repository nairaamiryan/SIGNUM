import { ApiRoute, ERROR_MESSAGES, HttpStatus, ResetErrorCode, type Language } from "./constants";
import type { AuthSession, AuthUser } from "./types";
import type { LoginFormValues, RegisterFormValues } from "./schemas";

export class AuthRequestError extends Error {
    constructor(
        public readonly status: number,
        /** Machine-readable reason from the error body, when the server gave one. */
        public readonly code?: string,
    ) {
        super(ERROR_MESSAGES.AUTH_REQUEST_FAILED);
        this.name = "AuthRequestError";
    }
}

export function toAuthUser(data: Partial<AuthUser> & { id: string; email: string }): AuthUser {
    return {
        id: data.id,
        email: data.email,
        name: data.name ?? null,
        avatarUrl: data.avatarUrl ?? null,
        autoSave: data.autoSave === true,
        feedbackOptIn: data.feedbackOptIn === true,
        authProvider: data.authProvider === "google" ? "google" : "local",
        hasPassword: data.hasPassword !== false,
    };
}

async function request<T>(url: string, init: RequestInit): Promise<T> {
    const response = await fetch(url, init);
    if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        const code = (body as { code?: unknown } | null)?.code;
        throw new AuthRequestError(response.status, typeof code === "string" ? code : undefined);
    }
    return (await response.json()) as T;
}

function postJson<T = { token: string; user: AuthUser }>(url: string, body: unknown): Promise<T> {
    return request<T>(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });
}

async function toSession(result: Promise<{ token: string; user: AuthUser }>): Promise<AuthSession> {
    const { token, user } = await result;
    return { token, user: toAuthUser(user) };
}

export function loginRequest(values: LoginFormValues): Promise<AuthSession> {
    return toSession(postJson(ApiRoute.LOGIN, values));
}

export function registerRequest(values: RegisterFormValues): Promise<AuthSession> {
    const { name, email, password } = values;
    return toSession(postJson(ApiRoute.REGISTER, { name, email, password }));
}

export function googleLoginRequest(credential: string): Promise<AuthSession> {
    return toSession(postJson(ApiRoute.GOOGLE, { credential }));
}

/** Asks for a password reset email. The server answers the same way for every account. */
export async function forgotPasswordRequest(email: string, language: Language): Promise<void> {
    await postJson<{ success: boolean }>(ApiRoute.FORGOT_PASSWORD, { email, language });
}

/** Sets a new password with the token from the reset email. */
export async function resetPasswordRequest(token: string, password: string): Promise<void> {
    await postJson<{ success: boolean }>(ApiRoute.RESET_PASSWORD, { token, password });
}

export async function fetchCurrentUser(token: string): Promise<AuthUser> {
    const data = await request<Partial<AuthUser> & { id: string; email: string }>(ApiRoute.ME, {
        headers: { Authorization: `Bearer ${token}` },
    });
    return toAuthUser(data);
}

/** Changes the account settings of the signed-in user and returns the updated profile. */
export async function updateCurrentUser(
    token: string,
    changes: { autoSave?: boolean; feedbackOptIn?: boolean },
): Promise<AuthUser> {
    const data = await request<Partial<AuthUser> & { id: string; email: string }>(ApiRoute.ME, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(changes),
    });
    return toAuthUser(data);
}

export type AuthMethod = "password" | "google";

/** i18n key of the message that explains an authentication failure to the user. */
export function authErrorKey(error: unknown, method: AuthMethod): string {
    if (error instanceof AuthRequestError) {
        switch (error.status) {
            case HttpStatus.BAD_REQUEST:
                return "auth.errors.invalidInput";
            case HttpStatus.UNAUTHORIZED:
                return method === "google"
                    ? "auth.errors.googleFailed"
                    : "auth.errors.invalidCredentials";
            case HttpStatus.CONFLICT:
                return "auth.errors.emailTaken";
            case HttpStatus.SERVICE_UNAVAILABLE:
                return method === "google"
                    ? "auth.errors.googleUnavailable"
                    : "auth.errors.generic";
            default:
                return "auth.errors.generic";
        }
    }
    // fetch() rejects with a TypeError when the server cannot be reached.
    if (error instanceof TypeError) return "auth.errors.network";
    return "auth.errors.generic";
}

/** i18n key of the message that explains why a password could not be reset. */
export function resetErrorKey(error: unknown): string {
    if (error instanceof AuthRequestError) {
        if (error.code === ResetErrorCode.INVALID_TOKEN) return "auth.errors.invalidResetToken";
        if (error.status === HttpStatus.BAD_REQUEST) return "auth.errors.invalidInput";
        return "auth.errors.generic";
    }
    if (error instanceof TypeError) return "auth.errors.network";
    return "auth.errors.generic";
}
