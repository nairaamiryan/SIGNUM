"use client";

import { useState } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { MailCheck, Send } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import AuthShell from "@/components/auth/AuthShell";
import FormField from "@/components/auth/FormField";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authErrorKey, forgotPasswordRequest } from "@/lib/authClient";
import { AppRoute } from "@/lib/constants";
import { normalizeLanguage } from "@/lib/language";
import { forgotPasswordFormSchema, type ForgotPasswordFormValues } from "@/lib/schemas";

/** Asks for the email of the account and requests a reset link (KAN-37). */
export default function ForgotPasswordForm() {
    const { t, i18n } = useTranslation();
    const [errorKey, setErrorKey] = useState<string | null>(null);
    // The same confirmation is shown for every address, so it never reveals who has an account.
    const [sentTo, setSentTo] = useState<string | null>(null);

    const {
        register,
        handleSubmit,
        formState: { errors, isSubmitting },
    } = useForm<ForgotPasswordFormValues>({
        resolver: zodResolver(forgotPasswordFormSchema),
        defaultValues: { email: "" },
    });

    const onSubmit = async ({ email }: ForgotPasswordFormValues) => {
        setErrorKey(null);
        try {
            await forgotPasswordRequest(email.trim(), normalizeLanguage(i18n.language));
            setSentTo(email.trim());
            toast.success(t("auth.forgot.toast"));
        } catch (error) {
            setErrorKey(authErrorKey(error, "password"));
        }
    };

    return (
        <AuthShell
            title={t("auth.forgot.title")}
            description={t("auth.forgot.description")}
            footer={
                <Link href={AppRoute.LOGIN} className="font-medium text-primary hover:underline">
                    {t("auth.forgot.backToLogin")}
                </Link>
            }
        >
            {sentTo ? (
                <Alert role="status">
                    <MailCheck />
                    <AlertDescription>{t("auth.forgot.sent", { email: sentTo })}</AlertDescription>
                </Alert>
            ) : (
                <>
                    {errorKey && (
                        <Alert variant="destructive">
                            <AlertDescription>{t(errorKey)}</AlertDescription>
                        </Alert>
                    )}

                    <form
                        onSubmit={handleSubmit(onSubmit)}
                        noValidate
                        className="flex flex-col gap-4"
                    >
                        <FormField
                            id="forgot-email"
                            label={t("auth.fields.email")}
                            error={errors.email?.message && t(errors.email.message)}
                        >
                            <Input
                                id="forgot-email"
                                type="email"
                                autoComplete="email"
                                placeholder={t("auth.fields.emailPlaceholder")}
                                aria-invalid={!!errors.email}
                                aria-describedby={errors.email ? "forgot-email-error" : undefined}
                                {...register("email")}
                            />
                        </FormField>

                        <Button type="submit" disabled={isSubmitting}>
                            <Send />
                            {isSubmitting ? t("auth.forgot.submitting") : t("auth.forgot.submit")}
                        </Button>
                    </form>
                </>
            )}
        </AuthShell>
    );
}
