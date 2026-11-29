import { ApiRoute, ERROR_MESSAGES, HttpStatus, ProfileErrorCode } from "./constants";
import { toAuthUser } from "./authClient";
import type { AuthUser } from "./types";

/** A refused profile request: the HTTP status and the optional machine-readable code. */
export class ProfileRequestError extends Error {
    constructor(
        public readonly status: number,
        public readonly code?: string,
    ) {
        super(ERROR_MESSAGES.PROFILE_REQUEST_FAILED);
        this.name = "ProfileRequestError";
    }
}

type UserPayload = Partial<AuthUser> & { id: string; email: string };

async function send(url: string, token: string, init: RequestInit): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    const response = await fetch(url, { ...init, headers });
    if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { code?: unknown } | null;
        throw new ProfileRequestError(
            response.status,
            typeof body?.code === "string" ? body.code : undefined,
        );
    }
    return response;
}

function sendJson(url: string, token: string, method: string, body: unknown): Promise<Response> {
    return send(url, token, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });
}

async function readUser(response: Response): Promise<AuthUser> {
    return toAuthUser((await response.json()) as UserPayload);
}

export interface ProfileChanges {
    name?: string;
    email?: string;
    /** Required together with `email` for accounts that have a password. */
    currentPassword?: string;
}

export async function updateProfileRequest(
    token: string,
    changes: ProfileChanges,
): Promise<AuthUser> {
    return readUser(await sendJson(ApiRoute.ME, token, "PATCH", changes));
}

export async function uploadAvatarRequest(token: string, image: Blob): Promise<AuthUser> {
    const form = new FormData();
    form.append("file", image, "avatar");
    return readUser(await send(ApiRoute.AVATAR, token, { method: "POST", body: form }));
}

export async function removeAvatarRequest(token: string): Promise<AuthUser> {
    return readUser(await send(ApiRoute.AVATAR, token, { method: "DELETE" }));
}

export async function changePasswordRequest(
    token: string,
    values: { currentPassword: string; newPassword: string },
): Promise<void> {
    await sendJson(ApiRoute.PASSWORD, token, "PATCH", values);
}

/** i18n key of the message that explains a failed profile request. */
export function profileErrorKey(error: unknown): string {
    if (error instanceof ProfileRequestError) {
        if (error.code === ProfileErrorCode.INVALID_CURRENT_PASSWORD) {
            return "profile.errors.currentPasswordWrong";
        }
        if (error.code === ProfileErrorCode.EMAIL_MANAGED_BY_PROVIDER) {
            return "profile.errors.emailManaged";
        }
        if (error.code === ProfileErrorCode.NO_LOCAL_PASSWORD) {
            return "profile.errors.noPassword";
        }
        if (error.code === ProfileErrorCode.PASSWORD_UNCHANGED) {
            return "profile.validation.passwordUnchanged";
        }
        switch (error.status) {
            case HttpStatus.CONFLICT:
                return "auth.errors.emailTaken";
            case HttpStatus.PAYLOAD_TOO_LARGE:
                return "profile.avatar.errors.tooLarge";
            case HttpStatus.UNSUPPORTED_MEDIA_TYPE:
                return "profile.avatar.errors.type";
            case HttpStatus.BAD_REQUEST:
                return "auth.errors.invalidInput";
            default:
                return "auth.errors.generic";
        }
    }
    if (error instanceof TypeError) return "auth.errors.network";
    return "auth.errors.generic";
}
