"use client";

import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Save } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useAuth } from "@/components/AuthProvider";
import FormField from "@/components/auth/FormField";
import PasswordInput from "@/components/auth/PasswordInput";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { profileErrorKey } from "@/lib/profileClient";
import { makeAccountFormSchema, type AccountFormValues } from "@/lib/schemas";
import type { AuthUser } from "@/lib/types";

export default function AccountForm({ user }: { user: AuthUser }) {
    const { t } = useTranslation();
    const { updateProfile } = useAuth();
    const [errorKey, setErrorKey] = useState<string | null>(null);

    // The email of a Google account is managed by Google.
    const canEditEmail = user.authProvider !== "google";

    const {
        register,
        handleSubmit,
        control,
        reset,
        formState: { errors, isSubmitting, isDirty },
    } = useForm<AccountFormValues>({
        resolver: zodResolver(makeAccountFormSchema(user.email, canEditEmail)),
        defaultValues: { name: user.name ?? "", email: user.email, currentPassword: "" },
    });

    const email = useWatch({ control, name: "email" });
    const emailChanged = canEditEmail && (email ?? "").trim() !== user.email;

    const onSubmit = async (values: AccountFormValues) => {
        setErrorKey(null);
        const changes: { name?: string; email?: string; currentPassword?: string } = {};
        if (values.name.trim() !== (user.name ?? "")) changes.name = values.name.trim();
        if (canEditEmail && values.email.trim() !== user.email) {
            changes.email = values.email.trim();
            changes.currentPassword = values.currentPassword;
        }
        if (Object.keys(changes).length === 0) return;

        try {
            const updated = await updateProfile(changes);
            reset({ name: updated.name ?? "", email: updated.email, currentPassword: "" });
            toast.success(t("profile.account.saved"));
        } catch (error) {
            setErrorKey(profileErrorKey(error));
        }
    };

    return (
        <Card>
            <CardHeader>
                <CardTitle>{t("profile.account.title")}</CardTitle>
            </CardHeader>
            <CardContent>
                <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-4">
                    {errorKey && (
                        <Alert variant="destructive">
                            <AlertDescription>{t(errorKey)}</AlertDescription>
                        </Alert>
                    )}

                    <FormField
                        id="profile-name"
                        label={t("auth.fields.name")}
                        error={errors.name?.message ? t(errors.name.message) : undefined}
                    >
                        <Input
                            id="profile-name"
                            autoComplete="name"
                            aria-invalid={!!errors.name}
                            aria-describedby={errors.name ? "profile-name-error" : undefined}
                            {...register("name")}
                        />
                    </FormField>

                    <FormField
                        id="profile-email"
                        label={t("auth.fields.email")}
                        error={errors.email?.message ? t(errors.email.message) : undefined}
                    >
                        <Input
                            id="profile-email"
                            type="email"
                            autoComplete="email"
                            readOnly={!canEditEmail}
                            aria-invalid={!!errors.email}
                            aria-describedby={errors.email ? "profile-email-error" : undefined}
                            {...register("email")}
                        />
                    </FormField>
                    {!canEditEmail && (
                        <p className="-mt-2 text-sm text-muted-foreground">
                            {t("profile.account.emailManaged")}
                        </p>
                    )}

                    {emailChanged && (
                        <FormField
                            id="profile-email-password"
                            label={t("profile.account.currentPasswordForEmail")}
                            error={
                                errors.currentPassword?.message
                                    ? t(errors.currentPassword.message)
                                    : undefined
                            }
                        >
                            <PasswordInput
                                id="profile-email-password"
                                autoComplete="current-password"
                                aria-invalid={!!errors.currentPassword}
                                aria-describedby={
                                    errors.currentPassword
                                        ? "profile-email-password-error"
                                        : undefined
                                }
                                {...register("currentPassword")}
                            />
                        </FormField>
                    )}

                    <div>
                        <Button type="submit" disabled={isSubmitting || !isDirty}>
                            <Save />
                            {isSubmitting ? t("profile.saving") : t("profile.save")}
                        </Button>
                    </div>
                </form>
            </CardContent>
        </Card>
    );
}
