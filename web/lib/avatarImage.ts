import { AVATAR_SIZE_PX } from "./constants";

/**
 * Crops the picture to a centred square and scales it to AVATAR_SIZE_PX, so
 * only a small image is uploaded, stored and kept in the browser session.
 * Browser only (canvas).
 */
export async function resizeAvatar(file: Blob): Promise<Blob> {
    const bitmap = await createImageBitmap(file);
    try {
        const side = Math.min(bitmap.width, bitmap.height);
        const canvas = document.createElement("canvas");
        canvas.width = AVATAR_SIZE_PX;
        canvas.height = AVATAR_SIZE_PX;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Canvas is not available");
        context.drawImage(
            bitmap,
            (bitmap.width - side) / 2,
            (bitmap.height - side) / 2,
            side,
            side,
            0,
            0,
            AVATAR_SIZE_PX,
            AVATAR_SIZE_PX,
        );
        return await new Promise<Blob>((resolve, reject) => {
            // Browsers that cannot encode WebP fall back to PNG on their own.
            canvas.toBlob(
                (blob) => (blob ? resolve(blob) : reject(new Error("Could not encode image"))),
                "image/webp",
                0.9,
            );
        });
    } finally {
        bitmap.close();
    }
}
