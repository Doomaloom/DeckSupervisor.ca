// F5 resource 2: every awaiting call site of the shared loader, MOUNTED across an identity change (account A to B with
// the same team and session id, so nothing else makes the effect re-run). The read of A is in flight when B signs in.
// Expected: the superseded read is ignored (no log, no error text), the loading flag clears, nothing of A is shown, and
// the site reads again for B. Real providers, auth client and bridge against a synthetic backend; UUID ids.
import { act, render, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useFullTimerToolsLogic } from "../../../features/decksupervisor/FullTimerTools/FullTimerTools.logic";
import { useManageSessionsLogic } from "../../../features/decksupervisor/ManageSessions/ManageSessions.logic";
import { useFullTimeSchematicView } from "../../../features/decksupervisor/Schematic/hooks/useFullTimeSchematicView";
import { useDashboardScope } from "../../../features/decksupervisor/session-management/hooks/useDashboardScope";
import { useSessionSelectionData } from "../../../features/decksupervisor/session-management/hooks/useSessionSelectionData";
import { signOut as clientSignOut } from "../../../lib/auth/authClient";
import { type Account, createAccountBackend, PASSWORD } from "../../../test/accountHarness";
import { gate, jsonResponse } from "../../../test/fakeBackend";
import { AuthProvider, useAuth } from "../../providers/AuthContext";
import { DayProvider } from "../../providers/DayContext";
import { StoreProvider } from "../../providers/StoreProvider";
import { createAppStore } from "../../store";

vi.mock("../../../workflows/swimming/print/attendance/openAttendancePrintWindow", () => ({ openAttendancePrintWindow: vi.fn() }));
vi.mock("../../../workflows/swimming/print/attendance/printAttendanceHtml", () => ({ printAttendanceHtml: vi.fn() }));

const TEAM = "00000000-0000-4000-8000-0000000000c1";
const SESSION = "00000000-0000-4000-8000-0000000000b1";
const A: Account = { id: "user-a", email: "alice.a@example.invalid", first: "AliceA", last: "PrivateA", sessionId: SESSION, location: "POOL-A-PRIVATE", teamId: TEAM, teamName: "TEAM" };
const B: Account = { id: "user-b", email: "bob.b@example.invalid", first: "BobB", last: "PrivateB", sessionId: SESSION, location: "POOL-B-PRIVATE", teamId: TEAM, teamName: "TEAM" };
const TEAM_PATH_PREFIX = `/api/teams/${TEAM}/sessions`;

let backend: ReturnType<typeof createAccountBackend>;
let auth: ReturnType<typeof useAuth> | undefined;
let view: ReturnType<typeof render> | null;
let handles: Record<string, any>;
let errors: string[];
let held: Array<ReturnType<typeof gate<void>>>;

const who = (user: Account | null) => (user?.id === A.id ? "A" : "B");
const teamRow = (user: string) => ({ id: `${SESSION}`, session_day: "Monday", session_season: user === "A" ? "fall" : "winter", session_year: 2026, start_date: null, location: `POOL-${user}-PRIVATE`, source_locations: [], created_by: "x", updated_at: null });
const sessionRow = (user: string) => ({ id: SESSION, team_id: TEAM, created_by: user, session_day: "Monday", session_season: "Fall", session_year: 2026, start_date: null, end_date: null, location: `POOL-${user}-PRIVATE`, source_locations: [], session_start_time24: "09:00", session_end_time24: "10:00", instructors: [] });

/** The first request to `path` is answered with the data of whoever was signed in when it ARRIVED, but only once released. */
function holdFirst(matchPath: (path: string) => boolean, body: (user: string) => unknown) {
    let first = true;
    const original = backend.fake.fetchMock.getMockImplementation()!;
    backend.fake.fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        if (matchPath(path) && (init?.method ?? "GET") === "GET") {
            const user = who(backend.serverUser());
            if (first) {
                first = false;
                const g = gate<void>();
                held.push(g);
                backend.fake.calls.push({ method: "GET", path, body: undefined });
                await g.promise;
            } else {
                backend.fake.calls.push({ method: "GET", path, body: undefined });
            }
            return jsonResponse(body(first ? user : who(backend.serverUser())));
        }
        return original(input, init);
    });
}
const reads = (needle: string) => backend.fake.calls.filter((c) => c.method === "GET" && c.path.includes(needle)).length;
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });

function Auth() { auth = useAuth(); return null; }
function Probe({ name, use }: { name: string; use: () => unknown }) { handles[name] = use(); return null; }

async function mount(name: string, use: () => unknown, options: { server?: Account } = {}) {
    backend.setServerUser(options.server ?? A);
    view = render(
        <MemoryRouter><StoreProvider store={createAppStore()}><AuthProvider><DayProvider><Auth /><Probe name={name} use={use} /></DayProvider></AuthProvider></StoreProvider></MemoryRouter>,
    );
    await waitFor(() => expect(auth?.loading).toBe(false));
}
async function switchToB() {
    await act(async () => { await auth!.signIn(B.email, PASSWORD); });
    await settle();
}
const release = async () => { await act(async () => { held.forEach((g) => g.release()); await new Promise((resolve) => setTimeout(resolve, 30)); }); };

beforeEach(() => {
    sessionStorage.clear();
    backend = createAccountBackend([A, B]);
    auth = undefined;
    view = null;
    handles = {};
    held = [];
    errors = [];
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => { errors.push(args.map(String).join(" ")); });
    for (const a of [A, B]) {
        sessionStorage.setItem(`cob:${a.id}:currentSessionId`, SESSION);
        sessionStorage.setItem(`cob:${a.id}:currentTermKey`, "fall-2026");
    }
    sessionStorage.setItem("cob:user-b:currentTermKey", "winter-2026");
});
afterEach(async () => {
    view?.unmount();
    await clientSignOut().catch(() => {});
    vi.restoreAllMocks();
});

const superseded = () => errors.filter((e) => /superseded|Failed to load/i.test(e));

describe("team sessions sites", () => {
    it("FullTimerTools: sessionsLoading clears, A's terms are gone, B's read runs, nothing is logged", async () => {
        holdFirst((p) => p.startsWith(TEAM_PATH_PREFIX), (u) => ({ sessions: [teamRow(u)] }));
        await mount("t", useFullTimerToolsLogic);
        await waitFor(() => expect(reads(TEAM_PATH_PREFIX)).toBe(1));
        expect(handles.t.sessionsLoading).toBe(true);
        await switchToB();
        await release();
        await waitFor(() => expect(handles.t.sessionsLoading).toBe(false));
        expect(superseded()).toEqual([]);
        expect(reads(TEAM_PATH_PREFIX)).toBeGreaterThanOrEqual(2); // B's own read
        expect(JSON.stringify(handles.t.sessionTerms)).not.toMatch(/fall/i);
        expect(handles.t.sessionTerms.map((t: { key: string }) => t.key)).toEqual(["winter-2026"]);
    });

    it("useDashboardScope: teamTermSessionsLoading clears and B's terms replace A's", async () => {
        holdFirst((p) => p.startsWith(TEAM_PATH_PREFIX), (u) => ({ sessions: [teamRow(u)] }));
        const noop = () => {};
        await mount("d", () => useDashboardScope({ accountType: "full_time", currentTeamId: TEAM, teams: [], currentTerm: null, currentTermKey: null, setCurrentTeamId: noop, setCurrentTermKey: noop, clearCurrentTerm: noop, resetCurrentSessionScope: noop }));
        await waitFor(() => expect(reads(TEAM_PATH_PREFIX)).toBe(1));
        expect(handles.d.teamTermSessionsLoading).toBe(true);
        await switchToB();
        await release();
        await waitFor(() => expect(handles.d.teamTermSessionsLoading).toBe(false));
        expect(superseded()).toEqual([]);
        expect(JSON.stringify(handles.d.fullTimeSessionTerms)).not.toMatch(/fall/i);
        expect(handles.d.fullTimeSessionTerms.map((t: { key: string }) => t.key)).toEqual(["winter-2026"]);
    });

    it("useFullTimeSchematicView: loadingSessions clears, A's sessions are gone, B's are read", async () => {
        holdFirst((p) => p.startsWith(TEAM_PATH_PREFIX), (u) => ({ sessions: [teamRow(u)] }));
        backend.fake.route("GET /api/schematics?sessionIds=" + encodeURIComponent(SESSION), () => jsonResponse({ schematics: [] }));
        await mount("v", () => useFullTimeSchematicView(true));
        await waitFor(() => expect(reads(TEAM_PATH_PREFIX)).toBe(1));
        expect(handles.v.loadingSessions).toBe(true);
        await switchToB();
        await release();
        await waitFor(() => expect(handles.v.loadingSessions).toBe(false));
        expect(superseded()).toEqual([]);
        expect(JSON.stringify(handles.v.termSessions)).not.toContain("POOL-A-PRIVATE");
    });

    it("useFullTimeSchematicView: loadingSchematics clears when the schematics read is superseded", async () => {
        backend.fake.route(`GET ${TEAM_PATH_PREFIX}?select=${encodeURIComponent("id,created_by,session_day,session_season,session_year,start_date,location,source_locations,updated_at")}`, () => jsonResponse({ sessions: [teamRow("A")] }));
        holdFirst((p) => p.startsWith("/api/schematics?sessionIds="), (u) => ({ schematics: [{ session_id: SESSION, data: { codes: [`CODE-${u}`], instructors: [`Zelda ${u}`] } }] }));
        sessionStorage.setItem("cob:user-b:currentTermKey", "fall-2026");
        await mount("v", () => useFullTimeSchematicView(true));
        await waitFor(() => expect(reads("/api/schematics?sessionIds=")).toBe(1));
        expect(handles.v.loadingSchematics).toBe(true);
        await switchToB();
        await release();
        await waitFor(() => expect(handles.v.loadingSchematics).toBe(false));
        expect(superseded()).toEqual([]);
        expect(JSON.stringify(handles.v.instructors)).not.toContain("Zelda A");
    });
});

describe("list and instructor sites", () => {
    it("useSessionSelectionData: A's lists are dropped, B's are shown, nothing is logged and nothing rejects unhandled", async () => {
        holdFirst((p) => p === "/api/sessions/mine", (u) => ({ sessions: [sessionRow(u)] }));
        backend.fake.route("GET /api/session-shares/today", () => jsonResponse({ sharedSessions: [] }));
        const unhandled = vi.fn();
        process.on("unhandledRejection", unhandled);
        function Selection() {
            const a = useAuth();
            handles.s = useSessionSelectionData({ isGuest: a.isGuest, user: a.user, scopeVersion: 0, activePanel: "select-session" });
            return null;
        }
        await mount("x", () => null);
        view!.unmount();
        backend.setServerUser(A);
        view = render(<MemoryRouter><StoreProvider store={createAppStore()}><AuthProvider><DayProvider><Auth /><Selection /></DayProvider></AuthProvider></StoreProvider></MemoryRouter>);
        await waitFor(() => expect(reads("/api/sessions/mine")).toBe(1));
        await switchToB();
        await release();
        await settle();
        process.off("unhandledRejection", unhandled);
        expect(unhandled).not.toHaveBeenCalled();
        expect(JSON.stringify(handles.s.sessions)).not.toContain("POOL-A-PRIVATE");
        expect(superseded()).toEqual([]);
    });

    it("useManageSessionForm: the instructors read superseded by an identity change shows no error and no instructors of A", async () => {
        backend.fake.route(`GET /api/sessions/mine`, () => jsonResponse({ sessions: [] }));
        holdFirst((p) => p === `/api/sessions/${SESSION}/instructors`, (u) => ({ instructors: [{ id: `i-${u}`, name: `Zelda ${u}`, account_id: null, account: null, class_count: 0 }] }));
        backend.fake.route(`GET /api/sessions/current/${SESSION}`, () => jsonResponse({ session: sessionRow("A"), access: { mode: "owner", allowRosterEdits: true } }));
        await mount("m", useManageSessionsLogic);
        await waitFor(() => expect(reads(`/api/sessions/${SESSION}/instructors`)).toBe(1));
        await switchToB();
        await release();
        await settle();
        expect(handles.m.form.instructorLoadError ?? "").toBe("");
        expect(JSON.stringify(handles.m.form.editInstructors)).not.toContain("Zelda A");
        expect(superseded()).toEqual([]);
    });
});

describe("owned sessions of the manage form", () => {
    it("the mine read is awaited: an overlapping owned session produces the overlap warning", async () => {
        const OTHER = "00000000-0000-4000-8000-0000000000b9";
        backend.fake.route("GET /api/sessions/mine", () => jsonResponse({ sessions: [sessionRow("A"), { ...sessionRow("A"), id: OTHER }] }));
        backend.fake.route(`GET /api/sessions/current/${SESSION}`, () => jsonResponse({ session: sessionRow("A"), access: { mode: "owner", allowRosterEdits: true } }));
        backend.fake.route(`GET /api/sessions/${SESSION}/instructors`, () => jsonResponse({ instructors: [] }));
        await mount("m", useManageSessionsLogic);
        await waitFor(() => expect(handles.m.form.overlapWarning).not.toBe(""));
    });
});
