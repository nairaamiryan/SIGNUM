import { NextResponse } from "next/server";
import { ERROR_MESSAGES } from "@/lib/constants";
import { findDictionaryGloss, normalizeSignName } from "@/lib/customSigns";
import { createCustomSign, listCustomSigns } from "@/lib/repositories/customSigns";
import { customSignSchema } from "@/lib/schemas";
import { getUserId } from "@/lib/session-auth";

// Signs created on the collect page (KAN-52). GET lists them; POST creates one, or answers
// with the sign that already has this text (a dictionary sign or an earlier new sign).

export async function GET(req: Request) {
    const userId = getUserId(req);
    if (!userId) return NextResponse.json({ error: ERROR_MESSAGES.UNAUTHORIZED }, { status: 401 });
    return NextResponse.json({ signs: await listCustomSigns() });
}

export async function POST(req: Request) {
    const userId = getUserId(req);
    if (!userId) return NextResponse.json({ error: ERROR_MESSAGES.UNAUTHORIZED }, { status: 401 });

    const body: unknown = await req.json().catch(() => null);
    const parsed = customSignSchema.safeParse(body);
    const gloss = parsed.success ? normalizeSignName(parsed.data.name) : null;
    if (!gloss) {
        return NextResponse.json({ error: ERROR_MESSAGES.INVALID_INPUT }, { status: 400 });
    }

    const dictionaryGloss = findDictionaryGloss(gloss);
    if (dictionaryGloss) {
        return NextResponse.json({ gloss: dictionaryGloss, created: false, custom: false });
    }
    const { created } = await createCustomSign(userId, gloss);
    return NextResponse.json({ gloss, created, custom: true }, { status: created ? 201 : 200 });
}
