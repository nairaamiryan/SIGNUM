import type { LandmarkFrame } from "./useHolisticLandmarks";
import type {
    Language,
    ConnectionState as ConnectionStateMap,
    GlossStatus as GlossStatusMap,
    LifecyclePhase as LifecyclePhaseMap,
    SentenceStatus as SentenceStatusMap,
    ServerState as ServerStateMap,
} from "./constants";

// Derived from the ConnectionState constant map in constants.ts.
export type ConnectionState = (typeof ConnectionStateMap)[keyof typeof ConnectionStateMap];

// Derived from the ServerState constant map in constants.ts.
export type ServerState = (typeof ServerStateMap)[keyof typeof ServerStateMap];

// Shared signing lifecycle phase (KAN-26).
export type LifecyclePhase = (typeof LifecyclePhaseMap)[keyof typeof LifecyclePhaseMap];

// Status of a generated sentence (NLP layer), from the SentenceStatus constant map.
export type SentenceStatus = (typeof SentenceStatusMap)[keyof typeof SentenceStatusMap];

// Confidence class of one recognized sign, from the GlossStatus constant map.
export type GlossStatus = (typeof GlossStatusMap)[keyof typeof GlossStatusMap];

export type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;

export interface CandidateSign {
    gloss: string;
    confidence: number;
}

export interface UseRecognitionSocketOptions {
    onCaption?: (
        text: string,
        gloss: string[],
        confidence: number,
        ambiguous?: boolean,
        candidates?: CandidateSign[],
    ) => void;
    onPartialCaption?: (text: string, gloss: string[], confidence: number) => void;
    onUnrecognized?: () => void;
    onServerState?: (state: ServerState) => void;
    onLifecycle?: (message: ServerLifecycleMessage) => void;
    onWarning?: (code: string, recoverable: boolean) => void;
    onGlossSequence?: (message: ServerGlossSequenceMessage) => void;
    onSentence?: (message: ServerSentenceMessage) => void;
    onError?: (message: string) => void;
}

// Messages sent from the client to the Gesture Recognition Service.
export interface ClientConnectMessage {
    type: "connect";
    sessionId: string;
    /** The Armenian variant selected on the website. */
    language: Language;
}

// Sent when the user switches the language while a session is open (KAN-43).
export interface ClientLanguageMessage {
    type: "language";
    sessionId: string;
    language: Language;
}

export interface ClientLandmarksMessage {
    type: "landmarks";
    sessionId: string;
    timestamp: number;
    leftHand: LandmarkFrame["leftHand"];
    rightHand: LandmarkFrame["rightHand"];
    face: LandmarkFrame["face"];
    pose: LandmarkFrame["pose"];
    multiplePeople?: boolean;
    extraneousHands?: boolean;
    poorIllumination?: boolean;
}

export interface ClientFinalizeMessage {
    type: "finalize";
    sessionId: string;
}

export interface ClientRepeatMessage {
    type: "repeat";
    sessionId: string;
}

export interface ClientRestartMessage {
    type: "restart";
    sessionId: string;
}

export type ClientMessage =
    | ClientConnectMessage
    | ClientLanguageMessage
    | ClientLandmarksMessage
    | ClientFinalizeMessage
    | ClientRepeatMessage
    | ClientRestartMessage;

// Messages received from the Gesture Recognition Service.
export interface ServerCaptionMessage {
    type: "caption";
    text: string;
    gloss: string[];
    confidence: number;
    ambiguous?: boolean;
    candidates?: CandidateSign[];
}

// Partial (preview) caption for a gesture still in progress (KAN-25).
export interface ServerPartialCaptionMessage {
    type: "partial_caption";
    text: string;
    gloss: string[];
    confidence: number;
    partial: true;
    ambiguous?: boolean;
    candidates?: CandidateSign[];
}

export interface ServerStateMessage {
    type: "state";
    state: ServerState;
}

export interface ServerLifecycleMessage {
    type: "lifecycle";
    sessionId: string;
    phase: LifecyclePhase;
    reason: string;
    signerPresent: boolean;
    signerPositioned: boolean;
    inactivityMs: number;
}

export interface ServerUnrecognizedMessage {
    type: "unrecognized";
}

export interface ServerErrorMessage {
    type: "error";
    message: string;
}

export interface ServerWarningMessage {
    type: "warning";
    code: string;
    recoverable: boolean;
}

// One recognized sign of a finished utterance (docs/websocket-contract.md).
export interface GlossToken {
    gloss: string;
    confidence: number;
    startMs: number;
    endMs: number;
    status: GlossStatus;
    repeats: number;
}

// Sent when an utterance ends: the ordered signs with their confidence.
export interface ServerGlossSequenceMessage {
    type: "gloss_sequence";
    sessionId: string;
    utteranceId: number;
    glosses: GlossToken[];
    glossText: string;
    gaps: number[];
    startMs: number;
    endMs: number;
    boundary: string;
    /** Armenian variant the glosses are written in. */
    language?: Language;
    isQuestion?: boolean;
    isNegation?: boolean;
    questionConfidence?: number;
    negationConfidence?: number;
}

// Sent after the gloss sequence: the Armenian sentence from the NLP layer.
export interface ServerSentenceMessage {
    type: "sentence";
    sessionId: string;
    utteranceId: number;
    text: string;
    status: SentenceStatus;
    glossText: string;
    warnings: string[];
    provider: string | null;
    model: string | null;
    /** Armenian variant the sentence is written in. */
    language?: Language;
    latencyMs: number;
}

// Confirms the Armenian variant the session now uses.
export interface ServerLanguageMessage {
    type: "language";
    language: Language;
}

export type ServerMessage =
    | ServerLanguageMessage
    | ServerCaptionMessage
    | ServerPartialCaptionMessage
    | ServerStateMessage
    | ServerLifecycleMessage
    | ServerUnrecognizedMessage
    | ServerGlossSequenceMessage
    | ServerSentenceMessage
    | ServerWarningMessage
    | ServerErrorMessage;

// The signed-in user as the browser sees it.
export interface AuthUser {
    id: string;
    email: string;
    name: string | null;
    avatarUrl: string | null;
    /** Save every recognized sentence to the history without a click. */
    autoSave: boolean;
    /** Landmarks may be stored with the corrections the user sends (KAN-47). */
    feedbackOptIn: boolean;
    /** "google" accounts have a fixed email and may have no password. */
    authProvider: "local" | "google";
    /** False for accounts that only sign in with Google. */
    hasPassword: boolean;
}

// A caption the user saved, as returned by the history API.
export interface SavedCaption {
    id: string;
    sessionId: string;
    text: string;
    /** The recognized text before the user edited it; null when never edited. */
    originalText: string | null;
    glosses: string[];
    confidence: number | null;
    /** True when the language model formed the sentence, false for raw glosses. */
    isNlpGenerated: boolean;
    /** Armenian variant the sentence was recognized in; selects the TTS voice. */
    language: Language;
    isFavorite: boolean;
    savedAt: string | null;
    createdAt: string;
}

export interface SavedCaptionPage {
    items: SavedCaption[];
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
}

export interface AuthSession {
    token: string;
    user: AuthUser;
}

export interface PracticeStats {
    totalPracticed: number;
    totalCorrect: number;
    currentStreak: number;
    bestStreak: number;
    lastPracticedAt: string | null;
}

export interface CustomGestureSampleFrame {
    l: Array<[number, number]> | null;
    r: Array<[number, number]> | null;
    p: Array<[number, number]> | null;
}

export interface CustomGestureItem {
    id: string;
    label: string;
    language: Language;
    sampleCount: number;
    samples: CustomGestureSampleFrame[][];
    createdAt: string;
    updatedAt: string;
}
