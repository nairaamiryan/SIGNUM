import bcrypt from "bcryptjs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    findOne: vi.fn(),
    issueResetToken: vi.fn(),
    resetPasswordWithToken: vi.fn(),
    sendPasswordResetEmail: vi.fn(),
    afterTasks: [] as Promise<unknown>[],
}));

vi.mock("@/lib/db", () => ({ User: { findOne: mocks.findOne } }));
vi.mock("@/lib/repositories/passwordResets", () => ({
    issueResetToken: mocks.issueResetToken,
    resetPasswordWithToken: mocks.resetPasswordWithToken,
}));
vi.mock("@/lib/email", () => ({ sendPasswordResetEmail: mocks.sendPasswordResetEmail }));
vi.mock("@/lib/logger", () => ({
    logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));
// `after` runs the work after the response; the tests wait for it explicitly.
vi.mock("next/server", async (importOriginal) => ({
    ...(await importOriginal<typeof import("next/server")>()),
    after: (task: () => Promise<unknown>) => {
        mocks.afterTasks.push(Promise.resolve().then(task));
    },
}));

import { POST as forgotPassword } from "@/app/api/auth/forgot-password/route";
import { POST as resetPassword } from "@/app/api/auth/reset-password/route";

function jsonRequest(url: string, body: unknown): Request {
    return new Request(`http://localhost${url}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: typeof body === "string" ? body : JSON.stringify(body),
    });
}

const user = (passwordHash: string | null) => ({
    get: () => ({ id: "user-1", email: "naira@example.com", passwordHash }),
});

async function forgot(body: unknown) {
    const response = await forgotPassword(jsonRequest("/api/auth/forgot-password", body));
    await Promise.all(mocks.afterTasks);
    return { status: response.status, body: await response.json() };
}

beforeEach(() => {
    vi.clearAllMocks();
    mocks.afterTasks.length = 0;
    mocks.issueResetToken.mockResolvedValue("raw-token");
    mocks.sendPasswordResetEmail.mockResolvedValue("sent");
});

describe("POST /api/auth/forgot-password", () => {
    it("sends the reset email for an account with a password", async () => {
        mocks.findOne.mockResolvedValue(user("hash"));

        const result = await forgot({ email: "naira@example.com", language: "hy-WM" });

        expect(result).toEqual({ status: 200, body: { success: true } });
        expect(mocks.issueResetToken).toHaveBeenCalledWith("user-1");
        expect(mocks.sendPasswordResetEmail).toHaveBeenCalledWith({
            to: "naira@example.com",
            token: "raw-token",
            language: "hy-WM",
        });
    });

    it("answers the same way for an unknown email and sends nothing", async () => {
        mocks.findOne.mockResolvedValue(user("hash"));
        const known = await forgot({ email: "naira@example.com" });

        vi.clearAllMocks();
        mocks.afterTasks.length = 0;
        mocks.findOne.mockResolvedValue(null);
        const unknown = await forgot({ email: "nobody@example.com" });

        expect(unknown).toEqual(known);
        expect(mocks.issueResetToken).not.toHaveBeenCalled();
        expect(mocks.sendPasswordResetEmail).not.toHaveBeenCalled();
    });

    it("sends nothing to an account that only signs in with Google", async () => {
        mocks.findOne.mockResolvedValue(user(null));

        const result = await forgot({ email: "naira@example.com" });

        expect(result).toEqual({ status: 200, body: { success: true } });
        expect(mocks.issueResetToken).not.toHaveBeenCalled();
    });

    it("sends no second email while the cooldown lasts", async () => {
        mocks.findOne.mockResolvedValue(user("hash"));
        mocks.issueResetToken.mockResolvedValue(null);

        const result = await forgot({ email: "naira@example.com" });

        expect(result.status).toBe(200);
        expect(mocks.sendPasswordResetEmail).not.toHaveBeenCalled();
    });

    it("still answers 200 when the email cannot be sent", async () => {
        mocks.findOne.mockResolvedValue(user("hash"));
        mocks.sendPasswordResetEmail.mockRejectedValue(new Error("Resend is down"));

        const result = await forgot({ email: "naira@example.com" });

        expect(result).toEqual({ status: 200, body: { success: true } });
    });

    it("rejects a malformed email and a body that is not JSON", async () => {
        expect((await forgot({ email: "not-an-email" })).status).toBe(400);
        expect((await forgot("{oops")).status).toBe(400);
        expect(mocks.findOne).not.toHaveBeenCalled();
    });
});

describe("POST /api/auth/reset-password", () => {
    const reset = (body: unknown) => resetPassword(jsonRequest("/api/auth/reset-password", body));

    it("stores a bcrypt hash of the new password", async () => {
        mocks.resetPasswordWithToken.mockResolvedValue("user-1");

        const response = await reset({ token: "raw-token", password: "newpass123" });

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ success: true });
        const [token, hash] = mocks.resetPasswordWithToken.mock.calls[0];
        expect(token).toBe("raw-token");
        expect(hash).not.toContain("newpass123");
        expect(await bcrypt.compare("newpass123", hash)).toBe(true);
    });

    it("refuses an unknown, expired or used token with one answer", async () => {
        mocks.resetPasswordWithToken.mockResolvedValue(null);

        const response = await reset({ token: "old-token", password: "newpass123" });

        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({
            error: "The reset link is invalid or has expired",
            code: "INVALID_RESET_TOKEN",
        });
    });

    it("rejects a weak password before touching the token", async () => {
        const response = await reset({ token: "raw-token", password: "onlyletters" });

        expect(response.status).toBe(400);
        expect((await response.json()).code).toBeUndefined();
        expect(mocks.resetPasswordWithToken).not.toHaveBeenCalled();
    });

    it("rejects a body that is not JSON", async () => {
        expect((await reset("{oops")).status).toBe(400);
        expect(mocks.resetPasswordWithToken).not.toHaveBeenCalled();
    });
});
