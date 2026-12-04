import { describe, expect, it } from "vitest";
import { VIDEO_MAX_BYTES } from "./constants";
import {
    formatSrt,
    formatSrtTimestamp,
    formatVtt,
    formatVttTimestamp,
    gestureServiceHttpUrl,
    validateVideoFile,
    type SubtitleCue,
} from "./subtitles";

describe("video validation and service URL", () => {
    it("accepts valid mp4 and webm files within size limit", () => {
        expect(validateVideoFile({ name: "sign.mp4", type: "video/mp4", size: 1024 })).toBeNull();
        expect(validateVideoFile({ name: "clip.webm", type: "video/webm", size: 5000 })).toBeNull();
    });

    it("rejects unsupported formats and oversized/empty files", () => {
        expect(validateVideoFile({ name: "clip.avi", type: "video/x-msvideo", size: 1000 })).toBe(
            "upload.errors.unsupportedType",
        );
        expect(validateVideoFile({ name: "empty.mp4", type: "video/mp4", size: 0 })).toBe(
            "upload.errors.fileTooLarge",
        );
        expect(
            validateVideoFile({ name: "huge.mp4", type: "video/mp4", size: VIDEO_MAX_BYTES + 1 }),
        ).toBe("upload.errors.fileTooLarge");
    });

    it("derives HTTP subtitle endpoint from WS URL", () => {
        expect(gestureServiceHttpUrl("ws://localhost:8000/ws", "/subtitles")).toBe(
            "http://localhost:8000/subtitles",
        );
        expect(gestureServiceHttpUrl("wss://api.signum.am/ws", "/subtitles")).toBe(
            "https://api.signum.am/subtitles",
        );
        expect(gestureServiceHttpUrl(undefined, "/subtitles")).toBeNull();
    });
});

describe("SRT and VTT formatting", () => {
    const cues: SubtitleCue[] = [
        {
            startMs: 1200,
            endMs: 3750,
            text: "Բարեւ ձեզ։",
            glosses: ["ԲԱՐԵՒ"],
            status: "ok",
        },
        {
            startMs: 3_661_045,
            endMs: 3_663_000,
            text: "Ես ջուր կ՚ուզեմ։",
            glosses: ["ԵՍ", "ՋՈՒՐ", "ՈՒԶԵԼ"],
            status: "ok",
        },
    ];

    it("formats SRT and VTT timestamps accurately", () => {
        expect(formatSrtTimestamp(1200)).toBe("00:00:01,200");
        expect(formatVttTimestamp(1200)).toBe("00:00:01.200");
        expect(formatSrtTimestamp(3_661_045)).toBe("01:01:01,045");
        expect(formatVttTimestamp(3_661_045)).toBe("01:01:01.045");
    });

    it("generates valid UTF-8 SRT and WebVTT files", () => {
        const srt = formatSrt(cues);
        expect(srt).toContain("1\n00:00:01,200 --> 00:00:03,750\nԲարեւ ձեզ։\n");
        expect(srt).toContain("2\n01:01:01,045 --> 01:01:03,000\nԵս ջուր կ՚ուզեմ։\n");

        const vtt = formatVtt(cues);
        expect(vtt.startsWith("WEBVTT\n\n")).toBe(true);
        expect(vtt).toContain("00:00:01.200 --> 00:00:03.750\nԲարեւ ձեզ։\n");
        expect(vtt).toContain("01:01:01.045 --> 01:01:03.000\nԵս ջուր կ՚ուզեմ։\n");
    });
});
