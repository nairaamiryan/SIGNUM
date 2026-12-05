import { NextResponse } from "next/server";
import { ERROR_MESSAGES } from "@/lib/constants";
import { listRecordingsForExport } from "@/lib/repositories/recordings";
import { recordingExportQuerySchema } from "@/lib/schemas";
import { isServiceRequest } from "@/lib/service-auth";

// The collected recordings for training (KAN-50), read page by page by
// gesture-service/scripts/export_recordings.py with the service key. The recordings
// carry no user id or e-mail.
export async function GET(req: Request) {
    if (!isServiceRequest(req)) {
        return NextResponse.json({ error: ERROR_MESSAGES.UNAUTHORIZED }, { status: 401 });
    }
    const query = Object.fromEntries(new URL(req.url).searchParams);
    const parsed = recordingExportQuerySchema.safeParse(query);
    if (!parsed.success) {
        return NextResponse.json({ error: ERROR_MESSAGES.INVALID_INPUT }, { status: 400 });
    }
    return NextResponse.json(await listRecordingsForExport(parsed.data.offset, parsed.data.limit));
}
