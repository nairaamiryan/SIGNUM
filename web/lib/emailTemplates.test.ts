import { describe, expect, it } from "vitest";
import { escapeHtml, passwordResetEmail } from "./emailTemplates";
import { Language, PASSWORD_RESET_TTL_MINUTES } from "./constants";

const URL_WITH_TOKEN = "https://signum.app/reset-password?token=abc123";

describe("passwordResetEmail", () => {
    it.each([Language.HY_AM, Language.HY_WM])(
        "contains the link and lifetime in %s",
        (language) => {
            const email = passwordResetEmail({ resetUrl: URL_WITH_TOKEN, language });

            expect(email.subject).toContain("SIGNUM");
            expect(email.text).toContain(URL_WITH_TOKEN);
            expect(email.text).toContain(String(PASSWORD_RESET_TTL_MINUTES));
            expect(email.html).toContain(`href="${URL_WITH_TOKEN}"`);
            expect(email.html).not.toContain("{minutes}");
        },
    );

    it("is written in the chosen Armenian variant", () => {
        const eastern = passwordResetEmail({ resetUrl: URL_WITH_TOKEN, language: Language.HY_AM });
        const western = passwordResetEmail({ resetUrl: URL_WITH_TOKEN, language: Language.HY_WM });

        expect(eastern.text).toContain("րոպե");
        expect(western.text).toContain("րոպէ");
        expect(eastern.text).not.toBe(western.text);
    });

    it("escapes the address in the HTML", () => {
        const email = passwordResetEmail({
            resetUrl: 'https://x.am/?a=1&b="><script>alert(1)</script>',
            language: Language.HY_AM,
        });
        expect(email.html).not.toContain("<script>");
        expect(email.html).toContain("&amp;b=&quot;&gt;&lt;script&gt;");
    });
});

describe("escapeHtml", () => {
    it("escapes the characters that matter in HTML", () => {
        expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
            "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;",
        );
    });
});
