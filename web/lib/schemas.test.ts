import { describe, expect, it } from "vitest";
import {
    changePasswordFormSchema,
    changePasswordSchema,
    createCustomGestureSchema,
    forgotPasswordFormSchema,
    forgotPasswordSchema,
    googleAuthSchema,
    isStrongPassword,
    loginFormSchema,
    makeAccountFormSchema,
    practiceAttemptSchema,
    registerFormSchema,
    renameCustomGestureSchema,
    resetPasswordFormSchema,
    resetPasswordSchema,
    ttsRequestSchema,
    registerSchema,
    captionSchema,
    saveCaptionSchema,
    updateUserSchema,
} from "./schemas";

const validRegistration = {
    name: "Naira",
    email: "naira@example.com",
    password: "password123",
    confirmPassword: "password123",
};

function firstMessage(result: { success: boolean; error?: { issues: { message: string }[] } }) {
    return result.error?.issues[0]?.message;
}

describe("loginFormSchema", () => {
    it("accepts an email and a password", () => {
        expect(loginFormSchema.safeParse({ email: "a@b.am", password: "x" }).success).toBe(true);
    });

    it("asks for the email when it is empty", () => {
        const result = loginFormSchema.safeParse({ email: "  ", password: "x" });
        expect(firstMessage(result)).toBe("auth.validation.emailRequired");
    });

    it("rejects an invalid email", () => {
        const result = loginFormSchema.safeParse({ email: "not-an-email", password: "x" });
        expect(firstMessage(result)).toBe("auth.validation.emailInvalid");
    });

    it("asks for the password when it is empty", () => {
        const result = loginFormSchema.safeParse({ email: "a@b.am", password: "" });
        expect(firstMessage(result)).toBe("auth.validation.passwordRequired");
    });
});

describe("registerFormSchema", () => {
    it("accepts valid values", () => {
        expect(registerFormSchema.safeParse(validRegistration).success).toBe(true);
    });

    it("requires a name", () => {
        const result = registerFormSchema.safeParse({ ...validRegistration, name: " " });
        expect(firstMessage(result)).toBe("auth.validation.nameRequired");
    });

    it("rejects a short password", () => {
        const result = registerFormSchema.safeParse({
            ...validRegistration,
            password: "short",
            confirmPassword: "short",
        });
        expect(firstMessage(result)).toBe("auth.validation.passwordTooShort");
    });

    it("reports different passwords on the confirmation field", () => {
        const result = registerFormSchema.safeParse({
            ...validRegistration,
            confirmPassword: "different123",
        });
        expect(result.success).toBe(false);
        const issue = result.error?.issues[0];
        expect(issue?.message).toBe("auth.validation.passwordsMismatch");
        expect(issue?.path).toEqual(["confirmPassword"]);
    });
});

describe("API schemas", () => {
    it("keeps the name optional on the server", () => {
        expect(registerSchema.safeParse({ email: "a@b.am", password: "password123" }).success).toBe(
            true,
        );
    });

    it("requires a credential for Google sign-in", () => {
        expect(googleAuthSchema.safeParse({}).success).toBe(false);
        expect(googleAuthSchema.safeParse({ credential: "" }).success).toBe(false);
        expect(googleAuthSchema.safeParse({ credential: "token" }).success).toBe(true);
    });
});

describe("isStrongPassword", () => {
    it("needs the minimum length, a letter and a digit", () => {
        expect(isStrongPassword("abc12345")).toBe(true);
        expect(isStrongPassword("Գաղտնաբառ1")).toBe(true);
        expect(isStrongPassword("abc1234")).toBe(false);
        expect(isStrongPassword("abcdefgh")).toBe(false);
        expect(isStrongPassword("12345678")).toBe(false);
    });
});

describe("profile schemas", () => {
    it("accepts a name, an email or the auto-save flag, but not an empty update", () => {
        expect(updateUserSchema.safeParse({ name: " Naira " }).data?.name).toBe("Naira");
        expect(updateUserSchema.safeParse({ email: "new@example.com" }).success).toBe(true);
        expect(updateUserSchema.safeParse({ feedbackOptIn: true }).data).toEqual({
            feedbackOptIn: true,
        });
        expect(updateUserSchema.safeParse({ feedbackOptIn: "yes" }).success).toBe(false);
        expect(updateUserSchema.safeParse({ autoSave: true }).success).toBe(true);
        expect(updateUserSchema.safeParse({}).success).toBe(false);
        expect(updateUserSchema.safeParse({ currentPassword: "x" }).success).toBe(false);
        expect(updateUserSchema.safeParse({ email: "not-an-email" }).success).toBe(false);
        expect(updateUserSchema.safeParse({ name: "   " }).success).toBe(false);
    });

    it("checks the strength of the new password on the server", () => {
        expect(
            changePasswordSchema.safeParse({ currentPassword: "old", newPassword: "weakpass" })
                .success,
        ).toBe(false);
        expect(
            changePasswordSchema.safeParse({ currentPassword: "old", newPassword: "strong123" })
                .success,
        ).toBe(true);
    });

    it("requires the current password only when a password account changes its email", () => {
        const schema = makeAccountFormSchema("a@b.am", true);
        const same = schema.safeParse({ name: "N", email: "a@b.am", currentPassword: "" });
        expect(same.success).toBe(true);

        const changed = schema.safeParse({ name: "N", email: "c@d.am", currentPassword: "" });
        expect(changed.success).toBe(false);
        expect(changed.error?.issues[0]).toMatchObject({
            path: ["currentPassword"],
            message: "profile.validation.currentPasswordRequired",
        });
        expect(
            schema.safeParse({ name: "N", email: "c@d.am", currentPassword: "pw" }).success,
        ).toBe(true);
    });

    it("never asks for a password when the email is read-only", () => {
        const schema = makeAccountFormSchema("a@b.am", false);
        expect(schema.safeParse({ name: "N", email: "a@b.am", currentPassword: "" }).success).toBe(
            true,
        );
    });

    it("validates the change-password form", () => {
        const valid = {
            currentPassword: "old-pass1",
            newPassword: "new-pass2",
            confirmPassword: "new-pass2",
        };
        expect(changePasswordFormSchema.safeParse(valid).success).toBe(true);

        const weak = changePasswordFormSchema.safeParse({
            ...valid,
            newPassword: "newpasswd",
            confirmPassword: "newpasswd",
        });
        expect(weak.error?.issues[0]?.message).toBe("profile.validation.passwordWeak");

        const mismatch = changePasswordFormSchema.safeParse({ ...valid, confirmPassword: "x" });
        expect(mismatch.error?.issues[0]).toMatchObject({
            path: ["confirmPassword"],
            message: "auth.validation.passwordsMismatch",
        });

        const same = changePasswordFormSchema.safeParse({
            currentPassword: "same-pass1",
            newPassword: "same-pass1",
            confirmPassword: "same-pass1",
        });
        expect(same.error?.issues[0]?.message).toBe("profile.validation.passwordUnchanged");
    });
});

describe("caption language", () => {
    const base = { sessionId: "11111111-1111-4111-8111-111111111111", text: "T", glosses: ["A"] };

    it("defaults to Western Armenian", () => {
        expect(saveCaptionSchema.parse(base).language).toBe("hy-WM");
        expect(captionSchema.parse({ text: "T", glosses: ["A"] }).language).toBe("hy-WM");
    });

    it("accepts both variants and rejects anything else", () => {
        expect(saveCaptionSchema.parse({ ...base, language: "hy-AM" }).language).toBe("hy-AM");
        expect(saveCaptionSchema.safeParse({ ...base, language: "en" }).success).toBe(false);
    });
});

describe("practiceAttemptSchema", () => {
    it("accepts boolean passed flag and rejects invalid payloads", () => {
        expect(practiceAttemptSchema.safeParse({ passed: true }).success).toBe(true);
        expect(practiceAttemptSchema.safeParse({ passed: false }).success).toBe(true);
        expect(practiceAttemptSchema.safeParse({}).success).toBe(false);
    });
});

describe("ttsRequestSchema", () => {
    it("defaults lang to hy-WM and validates text", () => {
        expect(ttsRequestSchema.parse({ text: " Բարեւ " })).toEqual({
            text: "Բարեւ",
            lang: "hy-WM",
        });
        expect(ttsRequestSchema.parse({ text: "Բարև", lang: "hy-AM" }).lang).toBe("hy-AM");
        expect(ttsRequestSchema.safeParse({ text: "   " }).success).toBe(false);
        expect(ttsRequestSchema.safeParse({ text: "Բարեւ", lang: "en" }).success).toBe(false);
    });
});

describe("forgotPasswordSchema", () => {
    it("trims the email and defaults the language of the email", () => {
        const result = forgotPasswordSchema.parse({ email: "  naira@example.com " });
        expect(result).toEqual({ email: "naira@example.com", language: "hy-AM" });
    });

    it("accepts Western Armenian and rejects other languages", () => {
        expect(forgotPasswordSchema.safeParse({ email: "a@b.am", language: "hy-WM" }).success).toBe(
            true,
        );
        expect(forgotPasswordSchema.safeParse({ email: "a@b.am", language: "en" }).success).toBe(
            false,
        );
    });

    it("rejects a malformed email", () => {
        expect(forgotPasswordSchema.safeParse({ email: "nope" }).success).toBe(false);
        expect(forgotPasswordSchema.safeParse({}).success).toBe(false);
    });
});

describe("resetPasswordSchema", () => {
    it("accepts a token and a strong password", () => {
        expect(
            resetPasswordSchema.safeParse({ token: "abc", password: "newpass123" }).success,
        ).toBe(true);
    });

    it("rejects a weak password and a missing or oversized token", () => {
        expect(resetPasswordSchema.safeParse({ token: "abc", password: "short1" }).success).toBe(
            false,
        );
        expect(
            resetPasswordSchema.safeParse({ token: "abc", password: "onlyletters" }).success,
        ).toBe(false);
        expect(resetPasswordSchema.safeParse({ token: "", password: "newpass123" }).success).toBe(
            false,
        );
        expect(
            resetPasswordSchema.safeParse({ token: "x".repeat(201), password: "newpass123" })
                .success,
        ).toBe(false);
    });
});

describe("forgotPasswordFormSchema", () => {
    it("asks for a valid email", () => {
        expect(firstMessage(forgotPasswordFormSchema.safeParse({ email: " " }))).toBe(
            "auth.validation.emailRequired",
        );
        expect(firstMessage(forgotPasswordFormSchema.safeParse({ email: "nope" }))).toBe(
            "auth.validation.emailInvalid",
        );
        expect(forgotPasswordFormSchema.safeParse({ email: "a@b.am" }).success).toBe(true);
    });
});

describe("resetPasswordFormSchema", () => {
    const valid = { password: "newpass123", confirmPassword: "newpass123" };

    it("accepts matching strong passwords", () => {
        expect(resetPasswordFormSchema.safeParse(valid).success).toBe(true);
    });

    it("explains a short, a weak and a mismatching password", () => {
        expect(firstMessage(resetPasswordFormSchema.safeParse({ ...valid, password: "a1" }))).toBe(
            "auth.validation.passwordTooShort",
        );
        expect(
            firstMessage(
                resetPasswordFormSchema.safeParse({
                    password: "onlyletters",
                    confirmPassword: "onlyletters",
                }),
            ),
        ).toBe("profile.validation.passwordWeak");
        expect(
            firstMessage(
                resetPasswordFormSchema.safeParse({ ...valid, confirmPassword: "other1" }),
            ),
        ).toBe("auth.validation.passwordsMismatch");
    });
});

describe("customGestureSchemas", () => {
    const hand21 = Array.from({ length: 21 }, () => [0.1, 0.2] as [number, number]);
    const sample = Array.from({ length: 6 }, () => ({
        l: null,
        r: hand21,
        p: null,
    }));

    it("accepts 3 to 5 valid samples and trims the label", () => {
        const parsed = createCustomGestureSchema.parse({
            label: "  ՆԱԻՐԱ  ",
            language: "hy-WM",
            samples: [sample, sample, sample],
        });
        expect(parsed.label).toBe("ՆԱԻՐԱ");
        expect(parsed.samples).toHaveLength(3);
    });

    it("rejects fewer than 3 or more than 5 samples", () => {
        expect(
            createCustomGestureSchema.safeParse({
                label: "ՆԱԻՐԱ",
                language: "hy-WM",
                samples: [sample, sample],
            }).success,
        ).toBe(false);

        expect(
            createCustomGestureSchema.safeParse({
                label: "ՆԱԻՐԱ",
                language: "hy-WM",
                samples: [sample, sample, sample, sample, sample, sample],
            }).success,
        ).toBe(false);
    });

    it("validates renameCustomGestureSchema", () => {
        expect(renameCustomGestureSchema.parse({ label: " ԵՐԵՒԱՆ " })).toEqual({
            label: "ԵՐԵՒԱՆ",
        });
        expect(renameCustomGestureSchema.safeParse({ label: "   " }).success).toBe(false);
    });
});
