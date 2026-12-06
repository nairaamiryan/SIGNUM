import { NextResponse } from "next/server";
import { ERROR_MESSAGES } from "@/lib/constants";
import { listFeedbackForExport } from "@/lib/repositories/feedback";
import { feedbackExportQuerySchema, languageSchema } from "@/lib/schemas";
import { isServiceRequest } from "@/lib/service-auth";

// The corrections for retraining (KAN-47), read page by page with the service key, optionally
// for one language (`?language=hy-AM`). They carry no user id or e-mail.
export async function GET(req: Request) {
    if (!isServiceRequest(req)) {
        return NextResponse.json({ error: ERROR_MESSAGES.UNAUTHORIZED }, { status: 401 });
    }
    const query = Object.fromEntries(new URL(req.url).searchParams);
    const parsed = feedbackExportQuerySchema.safeParse(query);
    const language =
        query.language === undefined ? undefined : languageSchema.safeParse(query.language);
    if (!parsed.success || (language && !language.success)) {
        return NextResponse.json({ error: ERROR_MESSAGES.INVALID_INPUT }, { status: 400 });
    }
    return NextResponse.json(
        await listFeedbackForExport(
            parsed.data.offset,
            parsed.data.limit,
            language?.success ? language.data : undefined,
        ),
    );
}
