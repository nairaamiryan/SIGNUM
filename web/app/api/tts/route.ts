import { NextResponse } from "next/server";
import { ERROR_MESSAGES, HttpStatus } from "@/lib/constants";
import { ttsRequestSchema } from "@/lib/schemas";
import { gestureServiceHttpUrl } from "@/lib/subtitles";

export async function POST(req: Request) {
    let body: unknown;
    try {
        body = await req.json();
    } catch {
        return NextResponse.json(
            { error: ERROR_MESSAGES.INVALID_INPUT },
            { status: HttpStatus.BAD_REQUEST },
        );
    }

    const parsed = ttsRequestSchema.safeParse(body);
    if (!parsed.success) {
        return NextResponse.json(
            { error: ERROR_MESSAGES.INVALID_INPUT },
            { status: HttpStatus.BAD_REQUEST },
        );
    }

    const upstreamBase = process.env.GESTURE_SERVICE_URL || process.env.NEXT_PUBLIC_WS_URL;
    const targetUrl = gestureServiceHttpUrl(upstreamBase, "/tts");
    if (!targetUrl) {
        return NextResponse.json(
            { error: "TTS service is not configured" },
            { status: HttpStatus.SERVICE_UNAVAILABLE },
        );
    }

    try {
        const upstream = await fetch(targetUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(parsed.data),
        });

        if (!upstream.ok) {
            return NextResponse.json(
                { error: "TTS synthesis failed" },
                {
                    status:
                        upstream.status === HttpStatus.BAD_REQUEST
                            ? HttpStatus.BAD_REQUEST
                            : HttpStatus.SERVICE_UNAVAILABLE,
                },
            );
        }

        const wav = await upstream.arrayBuffer();
        return new Response(wav, {
            status: 200,
            headers: {
                "Content-Type": "audio/wav",
                "Cache-Control": "no-store",
            },
        });
    } catch {
        return NextResponse.json(
            { error: "Unable to reach TTS service" },
            { status: HttpStatus.SERVICE_UNAVAILABLE },
        );
    }
}
