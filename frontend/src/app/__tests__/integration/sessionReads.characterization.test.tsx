// F5 resource 2, characterization of the session READ paths other than the detail loader (taken before
// the shared loader): the lists (`mine`, shared today), the manage form's reads, the schematic read of the
// Schematic hook, and what each makes on mount, on a scope event and after a save. Network level, real
// AuthProvider, facades, auth client, bridge.
import React from "react";
import { act, render, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useManageSessionsLogic } from "../../../features/decksupervisor/ManageSessions/ManageSessions.logic";
import { useSessionSelectionData } from "../../../features/decksupervisor/session-management/hooks/useSessionSelectionData";
import { useSchematicSchedule } from "../../../features/decksupervisor/Schematic/hooks/useSchematicSchedule";
import { signOut as clientSignOut } from "../../../lib/auth/authClient";
import { setCurrentSessionId } from "../../../lib/storage/sessionStorage";
import { setStorageScope } from "../../../lib/storage/storageScope";
import { getTorontoDate } from "../../../lib/torontoDate";
import { type Account, createAccountBackend } from "../../../test/accountHarness";
import { jsonResponse } from "../../../test/fakeBackend";
import { AuthProvider, useAuth } from "../../providers/AuthContext";
import { DayProvider } from "../../providers/DayContext";
import { StoreProvider } from "../../providers/StoreProvider";
import { createAppStore } from "../../store";
import { useCurrentSession } from "../../hooks/useCurrentSession";

vi.mock("../../../workflows/swimming/print/attendance/openAttendancePrintWindow", () => ({ openAttendancePrintWindow: vi.fn() }));
vi.mock("../../../workflows/swimming/print/attendance/printAttendanceHtml", () => ({ printAttendanceHtml: vi.fn() }));

const A: Account = {
    id: "user-a", email: "alice.a@example.invalid", first: "AliceA", last: "PrivateA",
    sessionId: "00000000-0000-4000-8000-0000000000b1", location: "POOL-A", teamId: "00000000-0000-4000-8000-0000000000c1", teamName: "TEAM-A",
};
let backend: ReturnType<typeof createAccountBackend>;
let auth: ReturnType<typeof useAuth> | undefined;
let handles: { bump?: () => void; selection?: ReturnType<typeof useSessionSelectionData>; manage?: ReturnType<typeof useManageSessionsLogic>; schedule?: ReturnType<typeof useSchematicSchedule> };
let view: ReturnType<typeof render> | null;

const sessionRow = (location: string) => ({ id: A.sessionId, team_id: null, created_by: A.id, session_day: "Monday", session_season: "Fall", session_year: 2026, start_date: "2026-09-07", end_date: "2026-10-26", location, source_locations: [], session_start_time24: "09:00", session_end_time24: "10:00", instructors: [] });
const count = (needle: string, method = "GET") => backend.fake.calls.filter((c) => c.method === method && c.path.includes(needle)).length;
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });

function Selection() {
    const a = useAuth();
    const [version, setVersion] = React.useState(0);
    handles.bump = () => setVersion((value) => value + 1);
    handles.selection = useSessionSelectionData({ isGuest: a.isGuest, user: a.user, scopeVersion: version, activePanel: "select-session" });
    return null;
}
function Manage() {
    handles.manage = useManageSessionsLogic();
    return null;
}
function Layoutish() {
    useCurrentSession();
    return null;
}
function Schedule() {
    handles.schedule = useSchematicSchedule("Monday");
    return null;
}
function Auth() {
    auth = useAuth();
    return null;
}

async function mount(children: React.ReactNode) {
    view = render(
        <MemoryRouter>
            <StoreProvider store={createAppStore()}>
                <AuthProvider><DayProvider><Auth />{children}</DayProvider></AuthProvider>
            </StoreProvider>
        </MemoryRouter>,
    );
    await waitFor(() => expect(auth?.loading).toBe(false));
    await settle();
}

beforeEach(() => {
    sessionStorage.clear();
    backend = createAccountBackend([A]);
    backend.setServerUser(A);
    auth = undefined;
    handles = {};
    view = null;
    sessionStorage.setItem("cob:user-a:currentSessionId", A.sessionId);
    backend.fake.route("GET /api/sessions/mine", () => jsonResponse({ sessions: [sessionRow("POOL-A")] }));
    backend.fake.route("GET /api/session-shares/today", () => jsonResponse({ sharedSessions: [{ id: "s1", share_date: getTorontoDate(), allow_roster_edits: false, sessions: sessionRow("SHARED") }] }));
    backend.fake.route(`GET /api/sessions/${A.sessionId}/instructors`, () => jsonResponse({ instructors: [] }));
    backend.fake.route(`GET /api/schematics/${A.sessionId}`, () => jsonResponse({ schematic: { session_id: A.sessionId, data: { codes: [], instructors: [] } } }));
    backend.fake.route(`PATCH /api/sessions/${A.sessionId}`, () => jsonResponse({ session: sessionRow("POOL-A") }));
    backend.fake.route(`DELETE /api/sessions/${A.sessionId}`, () => new Response(null, { status: 204 }));
});
afterEach(async () => {
    view?.unmount();
    await clientSignOut().catch(() => {});
});

describe("lists", () => {
    it("the selection lists read mine once and shared-today once on mount; a scope version change reads mine again, never shared", async () => {
        await mount(<Selection />);
        expect(count("/api/sessions/mine")).toBe(1);
        expect(count("/api/session-shares/today")).toBe(1);
        expect(handles.selection!.sessions.map((s) => s.id)).toEqual([A.sessionId]);
        expect(handles.selection!.sharedSessions).toHaveLength(1);
        await act(async () => { handles.bump!(); });
        await settle();
        expect(count("/api/sessions/mine")).toBe(2);
        expect(count("/api/session-shares/today")).toBe(1);
    });
});

describe("manage page (layout consumer plus the manage form)", () => {
    it("cold load: detail reads, owned list, instructors", async () => {
        await mount(<><Layoutish /><Manage /></>);
        await waitFor(() => expect(handles.manage!.form.currentSession?.id).toBe(A.sessionId));
        await settle();
        const table = {
            detail: count("/api/sessions/current/"),
            mine: count("/api/sessions/mine"),
            instructors: count("/instructors"),
        };
        expect({ detail: table.detail, mine: table.mine, instructors: table.instructors }).toEqual({ detail: 1, mine: 1, instructors: 1 }) // F5: detail was 2;
    });

    it("after a same-id reselection (what a save does) the detail is read once for all consumers, the lists are not read", async () => {
        await mount(<><Layoutish /><Manage /></>);
        await waitFor(() => expect(handles.manage!.form.currentSession?.id).toBe(A.sessionId));
        await settle();
        const before = { detail: count("/api/sessions/current/"), mine: count("/api/sessions/mine"), instructors: count("/instructors") };
        await act(async () => { setCurrentSessionId(A.sessionId); });
        await settle();
        expect({ detail: count("/api/sessions/current/") - before.detail, mine: count("/api/sessions/mine") - before.mine, instructors: count("/instructors") - before.instructors }).toEqual({ detail: 1, mine: 0, instructors: 0 }) // F5: detail was 2;
    });

    it("a storage scope event (the Dashboard/Manage refresh) rereads the detail once and the owned list once", async () => {
        await mount(<><Layoutish /><Manage /></>);
        await waitFor(() => expect(handles.manage!.form.currentSession?.id).toBe(A.sessionId));
        await settle();
        const before = { detail: count("/api/sessions/current/"), mine: count("/api/sessions/mine"), instructors: count("/instructors") };
        await act(async () => { setStorageScope("user-a"); });
        await settle();
        expect({ detail: count("/api/sessions/current/") - before.detail, mine: count("/api/sessions/mine") - before.mine, instructors: count("/instructors") - before.instructors }).toEqual({ detail: 1, mine: 1, instructors: 0 }) // F5: detail was 2;
    });
});

describe("schematic read of the Schematic hook", () => {
    it("cold load: the hook's own detail read and its schematic read", async () => {
        await mount(<><Layoutish /><Schedule /></>);
        await waitFor(() => expect(count(`/api/schematics/${A.sessionId}`)).toBeGreaterThan(0));
        await settle();
        expect({ detail: count("/api/sessions/current/"), schematic: count("/api/schematics/") }).toEqual({ detail: 1, schematic: 1 }) // F5: detail was 2;
    });
});
