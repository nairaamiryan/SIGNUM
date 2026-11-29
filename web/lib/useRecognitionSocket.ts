"use client";

import { useRef, useCallback, useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { normalizeLanguage } from "./language";
import type {
    ClientMessage,
    ServerMessage,
    DistributiveOmit,
    UseRecognitionSocketOptions,
    ConnectionState as ConnectionStateType,
} from "./types";
import {
    ConnectionState,
    MAX_RECONNECT_ATTEMPTS,
    RECONNECT_BASE_DELAY_MS,
    RECONNECT_BACKOFF_MULTIPLIER,
} from "./constants";

function generateSessionId(): string {
    return typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `session-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function useRecognitionSocket({
    onCaption,
    onPartialCaption,
    onUnrecognized,
    onServerState,
    onLifecycle,
    onWarning,
    onGlossSequence,
    onSentence,
    onError,
}: UseRecognitionSocketOptions) {
    const { t, i18n } = useTranslation();
    // The Armenian variant selected in the language switcher (KAN-43).
    const language = normalizeLanguage(i18n.language);
    const languageRef = useRef(language);

    const socketRef = useRef<WebSocket | null>(null);
    const sessionIdRef = useRef<string | null>(null);
    const reconnectAttemptsRef = useRef(0);
    const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const intentionalCloseRef = useRef(false);
    // openSocket schedules its own retry; it reaches itself through this ref
    // because a callback cannot refer to the variable that is being declared.
    const openSocketRef = useRef<((isReconnect: boolean) => void) | null>(null);

    const [connectionState, setConnectionState] = useState<ConnectionStateType>(
        ConnectionState.IDLE,
    );

    const clearReconnectTimeout = useCallback(() => {
        if (reconnectTimeoutRef.current) {
            clearTimeout(reconnectTimeoutRef.current);
            reconnectTimeoutRef.current = null;
        }
    }, []);

    const openSocket = useCallback(
        (isReconnect: boolean) => {
            let url = process.env.NEXT_PUBLIC_WS_URL;
            if (!url) {
                console.error("[RecognitionSocket] NEXT_PUBLIC_WS_URL is not configured");
                onError?.(t("connection.notConfigured"));
                setConnectionState(ConnectionState.FAILED);
                return;
            }

            // WebSocket in browsers requires ws:// or wss:// scheme
            if (url.startsWith("https://")) {
                url = url.replace(/^https:\/\//i, "wss://");
            } else if (url.startsWith("http://")) {
                url = url.replace(/^http:\/\//i, "ws://");
            }

            // Ensure /ws endpoint path is appended if missing
            try {
                const httpUrl = url
                    .replace(/^wss:\/\//i, "https://")
                    .replace(/^ws:\/\//i, "http://");
                const parsed = new URL(httpUrl);
                if (!parsed.pathname || parsed.pathname === "/") {
                    parsed.pathname = "/ws";
                    url =
                        (url.startsWith("wss://") ? "wss://" : "ws://") +
                        parsed.host +
                        parsed.pathname +
                        parsed.search;
                }
            } catch {
                if (!url.endsWith("/ws")) {
                    url = url.replace(/\/+$/, "") + "/ws";
                }
            }

            console.log(`[RecognitionSocket] Connecting to ${url} (reconnect=${isReconnect})...`);
            setConnectionState(
                isReconnect ? ConnectionState.RECONNECTING : ConnectionState.CONNECTING,
            );

            const socket = new WebSocket(url);
            socketRef.current = socket;

            socket.onopen = () => {
                console.log(
                    `[RecognitionSocket] WebSocket connected successfully to ${url}. Session: ${sessionIdRef.current ?? "none"}`,
                );
                reconnectAttemptsRef.current = 0;
                setConnectionState(ConnectionState.OPEN);

                if (sessionIdRef.current) {
                    socket.send(
                        JSON.stringify({
                            type: "connect",
                            sessionId: sessionIdRef.current,
                            // The server writes signs and sentences in this variant.
                            language: languageRef.current,
                        }),
                    );
                }
            };

            socket.onclose = (event) => {
                console.warn(
                    `[RecognitionSocket] WebSocket disconnected (code: ${event.code}, reason: ${event.reason || "none"}, clean: ${event.wasClean})`,
                );
                if (intentionalCloseRef.current) {
                    setConnectionState(ConnectionState.CLOSED);
                    return;
                }

                // Unexpected close — attempt to reconnect with backoff.
                if (reconnectAttemptsRef.current < MAX_RECONNECT_ATTEMPTS) {
                    const attempt = reconnectAttemptsRef.current + 1;
                    reconnectAttemptsRef.current = attempt;
                    const delay =
                        RECONNECT_BASE_DELAY_MS * RECONNECT_BACKOFF_MULTIPLIER ** (attempt - 1);

                    console.log(
                        `[RecognitionSocket] Reconnecting attempt ${attempt}/${MAX_RECONNECT_ATTEMPTS} in ${delay}ms...`,
                    );
                    setConnectionState(ConnectionState.RECONNECTING);
                    reconnectTimeoutRef.current = setTimeout(() => {
                        openSocketRef.current?.(true);
                    }, delay);
                } else {
                    console.error(
                        "[RecognitionSocket] Max reconnect attempts reached. Connection failed.",
                    );
                    setConnectionState(ConnectionState.FAILED);
                    onError?.(t("connection.error"));
                }
            };

            socket.onerror = (event) => {
                console.error("[RecognitionSocket] WebSocket encountered an error:", event);
                onError?.(t("connection.error"));
            };

            socket.onmessage = (event) => {
                try {
                    const message: ServerMessage = JSON.parse(event.data);

                    switch (message.type) {
                        case "caption":
                            onCaption?.(
                                message.text,
                                message.gloss,
                                message.confidence,
                                message.ambiguous,
                                message.candidates,
                            );
                            break;
                        case "partial_caption":
                            onPartialCaption?.(message.text, message.gloss, message.confidence);
                            break;
                        case "unrecognized":
                            onUnrecognized?.();
                            break;
                        case "state":
                            onServerState?.(message.state);
                            break;
                        case "lifecycle":
                            onLifecycle?.(message);
                            break;
                        case "warning":
                            onWarning?.(message.code, message.recoverable);
                            break;
                        case "gloss_sequence":
                            onGlossSequence?.(message);
                            break;
                        case "sentence":
                            onSentence?.(message);
                            break;
                        case "language":
                            // Confirmation of the variant; nothing to do.
                            break;
                        case "error":
                            onError?.(message.message);
                            break;
                    }
                } catch {
                    console.warn(
                        "Received malformed message from Gesture Recognition Service:",
                        event.data,
                    );
                }
            };
        },
        [
            onCaption,
            onPartialCaption,
            onUnrecognized,
            onServerState,
            onLifecycle,
            onWarning,
            onGlossSequence,
            onSentence,
            onError,
            t,
        ],
    );

    useEffect(() => {
        openSocketRef.current = openSocket;
    }, [openSocket]);

    // Tell the open session when the user switches language; a session that opens
    // later gets the current language with its "connect" message.
    useEffect(() => {
        languageRef.current = language;
        if (socketRef.current?.readyState === WebSocket.OPEN && sessionIdRef.current) {
            socketRef.current.send(
                JSON.stringify({ type: "language", sessionId: sessionIdRef.current, language }),
            );
        }
    }, [language]);

    const connect = useCallback(
        (explicitSessionId?: string) => {
            clearReconnectTimeout();
            intentionalCloseRef.current = false;
            reconnectAttemptsRef.current = 0;
            sessionIdRef.current = explicitSessionId || generateSessionId();
            openSocket(false);
        },
        [openSocket, clearReconnectTimeout],
    );

    const disconnect = useCallback(() => {
        intentionalCloseRef.current = true;
        clearReconnectTimeout();
        socketRef.current?.close();
        socketRef.current = null;
        sessionIdRef.current = null;
        setConnectionState(ConnectionState.IDLE);
    }, [clearReconnectTimeout]);

    const send = useCallback((message: DistributiveOmit<ClientMessage, "sessionId">) => {
        if (socketRef.current?.readyState === WebSocket.OPEN && sessionIdRef.current) {
            socketRef.current.send(JSON.stringify({ ...message, sessionId: sessionIdRef.current }));
        }
    }, []);

    // Handle application interruption (tab backgrounded or page closed) by
    // resetting any open utterance on the server so stale buffers don't linger.
    useEffect(() => {
        const handleInterruption = () => {
            if (socketRef.current?.readyState === WebSocket.OPEN && sessionIdRef.current) {
                socketRef.current.send(
                    JSON.stringify({ type: "restart", sessionId: sessionIdRef.current }),
                );
            }
        };
        const handleVisibility = () => {
            if (document.visibilityState === "hidden") {
                handleInterruption();
            }
        };
        document.addEventListener("visibilitychange", handleVisibility);
        window.addEventListener("pagehide", handleInterruption);
        return () => {
            document.removeEventListener("visibilitychange", handleVisibility);
            window.removeEventListener("pagehide", handleInterruption);
        };
    }, []);

    // Ensure the socket and any pending reconnect are cleaned up on unmount.
    useEffect(() => {
        return () => {
            intentionalCloseRef.current = true;
            clearReconnectTimeout();
            socketRef.current?.close();
        };
    }, [clearReconnectTimeout]);

    return {
        connect,
        disconnect,
        send,
        connectionState,
        connected: connectionState === ConnectionState.OPEN,
    };
}
