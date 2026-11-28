import { NextResponse } from "next/server";
import { getUserId } from "@/lib/session-auth";
import { ERROR_MESSAGES, ExportFormat } from "@/lib/constants";
import { exportQuerySchema } from "@/lib/schemas";
import { loadHistoryExport } from "@/lib/repositories/savedCaptions";
import { EXPORT_CONTENT_TYPE, exportFilename, formatExport } from "@/lib/historyExport";
import { logger } from "@/lib/logger";

// Exports the saved history of the signed-in user as .txt, .csv or .json. The
// same filters as the history list can be given; without them everything
// saved is exported. Only the user's own captions are ever included.

export async function GET(req: Request) {
    const userId = getUserId(req);
    if (!userId) return NextResponse.json({ error: ERROR_MESSAGES.UNAUTHORIZED }, { status: 401 });

    const parsed = exportQuerySchema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
    if (!parsed.success) {
        return NextResponse.json({ error: ERROR_MESSAGES.INVALID_INPUT }, { status: 400 });
    }
    const { format, tzOffset, ...filters } = parsed.data;

    const { items, sessions } = await loadHistoryExport(
        userId,
        filters,
        format === ExportFormat.JSON,
    );

    const now = new Date();
    const filtered = Boolean(
        filters.q || filters.favorite === "true" || filters.nlp !== "all" || filters.from,
    );
    const body = formatExport(format, {
        exportedAt: now,
        tzOffset,
        filters: filtered
            ? {
                  q: filters.q ?? null,
                  favoritesOnly: filters.favorite === "true",
                  nlp: filters.nlp,
                  from: filters.from ?? null,
                  to: filters.to ?? null,
              }
            : null,
        items,
        sessions,
    });

    logger.info("APP", `History exported (${format}, ${items.length} captions)`, { audit: true });
    return new NextResponse(body, {
        headers: {
            "Content-Type": EXPORT_CONTENT_TYPE[format],
            "Content-Disposition": `attachment; filename="${exportFilename(format, now, tzOffset)}"`,
            "Cache-Control": "no-store",
        },
    });
}
