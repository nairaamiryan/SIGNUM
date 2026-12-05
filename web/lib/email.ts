import { Resend } from "resend";
import { DEFAULT_EMAIL_FROM, type Language } from "./constants";
import { passwordResetEmail } from "./emailTemplates";
import { buildResetUrl, resolveAppUrl } from "./passwordReset";
import { logger } from "./logger";

// Sends the emails of the website through Resend (KAN-37).
//
//   RESEND_API_KEY  API key of Resend. Without it nothing is sent: development writes the
//                   reset link to the log so the flow can be tried, production logs an error.
//   EMAIL_FROM      Sender, for example "SIGNUM <no-reply@your-domain.com>".
//   APP_URL         Public address of the website, used in the links of the emails.

/** "sent" went to Resend, "logged" was only written to the development log. */
export type EmailResult = "sent" | "logged" | "failed";

export async function sendPasswordResetEmail(
    { to, token, language }: { to: string; token: string; language: Language },
    env: NodeJS.ProcessEnv = process.env,
): Promise<EmailResult> {
    const isProduction = env.NODE_ENV === "production";

    const appUrl = resolveAppUrl(env.APP_URL, isProduction);
    if (!appUrl) {
        logger.error("APP", "APP_URL is not configured; the password reset email was not sent");
        return "failed";
    }
    const resetUrl = buildResetUrl(appUrl, token);

    const apiKey = env.RESEND_API_KEY?.trim();
    if (!apiKey) {
        if (isProduction) {
            logger.error(
                "APP",
                "RESEND_API_KEY is not configured; the password reset email was not sent",
            );
            return "failed";
        }
        // Development only: the link is the secret, so it never goes to a production log.
        logger.info(
            "APP",
            `[dev] RESEND_API_KEY is not set. Password reset link for ${to}: ${resetUrl}`,
        );
        return "logged";
    }

    const { subject, html, text } = passwordResetEmail({ resetUrl, language });
    try {
        const { error } = await new Resend(apiKey).emails.send({
            from: env.EMAIL_FROM?.trim() || DEFAULT_EMAIL_FROM,
            to,
            subject,
            html,
            text,
        });
        if (error) {
            logger.error("APP", `Resend refused the password reset email: ${error.message}`);
            return "failed";
        }
        return "sent";
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        logger.error("APP", `The password reset email could not be sent: ${reason}`);
        return "failed";
    }
}
