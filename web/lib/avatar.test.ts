import { describe, expect, it } from "vitest";
import { avatarFileError, detectImageType, toDataUrl } from "./avatar";
import { AVATAR_MAX_BYTES } from "./constants";

const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const webp = Uint8Array.from([
    ...Array.from("RIFF", (c) => c.charCodeAt(0)),
    0,
    0,
    0,
    0,
    ...Array.from("WEBP", (c) => c.charCodeAt(0)),
]);

describe("detectImageType", () => {
    it("recognises JPEG, PNG and WebP by their first bytes", () => {
        expect(detectImageType(jpeg)).toBe("image/jpeg");
        expect(detectImageType(png)).toBe("image/png");
        expect(detectImageType(webp)).toBe("image/webp");
    });

    it("rejects other formats and short input", () => {
        expect(detectImageType(new TextEncoder().encode("<svg></svg>"))).toBeNull();
        expect(detectImageType(new TextEncoder().encode("GIF89a......"))).toBeNull();
        expect(detectImageType(Uint8Array.from([0xff, 0xd8]))).toBeNull();
        expect(detectImageType(new Uint8Array())).toBeNull();
    });

    it("rejects RIFF files that are not WebP", () => {
        const wave = Uint8Array.from([
            ...Array.from("RIFF", (c) => c.charCodeAt(0)),
            0,
            0,
            0,
            0,
            ...Array.from("WAVE", (c) => c.charCodeAt(0)),
        ]);
        expect(detectImageType(wave)).toBeNull();
    });
});

describe("toDataUrl", () => {
    it("builds a base64 data URL", () => {
        expect(toDataUrl(Uint8Array.from([1, 2, 3]), "image/png")).toBe(
            "data:image/png;base64,AQID",
        );
    });
});

describe("avatarFileError", () => {
    it("accepts supported types within the size limit", () => {
        expect(avatarFileError({ type: "image/png", size: 1000 })).toBeNull();
        expect(avatarFileError({ type: "image/jpeg", size: AVATAR_MAX_BYTES })).toBeNull();
        expect(avatarFileError({ type: "image/webp", size: 1 })).toBeNull();
    });

    it("rejects other types and files that are too large", () => {
        expect(avatarFileError({ type: "image/gif", size: 1000 })).toBe(
            "profile.avatar.errors.type",
        );
        expect(avatarFileError({ type: "", size: 1000 })).toBe("profile.avatar.errors.type");
        expect(avatarFileError({ type: "image/png", size: AVATAR_MAX_BYTES + 1 })).toBe(
            "profile.avatar.errors.tooLarge",
        );
    });
});
