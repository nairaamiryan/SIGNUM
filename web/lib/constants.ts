export const ConnectionState = {
    IDLE: "idle",
    CONNECTING: "connecting",
    OPEN: "open",
    RECONNECTING: "reconnecting",
    CLOSED: "closed",
    FAILED: "failed",
} as const;

export const ServerState = {
    IDLE: "idle",
    LISTENING: "listening",
    PROCESSING: "processing",
    ERROR: "error",
} as const;

export const LifecyclePhase = {
    IDLE: "idle",
    READY: "ready",
    SIGNING: "signing",
    INACTIVE: "inactive",
    FINALIZING: "finalizing",
    TERMINATED: "terminated",
} as const;

export const MAX_RECONNECT_ATTEMPTS = 3;
export const RECONNECT_BASE_DELAY_MS = 1000; // 1s, 2s, 4s backoff
export const RECONNECT_BACKOFF_MULTIPLIER = 2;

export const ERROR_MESSAGES = {
    AUTH_REQUEST_FAILED: "Authentication request failed",
    GOOGLE_NOT_CONFIGURED: "Google sign-in is not configured",
    GOOGLE_AUTH_FAILED: "Google authentication failed",
    GOOGLE_EMAIL_NOT_VERIFIED: "Google account email is not verified",
    UNAUTHORIZED: "Unauthorized",
    INVALID_INPUT: "Invalid input",
    INVALID_CREDENTIALS: "Invalid credentials",
    EMAIL_ALREADY_REGISTERED: "Email already registered",
    NOT_FOUND: "Not found",
    SESSION_NOT_FOUND: "Session not found",
    CAPTIONS_REQUEST_FAILED: "Saved captions request failed",
    PROFILE_REQUEST_FAILED: "Profile request failed",
    AVATAR_TOO_LARGE: "Profile picture is too large",
    AVATAR_UNSUPPORTED_TYPE: "Profile picture must be a JPG, PNG or WebP image",
    CURRENT_PASSWORD_INCORRECT: "Current password is incorrect",
    EMAIL_MANAGED_BY_PROVIDER: "The email of a Google account cannot be changed",
    NO_LOCAL_PASSWORD: "This account has no password",
    PASSWORD_UNCHANGED: "The new password must differ from the current one",
    INVALID_RESET_TOKEN: "The reset link is invalid or has expired",
    RECORDING_REJECTED: "The recording did not pass the quality check",
    FEEDBACK_LIMIT_REACHED: "Too many corrections were sent for this caption",
} as const;

// --- Real-time captioning (KAN-23) ---
export const SentenceStatus = {
    OK: "ok",
    PARTIAL: "partial",
    FALLBACK: "fallback",
} as const;

export const GlossStatus = {
    ACCEPTED: "accepted",
    UNCERTAIN: "uncertain",
    AMBIGUOUS: "ambiguous",
} as const;

export const CAPTION_HISTORY_LIMIT = 5; // completed captions kept on screen
export const MAX_PARTIAL_GLOSSES = 30; // live signs kept for one utterance
export const UNRECOGNIZED_NOTICE_MS = 3000; // how long "not recognized" stays
export const AMBIGUOUS_NOTICE_MS = 4000; // how long "ambiguous sign" stays
export const WARNING_NOTICE_MS = 4000; // how long an edge-case warning stays
export const LOW_LIGHT_LUMINANCE_THRESHOLD = 35; // 0-255 mean luminance below which lighting is poor
export const PENDING_TIMEOUT_MS = 15000; // stop waiting for a sentence after this
export const UNCERTAIN_CONFIDENCE = 0.5; // below this a sign is shown as uncertain

// --- Saved history ---
export const CAPTION_TEXT_MAX_LENGTH = 2000;
export const HISTORY_PAGE_SIZE = 10;
export const HISTORY_MAX_PAGE_SIZE = 50;
export const HISTORY_SEARCH_DEBOUNCE_MS = 300;
export const HISTORY_SEARCH_MAX_LENGTH = 200;

export const NlpFilter = {
    ALL: "all",
    NLP: "nlp",
    RAW: "raw",
} as const;
export type NlpFilter = (typeof NlpFilter)[keyof typeof NlpFilter];

// --- Export of the saved history ---
export const ExportFormat = {
    TXT: "txt",
    CSV: "csv",
    JSON: "json",
} as const;
export type ExportFormat = (typeof ExportFormat)[keyof typeof ExportFormat];

export const EXPORT_FILE_PREFIX = "signum-history";
// An export never holds more captions than this.
export const EXPORT_MAX_ITEMS = 10000;
// The largest offset of a time zone from UTC, in minutes.
export const MAX_TIMEZONE_OFFSET_MINUTES = 14 * 60;

// --- Authentication and base UI ---
export const APP_NAME = "SIGNUM";
export const AUTH_STORAGE_KEY = "signum.auth";
export const LANGUAGE_STORAGE_KEY = "signum.language";
export const PASSWORD_MIN_LENGTH = 8;
export const NAME_MAX_LENGTH = 100;

// --- User profile (KAN-41) ---
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
export const AVATAR_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type AvatarMimeType = (typeof AVATAR_MIME_TYPES)[number];
/** Uploaded pictures are cropped to a square of this many pixels in the browser. */
export const AVATAR_SIZE_PX = 256;

/** Machine-readable reason of a refused profile request (`code` in the error body). */
export const ProfileErrorCode = {
    INVALID_CURRENT_PASSWORD: "INVALID_CURRENT_PASSWORD",
    EMAIL_MANAGED_BY_PROVIDER: "EMAIL_MANAGED_BY_PROVIDER",
    NO_LOCAL_PASSWORD: "NO_LOCAL_PASSWORD",
    PASSWORD_UNCHANGED: "PASSWORD_UNCHANGED",
} as const;
export type ProfileErrorCode = (typeof ProfileErrorCode)[keyof typeof ProfileErrorCode];

// --- Forgotten password (KAN-37) ---
/** How long a reset link works (the ticket asks for 15-30 minutes). */
export const PASSWORD_RESET_TTL_MINUTES = 30;
/** A second reset email for the same account is not sent within this time. */
export const PASSWORD_RESET_COOLDOWN_SECONDS = 60;
export const PASSWORD_RESET_TOKEN_BYTES = 32;
export const PASSWORD_RESET_TOKEN_MAX_LENGTH = 200;
/** Spent or expired tokens are deleted after this many hours. */
export const PASSWORD_RESET_RETENTION_HOURS = 24;
export const DEFAULT_DEV_APP_URL = "http://localhost:3000";
export const DEFAULT_EMAIL_FROM = "SIGNUM <onboarding@resend.dev>";

/** Machine-readable reason of a refused reset request (`code` in the error body). */
export const ResetErrorCode = {
    INVALID_TOKEN: "INVALID_RESET_TOKEN",
} as const;
export type ResetErrorCode = (typeof ResetErrorCode)[keyof typeof ResetErrorCode];

export const Language = {
    HY_AM: "hy-AM",
    HY_WM: "hy-WM",
} as const;
export type Language = (typeof Language)[keyof typeof Language];
export const DEFAULT_LANGUAGE: Language = Language.HY_AM;
/** The variant recognition uses when the website did not say which one is selected. */
export const DEFAULT_RECOGNITION_LANGUAGE: Language = Language.HY_WM;

export const AuthProviderName = {
    LOCAL: "local",
    GOOGLE: "google",
} as const;

export const AppRoute = {
    HOME: "/",
    LOGIN: "/login",
    REGISTER: "/register",
    HISTORY: "/history",
    SETTINGS: "/settings",
    PROFILE: "/profile",
    DICTIONARY: "/dictionary",
    FORGOT_PASSWORD: "/forgot-password",
    RESET_PASSWORD: "/reset-password",
    PRACTICE: "/practice",
    UPLOAD: "/upload",
    COLLECT: "/collect",
    GESTURES: "/gestures",
} as const;

export const ApiRoute = {
    LOGIN: "/api/auth/login",
    REGISTER: "/api/auth/register",
    GOOGLE: "/api/auth/google",
    FORGOT_PASSWORD: "/api/auth/forgot-password",
    RESET_PASSWORD: "/api/auth/reset-password",
    ME: "/api/users/me",
    AVATAR: "/api/users/me/avatar",
    PASSWORD: "/api/users/me/password",
    SESSIONS: "/api/sessions",
    CAPTIONS: "/api/captions",
    PRACTICE: "/api/practice",
    RECORDINGS: "/api/recordings",
    SIGNS: "/api/signs",
    FEEDBACK: "/api/feedback",
    TTS: "/api/tts",
    CUSTOM_GESTURES: "/api/custom-gestures",
} as const;

export const HttpStatus = {
    BAD_REQUEST: 400,
    UNAUTHORIZED: 401,
    FORBIDDEN: 403,
    NOT_FOUND: 404,
    CONFLICT: 409,
    PAYLOAD_TOO_LARGE: 413,
    UNSUPPORTED_MEDIA_TYPE: 415,
    SERVICE_UNAVAILABLE: 503,
} as const;

// Sign dictionary (KAN-44). The skeleton animations are static JSON files: served from
// /dictionary locally and from Cloudflare R2 in production (NEXT_PUBLIC_DICTIONARY_BASE_URL).
export const DICTIONARY_LOCAL_BASE_URL = "/dictionary";
export const DICTIONARY_SEARCH_MAX_LENGTH = 60;
export const SKELETON_MAX_FPS = 30;
export const SKELETON_COORDINATE_SCALE = 1000;
export const SKELETON_FORMAT_VERSION = 1;
export const PlaybackSpeed = { HALF: 0.5, NORMAL: 1 } as const;
export type PlaybackSpeed = (typeof PlaybackSpeed)[keyof typeof PlaybackSpeed];
export const DictionaryCategory = {
    ALL: "all",
    GREETINGS: "greetings",
    FAMILY: "family",
    PEOPLE: "people",
    BODY: "body",
    FOOD: "food",
    NUMBERS: "numbers",
    TIME: "time",
    QUESTIONS: "questions",
    ACTIONS: "actions",
    PLACES: "places",
    EVERYDAY: "everyday",
} as const;
export type DictionaryCategory = (typeof DictionaryCategory)[keyof typeof DictionaryCategory];

// Interactive sign practice mode (KAN-45).
export const PracticeDifficulty = {
    WORDS: "words",
    PHRASES: "phrases",
} as const;
export type PracticeDifficulty = (typeof PracticeDifficulty)[keyof typeof PracticeDifficulty];
export const PRACTICE_DECK_SIZE = 8;
export const PRACTICE_PASS_CONFIDENCE = 0.3;
export const PRACTICE_AUTO_ADVANCE_MS = 1400;

// Offline video subtitle generation (KAN-49).
export const VIDEO_MAX_BYTES = 100 * 1024 * 1024; // 100 MB
export const VIDEO_MAX_DURATION_SECONDS = 180; // 3 minutes
export const VIDEO_SAMPLE_FPS = 10;
export const VIDEO_ACCEPTED_MIME_TYPES = ["video/mp4", "video/webm"] as const;
export const VIDEO_ACCEPTED_EXTENSIONS = [".mp4", ".webm"] as const;

// Text-to-Speech (KAN-42).
export const TTS_MAX_TEXT_LENGTH = 500;
export const TTS_CACHE_MAX_ENTRIES = 50;

// Guided data collection (KAN-50). Recordings are landmark sequences, never video.
export const COLLECT_MIN_RECORDINGS = 5; // per sign, to be useful for SPOTER training

// User-defined custom personal gestures (KAN-48).
export const CUSTOM_GESTURE_MIN_SAMPLES = 3;
export const CUSTOM_GESTURE_MAX_SAMPLES = 5;
export const CUSTOM_GESTURE_LABEL_MAX_LENGTH = 80;
export const COLLECT_CUSTOM_SIGN_MAX_LENGTH = 40; // characters of a new sign created by a user
export const COLLECT_COUNTDOWN_SECONDS = 3;
export const COLLECT_MIN_DURATION_MS = 1000;
export const COLLECT_MAX_DURATION_MS = 3000;
export const COLLECT_MIN_FRAMES = 6;
export const COLLECT_MAX_FRAMES = 60;
export const COLLECT_MIN_ACTIVE_FRAMES = 6; // frames with at least one hand
export const COLLECT_MIN_ACTIVE_RATIO = 0.5;
export const COLLECT_MAX_MISSING_POSE_RATIO = 0.3;
export const COLLECT_MAX_MULTIPLE_PEOPLE_RATIO = 0.2;
export const COLLECT_HAND_POINTS = 21;
export const COLLECT_POSE_POINTS = 17; // nose .. wrists, all SPOTER needs
export const COLLECT_COORDINATE_DECIMALS = 4;
export const COLLECT_EXPORT_MAX_PAGE_SIZE = 200;

export const RecordingRejection = {
    TOO_SHORT: "tooShort",
    HANDS_MISSING: "handsMissing",
    BODY_MISSING: "bodyMissing",
    MULTIPLE_PEOPLE: "multiplePeople",
} as const;
export type RecordingRejection = (typeof RecordingRejection)[keyof typeof RecordingRejection];

// Opt-in recognition feedback and corrections (KAN-47).
export const FEEDBACK_MAX_PER_CAPTION = 3; // corrections of one caption by one user
export const FEEDBACK_MAX_GLOSSES = 30;
export const FEEDBACK_GLOSS_MAX_LENGTH = 100;
export const FEEDBACK_TEXT_MAX_LENGTH = CAPTION_TEXT_MAX_LENGTH;
export const FEEDBACK_MAX_FRAMES = 600; // 60 s at the 10 fps of the live recognition
export const FEEDBACK_BUFFER_MS = 60_000; // how long the browser remembers landmarks
export const FEEDBACK_MARGIN_MS = 300; // taken before and after the utterance
export const FEEDBACK_EXPORT_MAX_PAGE_SIZE = 100;
