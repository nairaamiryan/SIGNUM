import { beforeEach, describe, expect, it, vi } from "vitest";

const { sendMock, errorLog, infoLog } = vi.hoisted(() => ({
    sendMock: vi.fn(),
    errorLog: vi.fn(),
    infoLog: vi.fn(),
}));

vi.mock("resend", () => ({
    Resend: class {
        emails = { send: sendMock };
    },
}));
vi.mock("./logger", () => ({
    logger: { error: errorLog, info: infoLog, warn: vi.fn(), debug: vi.fn() },
}));

import { sendPasswordResetEmail } from "./email";
import { Language } from "./constants";

const message = { to: "naira@example.com", token: "secret-token", language: Language.HY_AM };

function env(values: Record<string, string>): NodeJS.ProcessEnv {
    return values as NodeJS.ProcessEnv;
}

beforeEach(() => {
    vi.clearAllMocks();
});

describe("sendPasswordResetEmail without an API key", () => {
    it("only logs the link in development", async () => {
        const result = await sendPasswordResetEmail(message, env({ NODE_ENV: "development" }));

        expect(result).toBe("logged");
        expect(sendMock).not.toHaveBeenCalled();
        expect(infoLog.mock.calls[0][1]).toContain(
            "http://localhost:3000/reset-password?token=secret-token",
        );
    });

    it("sends nothing and never logs the link in production", async () => {
        const result = await sendPasswordResetEmail(
            message,
            env({ NODE_ENV: "production", APP_URL: "https://signum.app" }),
        );

        expect(result).toBe("failed");
        expect(sendMock).not.toHaveBeenCalled();
        expect(infoLog).not.toHaveBeenCalled();
        expect(JSON.stringify(errorLog.mock.calls)).not.toContain("secret-token");
    });

    it("does not send when production has no APP_URL", async () => {
        const result = await sendPasswordResetEmail(
            message,
            env({ NODE_ENV: "production", RESEND_API_KEY: "re_123" }),
        );
        expect(result).toBe("failed");
        expect(sendMock).not.toHaveBeenCalled();
    });
});

describe("sendPasswordResetEmail with an API key", () => {
    const configured = env({
        NODE_ENV: "production",
        RESEND_API_KEY: "re_123",
        EMAIL_FROM: "SIGNUM <no-reply@signum.app>",
        APP_URL: "https://signum.app/",
    });

    it("sends the email through Resend", async () => {
        sendMock.mockResolvedValue({ data: { id: "1" }, error: null });

        const result = await sendPasswordResetEmail(message, configured);

        expect(result).toBe("sent");
        const payload = sendMock.mock.calls[0][0];
        expect(payload.from).toBe("SIGNUM <no-reply@signum.app>");
        expect(payload.to).toBe("naira@example.com");
        expect(payload.text).toContain("https://signum.app/reset-password?token=secret-token");
        expect(payload.html).toContain("https://signum.app/reset-password?token=secret-token");
    });

    it("reports a refusal of Resend without leaking the token", async () => {
        sendMock.mockResolvedValue({ data: null, error: { message: "domain not verified" } });

        expect(await sendPasswordResetEmail(message, configured)).toBe("failed");
        expect(JSON.stringify(errorLog.mock.calls)).toContain("domain not verified");
        expect(JSON.stringify(errorLog.mock.calls)).not.toContain("secret-token");
    });

    it("reports an exception instead of throwing", async () => {
        sendMock.mockRejectedValue(new Error("network down"));
        expect(await sendPasswordResetEmail(message, configured)).toBe("failed");
    });
});
