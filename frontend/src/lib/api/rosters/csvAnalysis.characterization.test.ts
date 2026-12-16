// Characterization tests: pin CURRENT request shapes, headers, multipart boundaries and hydration for Resource 5 API functions.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    closeDeviceShare,
    createDeviceShare,
    fetchCsvAnalyze,
    fetchDeviceLessonPlans,
    fetchSessionPlannerAnalyze,
    heartbeatDeviceShare,
} from "../../serverApi";

const fetchMock = vi.fn();

beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("fetchCsvAnalyze request & hydration", () => {
    it("POSTs FormData with csv_file first, credentials: include, and no manual Content-Type header (browser sets boundary)", async () => {
        fetchMock.mockResolvedValueOnce(json({
            success: true,
            meta: { warnings: ["minor warning"] },
            rosters: [{
                sessionKey: "s-1",
                courseCode: "1001",
                serviceName: "Splash 1",
                location: "Pool A",
                time: "09:00-09:30",
                instructor: "",
                Students: [{ name: "Pat Fake", phone: "555-0100", instructor: "", level: "Splash 1" }],
            }],
            totalStudents: 1,
            extracted: {
                totalSessions: 1,
                totalClasses: 1,
                sessions: [{ sessionKey: "s-1", dayOfWeek: "Sa" }],
                classesBySession: {},
            },
            candidates: [{
                candidateKey: "cand-1",
                extractedSessionKeys: ["s-1"],
                rawLocations: ["Pool A"],
                dayOfWeek: "Sa",
                sessionSeason: "Fall",
                sessionYear: 2026,
                startDate: "2026-09-01",
                endDate: "2026-11-30",
                location: "Pool A",
                sessionStartTime24: "09:00",
                sessionEndTime24: "09:30",
                classCount: 1,
                studentCount: 1,
                waitlistCount: 0,
                courseCodes: ["1001"],
                matchedSession: null,
            }],
            rostersByCandidateKey: {
                "cand-1": [{
                    sessionKey: "s-1",
                    code: "1001",
                    serviceName: "Splash 1",
                    location: "Pool A",
                    time: "09:00-09:30",
                    instructor: "",
                    students: [{ name: "Pat Fake", phone: "555-0100", instructor: "", level: "Splash 1", waitlist: true }],
                }],
            },
        }));

        const file = new File(["csv-data"], "roster.csv", { type: "text/csv" });
        const result = await fetchCsvAnalyze(file);

        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe("/api/analyzeCSV");
        expect(init.method).toBe("POST");
        expect(init.credentials).toBe("include");
        expect(init.headers).toBeUndefined();
        const body = init.body as FormData;
        expect(body).toBeInstanceOf(FormData);
        expect(Array.from(body.keys())).toEqual(["csv_file"]);
        expect((body.get("csv_file") as File).name).toBe("roster.csv");

        expect(result.warnings).toEqual(["minor warning"]);
        expect(result.rosters[0]).toMatchObject({
            code: "1001",
            day: "Sa",
            schedule: "Sa",
            studentCount: 1,
            waitlistCount: 0,
        });
        expect(result.candidates[0]).toMatchObject({
            sessionKey: "cand-1",
            sourceSessionKeys: ["s-1"],
        });
        expect(result.rostersByCandidateKey["cand-1"][0].waitlistCount).toBe(1);
    });

    it("appends optional full-time scope fields when truthy and omits zero/empty ones", async () => {
        fetchMock.mockResolvedValueOnce(json({ success: true, rosters: [], totalStudents: 0, extracted: null, candidates: [], rostersByCandidateKey: {} }));
        const file = new File(["csv"], "ft.csv", { type: "text/csv" });
        await fetchCsvAnalyze(file, { teamId: "team-1", termSeason: "fall", termYear: 2026, day: "Mo" });
        const body = (fetchMock.mock.calls[0][1] as RequestInit).body as FormData;
        expect(Array.from(body.keys())).toEqual(["csv_file", "teamId", "termSeason", "termYear", "day"]);
        expect(body.get("teamId")).toBe("team-1");
        expect(body.get("termSeason")).toBe("fall");
        expect(body.get("termYear")).toBe("2026");
        expect(body.get("day")).toBe("Mo");

        fetchMock.mockResolvedValueOnce(json({ success: true, rosters: [], totalStudents: 0, extracted: null, candidates: [], rostersByCandidateKey: {} }));
        await fetchCsvAnalyze(file, { teamId: "team-1", termYear: 0, day: "" });
        const body2 = (fetchMock.mock.calls[1][1] as RequestInit).body as FormData;
        expect(Array.from(body2.keys())).toEqual(["csv_file", "teamId"]);
    });

    it("throws verbatim error body on non-2xx or fallback message when body is empty", async () => {
        const file = new File(["bad"], "bad.csv", { type: "text/csv" });
        fetchMock.mockResolvedValueOnce(new Response("Missing team id", { status: 400 }));
        await expect(fetchCsvAnalyze(file)).rejects.toThrow("Missing team id");

        fetchMock.mockResolvedValueOnce(new Response("", { status: 500 }));
        await expect(fetchCsvAnalyze(file)).rejects.toThrow("Failed to analyze CSV");
    });
});

describe("fetchSessionPlannerAnalyze multipart boundary", () => {
    it("omits headers so browser sets multipart boundary with activity_summary_file and roster_file", async () => {
        fetchMock.mockResolvedValueOnce(json({ success: true, dataset: { classes: [], participants: [] }, meta: {} }));
        const summary = new File(["a"], "activity.csv", { type: "text/csv" });
        const roster = new File(["b"], "roster.csv", { type: "text/csv" });
        await fetchSessionPlannerAnalyze(summary, roster);
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe("/api/session-planner/analyze");
        expect(init.method).toBe("POST");
        expect(init.credentials).toBe("include");
        expect(init.headers).toBeUndefined();
        expect(Array.from((init.body as FormData).keys())).toEqual(["activity_summary_file", "roster_file"]);
    });
});

describe("deviceShares & fetchDeviceLessonPlans requests", () => {
    it("createDeviceShare sends POST /api/device-shares with optional sessionId", async () => {
        fetchMock
            .mockResolvedValueOnce(json({ id: "s1", hostToken: "ht", codes: [], expiresAt: "2026-10-01T00:00:00Z" }, 201))
            .mockResolvedValueOnce(json({ id: "s2", hostToken: "ht2", codes: [], expiresAt: "2026-10-01T00:00:00Z" }, 201));
        await createDeviceShare([{ instructor: "Alex", package: { kind: "rec-tablet-classes" } }]);
        await createDeviceShare([{ instructor: "Alex", package: { kind: "rec-tablet-classes" } }], "sess-1");
        expect(fetchMock.mock.calls[0][0]).toBe("/api/device-shares");
        expect(JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body))).toEqual({
            packages: [{ instructor: "Alex", package: { kind: "rec-tablet-classes" } }],
        });
        expect(JSON.parse(String((fetchMock.mock.calls[1][1] as RequestInit).body))).toEqual({
            packages: [{ instructor: "Alex", package: { kind: "rec-tablet-classes" } }],
            sessionId: "sess-1",
        });
    });

    it("heartbeatDeviceShare and closeDeviceShare encode id, send hostToken, and close sets keepalive: true and handles 204", async () => {
        fetchMock.mockResolvedValueOnce(json({ expiresAt: "2026-10-01T00:01:00Z" }));
        await heartbeatDeviceShare("share/1", "tok-1");
        expect(fetchMock.mock.calls[0][0]).toBe("/api/device-shares/share%2F1/heartbeat");
        expect((fetchMock.mock.calls[0][1] as RequestInit).credentials).toBe("include");
        expect(JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body))).toEqual({ hostToken: "tok-1" });

        fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
        const closed = await closeDeviceShare("share/1", "tok-1");
        expect(closed).toBeUndefined();
        expect(fetchMock.mock.calls[1][0]).toBe("/api/device-shares/share%2F1/close");
        expect((fetchMock.mock.calls[1][1] as RequestInit).keepalive).toBe(true);
        expect(JSON.parse(String((fetchMock.mock.calls[1][1] as RequestInit).body))).toEqual({ hostToken: "tok-1" });
    });

    it("fetchDeviceLessonPlans sends GET /api/sessions/:id/device-lesson-plans with credentials", async () => {
        fetchMock.mockResolvedValueOnce(json({ plans: [] }));
        await fetchDeviceLessonPlans("sess/1");
        expect(fetchMock.mock.calls[0][0]).toBe("/api/sessions/sess%2F1/device-lesson-plans");
        expect((fetchMock.mock.calls[0][1] as RequestInit).credentials).toBe("include");
    });
});
