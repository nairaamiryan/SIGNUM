import { z } from "zod";
import {
    CAPTION_TEXT_MAX_LENGTH,
    ExportFormat,
    HISTORY_MAX_PAGE_SIZE,
    HISTORY_PAGE_SIZE,
    HISTORY_SEARCH_MAX_LENGTH,
    MAX_TIMEZONE_OFFSET_MINUTES,
    NAME_MAX_LENGTH,
    NlpFilter,
    PASSWORD_MIN_LENGTH,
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

export const updateUserSchema = z
    .object({
        name: z.string().min(1).max(100).optional(),
        autoSave: z.boolean().optional(),
    })
    .refine((values) => values.name !== undefined || values.autoSave !== undefined);

export const captionSchema = z.object({
    text: z.string().min(1),
    glosses: z.array(z.string()).default([]),
    confidence: z.number().min(0).max(1).optional(),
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

export type LoginFormValues = z.infer<typeof loginFormSchema>;
export type RegisterFormValues = z.infer<typeof registerFormSchema>;
export type SaveCaptionInput = z.infer<typeof saveCaptionSchema>;
export type HistoryQuery = z.infer<typeof historyQuerySchema>;
export type ExportQuery = z.infer<typeof exportQuerySchema>;
export type HistoryFilterQuery = Pick<HistoryQuery, "q" | "favorite" | "nlp" | "from" | "to">;
