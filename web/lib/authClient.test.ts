import { afterEach, describe, expect, it, vi } from "vitest";
import {
    AuthRequestError,
    authErrorKey,
    forgotPasswordRequest,
    googleLoginRequest,
    loginRequest,
    resetErrorKey,
    resetPasswordRequest,
} from "./authClient";
import { ApiRoute, ResetErrorCode } from "./constants";

function mockFetch(status: number, body: unknown = {}) {
    const fetchMock = vi.fn().mockResolvedValue({
        ok: status >= 200 && status < 300,
        status,
        json: async () => body,
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("auth requests", () => {
    it("sends the credentials and returns the session", async () => {
        const fetchMock = mockFetch(200, {
            token: "jwt",
            user: { id: "1", email: "a@b.am", name: null },
        });

        const session = await loginRequest({ email: "a@b.am", password: "secret" });

        expect(fetchMock).toHaveBeenCalledWith(
            ApiRoute.LOGIN,
            expect.objectContaining({ method: "POST" }),
        );
        expect(session).toEqual({
            token: "jwt",
            user: {
                id: "1",
                email: "a@b.am",
                name: null,
                avatarUrl: null,
                autoSave: false,
                feedbackOptIn: false,
                authProvider: "local",
                hasPassword: true,
            },
        });
    });

    it("sends the Google credential", async () => {
        const fetchMock = mockFetch(200, { token: "jwt", user: { id: "1", email: "a@b.am" } });
        await googleLoginRequest("google-id-token");
        const init = fetchMock.mock.calls[0][1] as RequestInit;
        expect(fetchMock.mock.calls[0][0]).toBe(ApiRoute.GOOGLE);
        expect(JSON.parse(init.body as string)).toEqual({ credential: "google-id-token" });
    });

    it("throws an AuthRequestError with the HTTP status", async () => {
        mockFetch(401);
        await expect(loginRequest({ email: "a@b.am", password: "x" })).rejects.toMatchObject({
            name: "AuthRequestError",
            status: 401,
        });
    });
});

describe("authErrorKey", () => {
    it("explains wrong credentials for a password login", () => {
        expect(authErrorKey(new AuthRequestError(401), "password")).toBe(
            "auth.errors.invalidCredentials",
        );
    });

    it("explains a Google failure separately", () => {
        expect(authErrorKey(new AuthRequestError(401), "google")).toBe("auth.errors.googleFailed");
        expect(authErrorKey(new AuthRequestError(503), "google")).toBe(
            "auth.errors.googleUnavailable",
        );
    });

    it("maps the other statuses", () => {
        expect(authErrorKey(new AuthRequestError(409), "password")).toBe("auth.errors.emailTaken");
        expect(authErrorKey(new AuthRequestError(400), "password")).toBe(
            "auth.errors.invalidInput",
        );
        expect(authErrorKey(new AuthRequestError(500), "password")).toBe("auth.errors.generic");
    });

    it("recognizes a network failure", () => {
        expect(authErrorKey(new TypeError("Failed to fetch"), "password")).toBe(
            "auth.errors.network",
        );
    });
});

describe("password reset requests", () => {
    it("asks for the reset email with the language of the site", async () => {
        const fetchMock = mockFetch(200, { success: true });

        await forgotPasswordRequest("naira@example.com", "hy-WM");

        expect(fetchMock).toHaveBeenCalledWith(
            ApiRoute.FORGOT_PASSWORD,
            expect.objectContaining({
                method: "POST",
                body: JSON.stringify({ email: "naira@example.com", language: "hy-WM" }),
            }),
        );
    });

    it("sets the new password with the token", async () => {
        const fetchMock = mockFetch(200, { success: true });

        await resetPasswordRequest("tok", "newpass123");

        expect(fetchMock).toHaveBeenCalledWith(
            ApiRoute.RESET_PASSWORD,
            expect.objectContaining({
                body: JSON.stringify({ token: "tok", password: "newpass123" }),
            }),
        );
    });

    it("keeps the code of a refused reset", async () => {
        mockFetch(400, { error: "bad", code: ResetErrorCode.INVALID_TOKEN });

        const error = await resetPasswordRequest("tok", "newpass123").catch((e: unknown) => e);

        expect(error).toBeInstanceOf(AuthRequestError);
        expect((error as AuthRequestError).status).toBe(400);
        expect((error as AuthRequestError).code).toBe(ResetErrorCode.INVALID_TOKEN);
    });

    it("tolerates an error body that is not JSON", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue({
                ok: false,
                status: 502,
                json: async () => {
                    throw new SyntaxError("bad json");
                },
            }),
        );

        const error = await forgotPasswordRequest("a@b.am", "hy-AM").catch((e: unknown) => e);

        expect((error as AuthRequestError).status).toBe(502);
        expect((error as AuthRequestError).code).toBeUndefined();
    });
});

describe("resetErrorKey", () => {
    it("tells an invalid or expired link from invalid input", () => {
        expect(resetErrorKey(new AuthRequestError(400, ResetErrorCode.INVALID_TOKEN))).toBe(
            "auth.errors.invalidResetToken",
        );
        expect(resetErrorKey(new AuthRequestError(400))).toBe("auth.errors.invalidInput");
        expect(resetErrorKey(new AuthRequestError(500))).toBe("auth.errors.generic");
    });

    it("reports a network failure", () => {
        expect(resetErrorKey(new TypeError("Failed to fetch"))).toBe("auth.errors.network");
        expect(resetErrorKey(new Error("x"))).toBe("auth.errors.generic");
    });
});
