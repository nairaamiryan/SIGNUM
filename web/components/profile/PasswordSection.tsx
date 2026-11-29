"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { KeyRound } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useAuth } from "@/components/AuthProvider";
import FormField from "@/components/auth/FormField";
import PasswordInput from "@/components/auth/PasswordInput";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PASSWORD_MIN_LENGTH } from "@/lib/constants";
import { profileErrorKey } from "@/lib/profileClient";
import { changePasswordFormSchema, type ChangePasswordFormValues } from "@/lib/schemas";
import type { AuthUser } from "@/lib/types";

const EMPTY: ChangePasswordFormValues = {
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
};

export default function PasswordSection({ user }: { user: AuthUser }) {
    const { t } = useTranslation();
    const { changePassword } = useAuth();
    const [errorKey, setErrorKey] = useState<string | null>(null);

    const {
        register,
        handleSubmit,
        reset,
        formState: { errors, isSubmitting },
    } = useForm<ChangePasswordFormValues>({
        resolver: zodResolver(changePasswordFormSchema),
        defaultValues: EMPTY,
    });

    const message = (key: string | undefined) =>
        key ? t(key, { count: PASSWORD_MIN_LENGTH }) : undefined;

    // Google-only accounts have no password to change.
    if (!user.hasPassword) {
        return (
            <Card>
                <CardHeader>
                    <CardTitle>{t("profile.password.title")}</CardTitle>
                    <CardDescription>{t("profile.password.managedByGoogle")}</CardDescription>
                </CardHeader>
            </Card>
        );
    }

    const onSubmit = async ({ currentPassword, newPassword }: ChangePasswordFormValues) => {
        setErrorKey(null);
        try {
            await changePassword({ currentPassword, newPassword });
            reset(EMPTY);
            toast.success(t("profile.password.changed"));
        } catch (error) {
            setErrorKey(profileErrorKey(error));
        }
    };

    return (
        <Card>
            <CardHeader>
                <CardTitle>{t("profile.password.title")}</CardTitle>
                <CardDescription>
                    {t("profile.password.rules", { count: PASSWORD_MIN_LENGTH })}
                </CardDescription>
            </CardHeader>
            <CardContent>
                <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-4">
                    {errorKey && (
                        <Alert variant="destructive">
                            <AlertDescription>{t(errorKey)}</AlertDescription>
                        </Alert>
                    )}

                    <FormField
                        id="password-current"
                        label={t("profile.password.current")}
                        error={message(errors.currentPassword?.message)}
                    >
                        <PasswordInput
                            id="password-current"
                            autoComplete="current-password"
                            aria-invalid={!!errors.currentPassword}
                            aria-describedby={
                                errors.currentPassword ? "password-current-error" : undefined
                            }
                            {...register("currentPassword")}
                        />
                    </FormField>

                    <FormField
                        id="password-new"
                        label={t("profile.password.new")}
                        error={message(errors.newPassword?.message)}
                    >
                        <PasswordInput
                            id="password-new"
                            autoComplete="new-password"
                            aria-invalid={!!errors.newPassword}
                            aria-describedby={errors.newPassword ? "password-new-error" : undefined}
                            {...register("newPassword")}
                        />
                    </FormField>

                    <FormField
                        id="password-confirm"
                        label={t("auth.fields.confirmPassword")}
                        error={message(errors.confirmPassword?.message)}
                    >
                        <PasswordInput
                            id="password-confirm"
                            autoComplete="new-password"
                            aria-invalid={!!errors.confirmPassword}
                            aria-describedby={
                                errors.confirmPassword ? "password-confirm-error" : undefined
                            }
                            {...register("confirmPassword")}
                        />
                    </FormField>

                    <div>
                        <Button type="submit" disabled={isSubmitting}>
                            <KeyRound />
                            {isSubmitting ? t("profile.saving") : t("profile.password.submit")}
                        </Button>
                    </div>
                </form>
            </CardContent>
        </Card>
    );
}
