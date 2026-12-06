export interface UserRecord {
    id: string;
    email: string;
    name: string | null;
    avatarUrl?: string | null;
    autoSave?: boolean;
    feedbackOptIn?: boolean;
    authProvider?: string;
    passwordHash?: string | null;
}

/** The user fields that are safe to return to the browser. */
export function toPublicUser(user: UserRecord) {
    return {
        id: user.id,
        email: user.email,
        name: user.name,
        avatarUrl: user.avatarUrl ?? null,
        autoSave: user.autoSave ?? false,
        feedbackOptIn: user.feedbackOptIn ?? false,
        authProvider: user.authProvider === "google" ? "google" : "local",
        // Lets the profile page hide the password form for Google-only accounts.
        hasPassword: Boolean(user.passwordHash),
    };
}
