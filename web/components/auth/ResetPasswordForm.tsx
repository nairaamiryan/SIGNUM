"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { KeyRound } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import AuthShell from "@/components/auth/AuthShell";
import FormField from "@/components/auth/FormField";
import PasswordInput from "@/components/auth/PasswordInput";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { resetErrorKey, resetPasswordRequest } from "@/lib/authClient";
import { AppRoute, PASSWORD_MIN_LENGTH } from "@/lib/constants";
import { resetPasswordFormSchema, type ResetPasswordFormValues } from "@/lib/schemas";

/** Sets a new password with the token from the reset link (KAN-37). */
export default function ResetPasswordForm({ token }: { token: string }) {
    const { t } = useTranslation();
    const router = useRouter();
    const [errorKey, setErrorKey] = useState<string | null>(
        token ? null : "auth.errors.invalidResetToken",
    );

    const {
        register,
        handleSubmit,
        formState: { errors, isSubmitting },
    } = useForm<ResetPasswordFormValues>({
        resolver: zodResolver(resetPasswordFormSchema),
        defaultValues: { password: "", confirmPassword: "" },
    });

    // Validation messages are i18n keys; the password rule needs its length.
    const message = (key: string | undefined) =>
        key ? t(key, { count: PASSWORD_MIN_LENGTH }) : undefined;

    const onSubmit = async ({ password }: ResetPasswordFormValues) => {
        setErrorKey(null);
        try {
            await resetPasswordRequest(token, password);
            toast.success(t("auth.reset.success"));
            router.replace(AppRoute.LOGIN);
        } catch (error) {
            setErrorKey(resetErrorKey(error));
        }
    };

    // A link that is missing its token, or that the server refused, cannot be used again.
    const linkIsBroken = !token || errorKey === "auth.errors.invalidResetToken";

    return (
        <AuthShell
            title={t("auth.reset.title")}
            description={t("auth.reset.description")}
            footer={
                <Link href={AppRoute.LOGIN} className="font-medium text-primary hover:underline">
                    {t("auth.forgot.backToLogin")}
                </Link>
            }
        >
            {errorKey && (
                <Alert variant="destructive">
                    <AlertDescription>{t(errorKey)}</AlertDescription>
                </Alert>
            )}

            {linkIsBroken ? (
                <Button asChild>
                    <Link href={AppRoute.FORGOT_PASSWORD}>{t("auth.reset.requestNew")}</Link>
                </Button>
            ) : (
                <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-4">
                    <p className="text-sm text-muted-foreground">
                        {t("profile.password.rules", { count: PASSWORD_MIN_LENGTH })}
                    </p>

                    <FormField
                        id="reset-password"
                        label={t("auth.reset.newPassword")}
                        error={message(errors.password?.message)}
                    >
                        <PasswordInput
                            id="reset-password"
                            autoComplete="new-password"
                            aria-invalid={!!errors.password}
                            aria-describedby={errors.password ? "reset-password-error" : undefined}
                            {...register("password")}
                        />
                    </FormField>

                    <FormField
                        id="reset-confirm"
                        label={t("auth.fields.confirmPassword")}
                        error={message(errors.confirmPassword?.message)}
                    >
                        <PasswordInput
                            id="reset-confirm"
                            autoComplete="new-password"
                            aria-invalid={!!errors.confirmPassword}
                            aria-describedby={
                                errors.confirmPassword ? "reset-confirm-error" : undefined
                            }
                            {...register("confirmPassword")}
                        />
                    </FormField>

                    <Button type="submit" disabled={isSubmitting}>
                        <KeyRound />
                        {isSubmitting ? t("auth.reset.submitting") : t("auth.reset.submit")}
                    </Button>
                </form>
            )}
        </AuthShell>
    );
}
