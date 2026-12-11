import { z } from "zod";
import {
    CAPTION_TEXT_MAX_LENGTH,
    COLLECT_EXPORT_MAX_PAGE_SIZE,
    COLLECT_HAND_POINTS,
    COLLECT_MAX_DURATION_MS,
    COLLECT_MAX_FRAMES,
    COLLECT_MIN_FRAMES,
    COLLECT_POSE_POINTS,
    CUSTOM_GESTURE_LABEL_MAX_LENGTH,
    CUSTOM_GESTURE_MAX_SAMPLES,
    CUSTOM_GESTURE_MIN_SAMPLES,
    FEEDBACK_EXPORT_MAX_PAGE_SIZE,
    FEEDBACK_GLOSS_MAX_LENGTH,
    FEEDBACK_MAX_FRAMES,
    FEEDBACK_MAX_GLOSSES,
    FEEDBACK_TEXT_MAX_LENGTH,
    DEFAULT_LANGUAGE,
    DEFAULT_RECOGNITION_LANGUAGE,
    ExportFormat,
    HISTORY_MAX_PAGE_SIZE,
    HISTORY_PAGE_SIZE,
    HISTORY_SEARCH_MAX_LENGTH,
    Language,
    MAX_TIMEZONE_OFFSET_MINUTES,
    NAME_MAX_LENGTH,
    NlpFilter,
    PASSWORD_MIN_LENGTH,
    PASSWORD_RESET_TOKEN_MAX_LENGTH,
    TTS_MAX_TEXT_LENGTH,
} from "./constants";

export const registerSchema = z.object({
    email: z.string().email(),
    password: z.string().min(PASSWORD_MIN_LENGTH),
    name: z.string().optional(),
});

export const loginSchema = z.object({
    email: z.string().email(),
    password: z.string(),
});

export const googleAuthSchema = z.object({
    // ID token (JWT) issued by Google Identity Services.
    credential: z.string().min(1),
});

// A new password needs a letter and a digit besides the minimum length.
export function isStrongPassword(value: string): boolean {
    return value.length >= PASSWORD_MIN_LENGTH && /\p{L}/u.test(value) && /\d/.test(value);
}

export const updateUserSchema = z
    .object({
        name: z.string().trim().min(1).max(NAME_MAX_LENGTH).optional(),
        email: z.string().trim().email().max(254).optional(),
        // Needed to change the email of a password account.
        currentPassword: z.string().min(1).max(200).optional(),
        autoSave: z.boolean().optional(),
        // Allows landmarks to be stored with the corrections the user sends (KAN-47).
        feedbackOptIn: z.boolean().optional(),
    })
    .refine(
        (values) =>
            values.name !== undefined ||
            values.email !== undefined ||
            values.autoSave !== undefined ||
            values.feedbackOptIn !== undefined,
    );

export const changePasswordSchema = z.object({
    currentPassword: z.string().min(1).max(200),
    newPassword: z.string().max(200).refine(isStrongPassword),
});

// The Armenian variant of a recognized sentence.
export const languageSchema = z.enum([Language.HY_WM, Language.HY_AM]);

// Asks for a password reset email (KAN-37). `language` selects the wording of the email.
export const forgotPasswordSchema = z.object({
    email: z.string().trim().email().max(254),
    language: languageSchema.default(DEFAULT_LANGUAGE),
});

// Sets a new password with the token from the email.
export const resetPasswordSchema = z.object({
    token: z.string().min(1).max(PASSWORD_RESET_TOKEN_MAX_LENGTH),
    password: z.string().max(200).refine(isStrongPassword),
});

export const captionSchema = z.object({
    text: z.string().min(1),
    language: languageSchema.default(DEFAULT_RECOGNITION_LANGUAGE),
    glosses: z.array(z.string()).default([]),
    confidence: z.number().min(0).max(1).optional(),
});

export const practiceAttemptSchema = z.object({
    passed: z.boolean(),
});

// A landmark recording of one sign (KAN-50): compact frames, no video.
const recordingCoordinate = z.number().finite().min(-2).max(3);
const recordingPoint = z.tuple([recordingCoordinate, recordingCoordinate]);

export const recordingFrameSchema = z.object({
    l: z.array(recordingPoint).length(COLLECT_HAND_POINTS).nullable(),
    r: z.array(recordingPoint).length(COLLECT_HAND_POINTS).nullable(),
    p: z.array(recordingPoint).length(COLLECT_POSE_POINTS).nullable(),
});

// A new sign created on the collect page (KAN-52).
export const customSignSchema = z.object({ name: z.string().max(200) });

export const recordingSchema = z.object({
    // The Eastern Armenian text of a dictionary sign or the text of a sign created by a user;
    // the route checks that the sign exists.
    gloss: z.string().min(1).max(64),
    language: languageSchema.default(DEFAULT_RECOGNITION_LANGUAGE),
    // The user agreed that the landmarks are stored; saving without it is refused.
    consent: z.literal(true),
    durationMs: z
        .number()
        .int()
        .min(1)
        .max(COLLECT_MAX_DURATION_MS * 2),
    frames: z.array(recordingFrameSchema).min(COLLECT_MIN_FRAMES).max(COLLECT_MAX_FRAMES),
});

// A correction of a recognized sign or sentence (KAN-47).
const feedbackGloss = z.string().min(1).max(FEEDBACK_GLOSS_MAX_LENGTH);
const feedbackSpan = z.object({
    startMs: z.number().int().min(0).max(600_000),
    endMs: z.number().int().min(0).max(600_000),
});

export const feedbackSchema = z
    .object({
        sessionId: z.string().uuid().optional(),
        captionId: z.string().uuid().optional(),
        language: languageSchema,
        predictedText: z.string().trim().max(FEEDBACK_TEXT_MAX_LENGTH).default(""),
        predictedGlosses: z.array(feedbackGloss).max(FEEDBACK_MAX_GLOSSES).default([]),
        correctedText: z.string().trim().min(1).max(FEEDBACK_TEXT_MAX_LENGTH).optional(),
        // The intended signs, one per predicted gloss (the same ones when a sign was right).
        // Free text: the intended sign may not be in the dictionary.
        correctedGlosses: z
            .array(z.string().trim().min(1).max(FEEDBACK_GLOSS_MAX_LENGTH))
            .min(1)
            .max(FEEDBACK_MAX_GLOSSES)
            .optional(),
        // The choice of the user for this correction; without it the account setting decides.
        consent: z.boolean().optional(),
        landmarkSequence: z
            .object({
                frames: z
                    .array(recordingFrameSchema.extend({ t: z.number().int().min(0).max(600_000) }))
                    .min(COLLECT_MIN_FRAMES)
                    .max(FEEDBACK_MAX_FRAMES),
                glossSpans: z.array(feedbackSpan).max(FEEDBACK_MAX_GLOSSES).default([]),
            })
            .optional(),
    })
    .refine((v) => v.correctedText !== undefined || v.correctedGlosses !== undefined, {
        message: "A correction needs a corrected text or corrected glosses",
    })
    .refine(
        (v) =>
            v.correctedGlosses === undefined ||
            v.correctedGlosses.length === v.predictedGlosses.length,
        { message: "Corrected glosses must match the predicted ones" },
    )
    .refine(
        (v) =>
            v.landmarkSequence === undefined ||
            v.landmarkSequence.glossSpans.length === 0 ||
            v.landmarkSequence.glossSpans.length === v.predictedGlosses.length,
        { message: "There must be one span per predicted gloss" },
    );

export const feedbackExportQuerySchema = z.object({
    offset: z.coerce.number().int().min(0).default(0),
    limit: z.coerce.number().int().min(1).max(FEEDBACK_EXPORT_MAX_PAGE_SIZE).default(50),
});

export const recordingExportQuerySchema = z.object({
    offset: z.coerce.number().int().min(0).default(0),
    limit: z.coerce.number().int().min(1).max(COLLECT_EXPORT_MAX_PAGE_SIZE).default(100),
});

export const ttsRequestSchema = z.object({
    text: z.string().trim().min(1).max(TTS_MAX_TEXT_LENGTH),
    lang: languageSchema.default(DEFAULT_RECOGNITION_LANGUAGE),
});

export const createCustomGestureSchema = z.object({
    label: z.string().trim().min(1).max(CUSTOM_GESTURE_LABEL_MAX_LENGTH),
    language: languageSchema.default(DEFAULT_RECOGNITION_LANGUAGE),
    samples: z
        .array(z.array(recordingFrameSchema).min(COLLECT_MIN_FRAMES).max(COLLECT_MAX_FRAMES))
        .min(CUSTOM_GESTURE_MIN_SAMPLES)
        .max(CUSTOM_GESTURE_MAX_SAMPLES),
});

export const renameCustomGestureSchema = z.object({
    label: z.string().trim().min(1).max(CUSTOM_GESTURE_LABEL_MAX_LENGTH),
});

const captionText = z.string().trim().min(1).max(CAPTION_TEXT_MAX_LENGTH);

// A sentence the user saves (manually or by auto-save) from the recognition page.
export const saveCaptionSchema = z.object({
    sessionId: z.string().uuid(),
    // The text to keep: the recognized sentence, or the user's edited version.
    text: captionText,
    // The recognized text, sent only when it differs from `text` (the user edited it).
    originalText: captionText.optional(),
    glosses: z.array(z.string().max(100)).max(100).default([]),
    confidence: z.number().min(0).max(1).nullable().optional(),
    isNlpGenerated: z.boolean().default(false),
    // The variant the sentence was recognized in (selects the TTS voice later).
    language: languageSchema.default(DEFAULT_RECOGNITION_LANGUAGE),
});

// Editing a saved caption on the history page.
export const updateSavedCaptionSchema = z
    .object({
        text: captionText.optional(),
        isFavorite: z.boolean().optional(),
    })
    .refine((values) => values.text !== undefined || values.isFavorite !== undefined);

const isoDate = z.string().datetime({ offset: true });

// The filters of the history list; the export uses the same ones.
const historyFilterShape = {
    q: z.string().trim().max(HISTORY_SEARCH_MAX_LENGTH).optional(),
    favorite: z.enum(["true", "false"]).optional(),
    nlp: z.enum([NlpFilter.ALL, NlpFilter.NLP, NlpFilter.RAW]).default(NlpFilter.ALL),
    // Start (inclusive) and end (exclusive) of the day to show, as ISO timestamps.
    from: isoDate.optional(),
    to: isoDate.optional(),
};

// Query string of the history list.
export const historyQuerySchema = z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(HISTORY_MAX_PAGE_SIZE).default(HISTORY_PAGE_SIZE),
    ...historyFilterShape,
});

// Query string of the history export: the same filters, no paging.
export const exportQuerySchema = z.object({
    format: z.enum([ExportFormat.TXT, ExportFormat.CSV, ExportFormat.JSON]),
    // The time zone of the user (Date.getTimezoneOffset), so that days in a text export are theirs.
    tzOffset: z.coerce
        .number()
        .int()
        .min(-MAX_TIMEZONE_OFFSET_MINUTES)
        .max(MAX_TIMEZONE_OFFSET_MINUTES)
        .default(0),
    ...historyFilterShape,
});

export const gestureSchema = z.object({
    gloss: z.string().min(1),
    classId: z.number().int().optional(),
    confidence: z.number().min(0).max(1),
    landmarkData: z.any().optional(),
});

export const logSchema = z.object({
    level: z.enum(["DEBUG", "INFO", "WARN", "ERROR"]),
    message: z.string().min(1).max(2000),
    audit: z.boolean().optional(),
    sessionId: z.string().nullable().optional(),
});

// Form schemas used by the login and registration pages. Their messages are
// i18n keys, translated where the error is rendered.
const emailField = z
    .string()
    .trim()
    .min(1, "auth.validation.emailRequired")
    .email("auth.validation.emailInvalid");

export const loginFormSchema = z.object({
    email: emailField,
    password: z.string().min(1, "auth.validation.passwordRequired"),
});

export const registerFormSchema = z
    .object({
        name: z
            .string()
            .trim()
            .min(1, "auth.validation.nameRequired")
            .max(NAME_MAX_LENGTH, "auth.validation.nameTooLong"),
        email: emailField,
        password: z.string().min(PASSWORD_MIN_LENGTH, "auth.validation.passwordTooShort"),
        confirmPassword: z.string().min(1, "auth.validation.confirmRequired"),
    })
    .refine((values) => values.password === values.confirmPassword, {
        path: ["confirmPassword"],
        message: "auth.validation.passwordsMismatch",
    });

// Forms of the forgotten-password flow (KAN-37; messages are i18n keys).
export const forgotPasswordFormSchema = z.object({ email: emailField });

export const resetPasswordFormSchema = z
    .object({
        password: z
            .string()
            .min(PASSWORD_MIN_LENGTH, "auth.validation.passwordTooShort")
            .refine(isStrongPassword, "profile.validation.passwordWeak"),
        confirmPassword: z.string().min(1, "auth.validation.confirmRequired"),
    })
    .refine((values) => values.password === values.confirmPassword, {
        path: ["confirmPassword"],
        message: "auth.validation.passwordsMismatch",
    });

// Forms of the profile page (messages are i18n keys).
export const nameFormSchema = z
    .string()
    .trim()
    .min(1, "auth.validation.nameRequired")
    .max(NAME_MAX_LENGTH, "auth.validation.nameTooLong");

/**
 * The account form. Changing the email of a password account needs the current
 * password; `canEditEmail` is false for Google accounts, whose email is fixed.
 */
export function makeAccountFormSchema(initialEmail: string, canEditEmail: boolean) {
    return z
        .object({
            name: nameFormSchema,
            email: emailField,
            currentPassword: z.string(),
        })
        .superRefine((values, ctx) => {
            const emailChanged = canEditEmail && values.email.trim() !== initialEmail;
            if (emailChanged && values.currentPassword.length === 0) {
                ctx.addIssue({
                    code: "custom",
                    path: ["currentPassword"],
                    message: "profile.validation.currentPasswordRequired",
                });
            }
        });
}

export const changePasswordFormSchema = z
    .object({
        currentPassword: z.string().min(1, "profile.validation.currentPasswordRequired"),
        newPassword: z
            .string()
            .min(PASSWORD_MIN_LENGTH, "auth.validation.passwordTooShort")
            .refine(isStrongPassword, "profile.validation.passwordWeak"),
        confirmPassword: z.string().min(1, "auth.validation.confirmRequired"),
    })
    .refine((values) => values.newPassword === values.confirmPassword, {
        path: ["confirmPassword"],
        message: "auth.validation.passwordsMismatch",
    })
    .refine((values) => values.newPassword !== values.currentPassword, {
        path: ["newPassword"],
        message: "profile.validation.passwordUnchanged",
    });

export type AccountFormValues = { name: string; email: string; currentPassword: string };
export type ChangePasswordFormValues = z.infer<typeof changePasswordFormSchema>;
export type LoginFormValues = z.infer<typeof loginFormSchema>;
export type ForgotPasswordFormValues = z.infer<typeof forgotPasswordFormSchema>;
export type ResetPasswordFormValues = z.infer<typeof resetPasswordFormSchema>;
export type RegisterFormValues = z.infer<typeof registerFormSchema>;
export type SaveCaptionInput = z.infer<typeof saveCaptionSchema>;
export type HistoryQuery = z.infer<typeof historyQuerySchema>;
export type ExportQuery = z.infer<typeof exportQuerySchema>;
export type HistoryFilterQuery = Pick<HistoryQuery, "q" | "favorite" | "nlp" | "from" | "to">;
