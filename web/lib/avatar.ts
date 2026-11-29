import { AVATAR_MAX_BYTES, AVATAR_MIME_TYPES, type AvatarMimeType } from "./constants";

/**
 * Finds the real format of an image from its first bytes, so the declared
 * Content-Type of an upload is never trusted. Returns null for anything but
 * JPEG, PNG and WebP.
 */
export function detectImageType(bytes: Uint8Array): AvatarMimeType | null {
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
        return "image/jpeg";
    }
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (bytes.length >= png.length && png.every((value, index) => bytes[index] === value)) {
        return "image/png";
    }
    const ascii = (start: number, text: string) =>
        text.split("").every((char, index) => bytes[start + index] === char.charCodeAt(0));
    if (bytes.length >= 12 && ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp";
    return null;
}

export function toDataUrl(bytes: Uint8Array, mimeType: AvatarMimeType): string {
    return `data:${mimeType};base64,${Buffer.from(bytes).toString("base64")}`;
}

/** Why a picked picture cannot be used, as an i18n key; null when it is fine. */
export function avatarFileError(file: { type: string; size: number }): string | null {
    if (!(AVATAR_MIME_TYPES as readonly string[]).includes(file.type)) {
        return "profile.avatar.errors.type";
    }
    if (file.size > AVATAR_MAX_BYTES) return "profile.avatar.errors.tooLarge";
    return null;
}
