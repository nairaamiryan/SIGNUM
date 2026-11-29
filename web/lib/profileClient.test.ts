import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiRoute, ProfileErrorCode } from "./constants";
import {
    changePasswordRequest,
    ProfileRequestError,
    profileErrorKey,
    removeAvatarRequest,
    updateProfileRequest,
    uploadAvatarRequest,
} from "./profileClient";

function mockFetch(status: number, body?: unknown) {
    const fetchMock = vi.fn().mockResolvedValue({
        ok: status >= 200 && status < 300,
        status,
        json: () => Promise.resolve(body),
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe("profile requests", () => {
    it("patches the profile with the bearer token and maps the user", async () => {
        const fetchMock = mockFetch(200, {
            id: "1",
            email: "new@b.am",
            name: "N",
            authProvider: "local",
            hasPassword: true,
        });
        const user = await updateProfileRequest("jwt", {
            email: "new@b.am",
            currentPassword: "pw",
        });

        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(ApiRoute.ME);
        expect(init.method).toBe("PATCH");
        expect((init.headers as Headers).get("Authorization")).toBe("Bearer jwt");
        expect(JSON.parse(init.body as string)).toEqual({
            email: "new@b.am",
            currentPassword: "pw",
        });
        expect(user).toMatchObject({ email: "new@b.am", avatarUrl: null, hasPassword: true });
    });

    it("uploads the picture as multipart form data", async () => {
        const fetchMock = mockFetch(200, { id: "1", email: "a@b.am", avatarUrl: "data:x" });
        const user = await uploadAvatarRequest("jwt", new Blob(["x"], { type: "image/png" }));

        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(ApiRoute.AVATAR);
        expect(init.method).toBe("POST");
        expect(init.body).toBeInstanceOf(FormData);
        expect((init.body as FormData).get("file")).toBeInstanceOf(Blob);
        expect(user.avatarUrl).toBe("data:x");
    });

    it("removes the picture", async () => {
        const fetchMock = mockFetch(200, { id: "1", email: "a@b.am", avatarUrl: null });
        await removeAvatarRequest("jwt");
        expect(fetchMock.mock.calls[0][0]).toBe(ApiRoute.AVATAR);
        expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe("DELETE");
    });

    it("sends both passwords when changing the password", async () => {
        const fetchMock = mockFetch(200, { success: true });
        await changePasswordRequest("jwt", { currentPassword: "a", newPassword: "b" });
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(ApiRoute.PASSWORD);
        expect(JSON.parse(init.body as string)).toEqual({ currentPassword: "a", newPassword: "b" });
    });

    it("throws the status and the code of a refused request", async () => {
        mockFetch(403, { error: "no", code: ProfileErrorCode.INVALID_CURRENT_PASSWORD });
        await expect(
            changePasswordRequest("jwt", { currentPassword: "a", newPassword: "b" }),
        ).rejects.toMatchObject({
            name: "ProfileRequestError",
            status: 403,
            code: ProfileErrorCode.INVALID_CURRENT_PASSWORD,
        });
    });
});

describe("profileErrorKey", () => {
    it("explains each refusal", () => {
        const key = (status: number, code?: string) =>
            profileErrorKey(new ProfileRequestError(status, code));
        expect(key(403, ProfileErrorCode.INVALID_CURRENT_PASSWORD)).toBe(
            "profile.errors.currentPasswordWrong",
        );
        expect(key(403, ProfileErrorCode.EMAIL_MANAGED_BY_PROVIDER)).toBe(
            "profile.errors.emailManaged",
        );
        expect(key(403, ProfileErrorCode.NO_LOCAL_PASSWORD)).toBe("profile.errors.noPassword");
        expect(key(409)).toBe("auth.errors.emailTaken");
        expect(key(413)).toBe("profile.avatar.errors.tooLarge");
        expect(key(415)).toBe("profile.avatar.errors.type");
        expect(key(400)).toBe("auth.errors.invalidInput");
        expect(key(500)).toBe("auth.errors.generic");
        expect(profileErrorKey(new TypeError("fetch failed"))).toBe("auth.errors.network");
    });
});
