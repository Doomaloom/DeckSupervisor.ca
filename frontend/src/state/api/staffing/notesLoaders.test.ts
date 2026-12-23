import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getActiveRosterEditsReader, onNotesDataWritten, withActiveRosterEditsReader } from "../../../lib/notesDataEvents";
import {
    requestAssignmentsApi,
    createSessionNote,
    createSessionReport,
    deleteRosterStudentLevelEdit,
    deleteSessionNote,
    deleteSessionReport,
    setRosterClassLevel,
    syncReportCards,
    updateSessionNote,
    updateSessionReport,
    upsertRosterLevelEdit,
    upsertRosterStudentLevelEdit,
} from "../../../lib/serverApi";
import { clearSessionLoader, isSupersededRead, sessionLoaderStats } from "../sessions/sessionsLoader";
import { invalidateNotes, loadSessionNotes, notesEpoch } from "./notes";
import { invalidateReports, loadSessionReports, reportsEpoch } from "../reporting/reports";
import { invalidateRosterEdits, loadRosterEdits, rosterEditsEpoch, withRosterEditsLoaderScope } from "../rosters/rosterEdits";
import { assignmentsEpoch, invalidateAssignments, loadRequestAssignments } from "../rosters/rosterEditsAssignments";
import { invalidateTotals, loadReportCardTotals, totalsEpoch } from "../reporting/totals";

const S1 = "00000000-0000-4000-8000-0000000000b1";
const S2 = "00000000-0000-4000-8000-0000000000b2";
const T1 = "00000000-0000-4000-8000-0000000000c1";
const JSON_HEADERS = { "Content-Type": "application/json" };

type Held = { resolve: (r: Response) => void; reject: (e: unknown) => void };
let pending: Held[];
let calls: Array<{ url: string; init: RequestInit | undefined }>;
let fetchMock: ReturnType<typeof vi.fn>;
let offWrite: () => void;
let writeKinds: string[];

beforeEach(() => {
    clearSessionLoader();
    pending = [];
    calls = [];
    writeKinds = [];
    offWrite = onNotesDataWritten((kind) => writeKinds.push(kind));
    fetchMock = vi.fn((url: string, init?: RequestInit) => {
        calls.push({ url, init });
        return new Promise<Response>((resolve, reject) => {
            pending.push({ resolve, reject });
        });
    });
    vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
    offWrite();
    clearSessionLoader();
    vi.unstubAllGlobals();
});

const json = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: JSON_HEADERS });

describe("Resource 4 shared loaders (outside Redux)", () => {
    it("deduplicates concurrent identical reads and returns distinct structuredClone copies", async () => {
        const scope = { generation: 1, userId: "User-A" };
        const p1 = loadSessionNotes(scope, { sessionId: S1 });
        const p2 = loadSessionNotes({ generation: 1, userId: "user-a" }, { sessionId: S1.toUpperCase() });
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(sessionLoaderStats().inflight).toBe(1);

        pending[0].resolve(json({ notes: [{ id: "n1", text: "Hello" }] }));
        const [r1, r2] = await Promise.all([p1, p2]);
        expect(r1).toEqual({ notes: [{ id: "n1", text: "Hello" }] });
        expect(r2).toEqual(r1);
        expect(r1).not.toBe(r2);
        r1.notes[0].text = "mutated";
        expect(r2.notes[0].text).toBe("Hello");
        expect(sessionLoaderStats().inflight).toBe(0);

        // Next read after settlement sends a fresh request (nothing cached after delivery).
        const p3 = loadSessionNotes(scope, { sessionId: S1 });
        expect(fetchMock).toHaveBeenCalledTimes(2);
        pending[1].resolve(json({ notes: [] }));
        await p3;
    });

    it("separates reads by generation, userId, and every scoping argument", async () => {
        const pNotesSession = loadSessionNotes({ generation: 1, userId: "a" }, { sessionId: S1 });
        const pNotesGen2 = loadSessionNotes({ generation: 2, userId: "a" }, { sessionId: S1 });
        const pNotesUserB = loadSessionNotes({ generation: 1, userId: "b" }, { sessionId: S1 });
        const pNotesTeam1 = loadSessionNotes({ generation: 1, userId: "a" }, { teamId: T1, season: "fall", year: 2026 });
        const pNotesTeam2 = loadSessionNotes({ generation: 1, userId: "a" }, { teamId: T1, season: "winter", year: 2026 });
        const pReports = loadSessionReports({ generation: 1, userId: "a" }, { sessionId: S1 });
        const pAssignAll = loadRequestAssignments({ generation: 1, userId: "a" });
        const pAssignFiltered = loadRequestAssignments({ generation: 1, userId: "a" }, { term: "Fall 2026" });
        const pEdits1 = loadRosterEdits({ generation: 1, userId: "a" }, S1);
        const pEdits2 = loadRosterEdits({ generation: 1, userId: "a" }, S2);
        const pTotals1 = loadReportCardTotals({ generation: 1, userId: "a" }, T1, "Fall 2026");
        const pTotals2 = loadReportCardTotals({ generation: 1, userId: "a" }, T1, "Winter 2026");

        expect(fetchMock).toHaveBeenCalledTimes(12);
        for (let i = 0; i < 12; i++) pending[i].resolve(json({}));
        await Promise.all([
            pNotesSession, pNotesGen2, pNotesUserB, pNotesTeam1, pNotesTeam2,
            pReports, pAssignAll, pAssignFiltered, pEdits1, pEdits2, pTotals1, pTotals2,
        ]);
    });

    it("identity sweep drops late answers and errors with SupersededReadError", async () => {
        const scope = { generation: 1, userId: "a" };
        const p1 = loadSessionReports(scope, { sessionId: S1 });
        const p2 = loadRequestAssignments(scope);
        const p3 = loadReportCardTotals(scope, T1, "Fall 2026");
        expect(sessionLoaderStats().inflight).toBe(3);

        clearSessionLoader();
        expect(sessionLoaderStats().inflight).toBe(0);

        pending[0].resolve(json({ reports: [{ id: "stale" }] }));
        pending[1].reject(new Error("Sensitive outage text"));
        pending[2].resolve(json({ totals: [{ instructor: "Stale", number_of_report_cards: 1 }] }));

        const [e1, e2, e3] = await Promise.all([
            p1.catch((e) => e),
            p2.catch((e) => e),
            p3.catch((e) => e),
        ]);
        expect(isSupersededRead(e1)).toBe(true);
        expect(isSupersededRead(e2)).toBe(true);
        expect(isSupersededRead(e3)).toBe(true);
        expect((e2 as Error).message).toBe("superseded");
    });

    it("write-epoch invalidation prevents post-write reads from joining pre-write in-flight reads", async () => {
        const scope = { generation: 1, userId: "a" };
        const beforeNotes = notesEpoch();
        const p1 = loadSessionNotes(scope, { sessionId: S1 });
        invalidateNotes();
        expect(notesEpoch()).toBe(beforeNotes + 1);
        const p2 = loadSessionNotes(scope, { sessionId: S1 });
        expect(fetchMock).toHaveBeenCalledTimes(2);
        pending[0].resolve(json({ notes: [{ id: "old" }] }));
        pending[1].resolve(json({ notes: [{ id: "new" }] }));
        expect(await p1).toEqual({ notes: [{ id: "old" }] });
        expect(await p2).toEqual({ notes: [{ id: "new" }] });

        // Each resource epoch is independent.
        const rBefore = reportsEpoch();
        const aBefore = assignmentsEpoch();
        const eBefore = rosterEditsEpoch();
        const tBefore = totalsEpoch();
        invalidateReports();
        invalidateAssignments();
        invalidateRosterEdits();
        invalidateTotals();
        expect(reportsEpoch()).toBe(rBefore + 1);
        expect(assignmentsEpoch()).toBe(aBefore + 1);
        expect(rosterEditsEpoch()).toBe(eBefore + 1);
        expect(totalsEpoch()).toBe(tBefore + 1);
    });

    it("withRosterEditsLoaderScope routes applySavedLevelEditsToStoredRoster readers through loadRosterEdits", async () => {
        const scope = { generation: 2, userId: "a" };
        const out = await withRosterEditsLoaderScope(scope, () => {
            const p = loadRosterEdits(scope, S1);
            pending[0].resolve(json({ rosterEdits: [], studentEdits: [] }));
            return p;
        });
        expect(out).toEqual({ rosterEdits: [], studentEdits: [] });
        expect(calls[0].url).toBe(`/api/roster-edits?sessionId=${S1}`);
        expect(getActiveRosterEditsReader()).toBeNull();
    });

    it("overlapping withActiveRosterEditsReader calls settling out of order leave getActiveRosterEditsReader() as null", async () => {
        const gate1 = new Promise<void>((resolve) => setTimeout(resolve, 15));
        const gate2 = new Promise<void>((resolve) => setTimeout(resolve, 2));
        const reader1 = vi.fn(async () => ({ rosterEdits: [{ code: "1001", level: "Splash 5" }], studentEdits: [] }));
        const reader2 = vi.fn(async () => ({ rosterEdits: [{ code: "2002", level: "Splash 6" }], studentEdits: [] }));

        const p1 = withActiveRosterEditsReader(reader1, async () => {
            const captured = getActiveRosterEditsReader()!;
            await gate1;
            return captured(S1);
        });
        expect(getActiveRosterEditsReader()).toBeNull();

        const p2 = withActiveRosterEditsReader(reader2, async () => {
            const captured = getActiveRosterEditsReader()!;
            await gate2;
            return captured(S2);
        });
        expect(getActiveRosterEditsReader()).toBeNull();

        const [r2, r1] = await Promise.all([p2, p1]);
        expect(r2.rosterEdits[0].code).toBe("2002");
        expect(r1.rosterEdits[0].code).toBe("1001");
        expect(getActiveRosterEditsReader()).toBeNull();
    });
});

describe("Resource 4 write requests and write notifications", () => {
    const settleImmediate = () => {
        fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
            calls.push({ url, init });
            return json({ note: {}, report: {}, assignment: {}, status: "synced" });
        });
    };

    it.each([
        ["createSessionNote", () => createSessionNote({ session_id: S1, note_type: "general", text: "Hi" }), "/api/session-notes", "POST", { session_id: S1, note_type: "general", text: "Hi" }, "notes"],
        ["updateSessionNote", () => updateSessionNote("n1", { done: true }), "/api/session-notes/n1", "PATCH", { done: true }, "notes"],
        ["deleteSessionNote", () => deleteSessionNote("n1"), "/api/session-notes/n1", "DELETE", undefined, "notes"],
        ["createSessionReport", () => createSessionReport({ session_id: S1, title: "T", report_data: {} }), "/api/session-reports", "POST", { session_id: S1, title: "T", report_data: {} }, "reports"],
        ["updateSessionReport", () => updateSessionReport("r1", { title: "T", report_data: {} }), "/api/session-reports/r1", "PATCH", { title: "T", report_data: {} }, "reports"],
        ["deleteSessionReport", () => deleteSessionReport("r1"), "/api/session-reports/r1", "DELETE", undefined, "reports"],
        ["createRequestAssignment", () => requestAssignmentsApi.create({ program_id: "swim", centre_id: "pool", event_id: "1", term: "Fall 2026", instructor_label: "Coach" }), "/api/request-assignments", "POST", { program_id: "swim", centre_id: "pool", event_id: "1", term: "Fall 2026", instructor_label: "Coach" }, "assignments"],
        ["updateRequestAssignment", () => requestAssignmentsApi.update("a1", { instructor_label: "Coach B" }), "/api/request-assignments/a1", "PATCH", { instructor_label: "Coach B" }, "assignments"],
        ["deleteRequestAssignment", () => requestAssignmentsApi.remove("a1"), "/api/request-assignments/a1", "DELETE", undefined, "assignments"],
        ["upsertRosterLevelEdit", () => upsertRosterLevelEdit({ session_id: S1, code: "1001", level: "Splash 5" }), "/api/roster-edits/level", "POST", { session_id: S1, code: "1001", level: "Splash 5" }, "roster-edits"],
        ["upsertRosterStudentLevelEdit", () => upsertRosterStudentLevelEdit({ session_id: S1, code: "1001", student_name_hash: "h", level: "Splash 5" }), "/api/roster-edits/student", "POST", { session_id: S1, code: "1001", student_name_hash: "h", level: "Splash 5" }, "roster-edits"],
        ["deleteRosterStudentLevelEdit", () => deleteRosterStudentLevelEdit(S1, "1001", "h"), `/api/roster-edits/student?sessionId=${S1}&code=1001&studentNameHash=h`, "DELETE", undefined, "roster-edits"],
        ["setRosterClassLevel", () => setRosterClassLevel({ session_id: S1, code: "1001", level: "Splash 5" }), "/api/roster-edits/class", "POST", { session_id: S1, code: "1001", level: "Splash 5" }, "roster-edits"],
        ["syncReportCards", () => syncReportCards({ day: "Th", students: [], sessionLabel: "Fall 2026", teamId: T1 }), "/api/report-cards/sync", "POST", { day: "Th", students: [], sessionLabel: "Fall 2026", teamId: T1 }, "totals"],
    ])("%s preserves exact request init and notifies once on success", async (_name, call, url, method, body, kind) => {
        settleImmediate();
        await call();
        expect(calls).toHaveLength(1);
        expect(calls[0].url).toBe(url);
        expect(calls[0].init).toEqual({
            credentials: "include",
            headers: JSON_HEADERS,
            method,
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        expect(writeKinds).toEqual([kind]);
    });

    it("failed writes notify nobody and preserve server error text; blocked_unassigned sync notifies nobody", async () => {
        fetchMock.mockImplementationOnce(async () => new Response("Denied\ndetails", { status: 403 }));
        await expect(createSessionNote({ session_id: S1, note_type: "general", text: "X" })).rejects.toThrow("Denied\ndetails");
        expect(writeKinds).toEqual([]);

        fetchMock.mockImplementationOnce(async () => json({ status: "blocked_unassigned" }));
        await expect(syncReportCards({ day: "Th", students: [], sessionLabel: "Fall 2026", teamId: T1 })).resolves.toEqual({ status: "blocked_unassigned" });
        expect(writeKinds).toEqual([]);
    });
});
