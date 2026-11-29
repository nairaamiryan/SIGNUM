import { afterEach, describe, expect, it, vi } from "vitest";
import {
    buildExportQuery,
    buildHistoryQuery,
    CaptionsRequestError,
    dayRange,
    deleteAllSavedCaptionsRequest,
    exportSavedCaptions,
    fetchSavedCaptions,
    saveCaptionRequest,
    updateSavedCaptionRequest,
    type HistoryFilters,
} from "./captionsClient";
import { ApiRoute, ExportFormat, Language, NlpFilter } from "./constants";

const filters: HistoryFilters = {
    page: 1,
    pageSize: 10,
    q: "",
    favoritesOnly: false,
    nlp: NlpFilter.ALL,
    date: "",
};

function mockFetch(status: number, body: unknown = {}) {
    const fetchMock = vi.fn().mockResolvedValue({
        ok: status >= 200 && status < 300,
        status,
        json: async () => body,
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("history query", () => {
    it("sends only the paging when nothing is filtered", () => {
        expect(buildHistoryQuery(filters)).toBe("page=1&pageSize=10");
    });

    it("sends the search, favorites and NLP filters", () => {
        const params = new URLSearchParams(
            buildHistoryQuery({
                ...filters,
                page: 2,
                q: "  ջուր ",
                favoritesOnly: true,
                nlp: NlpFilter.RAW,
            }),
        );
        expect(params.get("page")).toBe("2");
        expect(params.get("q")).toBe("ջուր");
        expect(params.get("favorite")).toBe("true");
        expect(params.get("nlp")).toBe("raw");
    });

    it("turns the chosen day into a range of the local day", () => {
        const range = dayRange("2026-11-28");
        expect(range).not.toBeNull();
        const from = new Date(range!.from);
        const to = new Date(range!.to);
        expect([from.getFullYear(), from.getMonth(), from.getDate(), from.getHours()]).toEqual([
            2026, 10, 28, 0,
        ]);
        expect([to.getMonth(), to.getDate(), to.getHours()]).toEqual([10, 29, 0]);

        const params = new URLSearchParams(buildHistoryQuery({ ...filters, date: "2026-11-28" }));
        expect(params.get("from")).toBe(range!.from);
        expect(params.get("to")).toBe(range!.to);
    });

    it("ignores a date that is not a day", () => {
        expect(dayRange("")).toBeNull();
        expect(dayRange("28.11.2026")).toBeNull();
    });
});

describe("saved captions requests", () => {
    it("saves a caption with the token", async () => {
        const fetchMock = mockFetch(201, { id: "c1" });
        const body = {
            sessionId: "s",
            text: "T",
            glosses: ["A"],
            isNlpGenerated: true,
            language: Language.HY_AM,
        };

        await saveCaptionRequest("jwt", body);

        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toBe(ApiRoute.CAPTIONS);
        expect(init.method).toBe("POST");
        expect(init.headers.Authorization).toBe("Bearer jwt");
        expect(JSON.parse(init.body)).toEqual(body);
    });

    it("lists the saved captions with the filters in the query", async () => {
        const fetchMock = mockFetch(200, { items: [], total: 0 });
        await fetchSavedCaptions("jwt", { ...filters, favoritesOnly: true });
        expect(fetchMock.mock.calls[0][0]).toBe(
            `${ApiRoute.CAPTIONS}?page=1&pageSize=10&favorite=true`,
        );
    });

    it("updates one caption by id", async () => {
        const fetchMock = mockFetch(200, { id: "a/b" });
        await updateSavedCaptionRequest("jwt", "a/b", { isFavorite: true });
        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toBe(`${ApiRoute.CAPTIONS}/a%2Fb`);
        expect(init.method).toBe("PATCH");
    });

    it("deletes all captions", async () => {
        const fetchMock = mockFetch(200, { deleted: 3 });
        await deleteAllSavedCaptionsRequest("jwt");
        expect(fetchMock.mock.calls[0][1].method).toBe("DELETE");
    });

    it("fails with the status of a rejected request", async () => {
        mockFetch(401);
        await expect(fetchSavedCaptions("jwt", filters)).rejects.toMatchObject({
            name: "CaptionsRequestError",
            status: 401,
        });
        await expect(fetchSavedCaptions("jwt", filters)).rejects.toBeInstanceOf(
            CaptionsRequestError,
        );
    });
});

describe("export", () => {
    it("asks for everything with only the format and the time zone", () => {
        expect(buildExportQuery(ExportFormat.CSV, null, -240)).toBe("format=csv&tzOffset=-240");
    });

    it("sends the filters, but no paging, when the current results are exported", () => {
        const params = new URLSearchParams(
            buildExportQuery(
                ExportFormat.JSON,
                { ...filters, page: 3, q: "ջուր", favoritesOnly: true, nlp: NlpFilter.NLP },
                0,
            ),
        );
        expect(params.get("format")).toBe("json");
        expect(params.get("q")).toBe("ջուր");
        expect(params.get("favorite")).toBe("true");
        expect(params.get("nlp")).toBe("nlp");
        expect(params.has("page")).toBe(false);
        expect(params.has("pageSize")).toBe(false);
    });

    it("downloads the file under a timestamped name", async () => {
        const blob = new Blob(["x"]);
        const fetchMock = vi
            .fn()
            .mockResolvedValue({ ok: true, status: 200, blob: async () => blob });
        vi.stubGlobal("fetch", fetchMock);

        const file = await exportSavedCaptions(
            "jwt",
            ExportFormat.TXT,
            null,
            new Date(2026, 10, 28, 12, 0, 0),
        );

        expect(file.blob).toBe(blob);
        expect(file.filename).toBe("signum-history-2026-11-28.txt");
        const [url, init] = fetchMock.mock.calls[0];
        expect(url.startsWith(`${ApiRoute.CAPTIONS}/export?format=txt`)).toBe(true);
        expect(init.headers.Authorization).toBe("Bearer jwt");
    });

    it("fails when the server refuses", async () => {
        mockFetch(401);
        await expect(exportSavedCaptions("jwt", ExportFormat.CSV, null)).rejects.toMatchObject({
            status: 401,
        });
    });
});
