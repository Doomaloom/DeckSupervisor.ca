import { onStorageScopeChanged, setStorageScope } from "../../../lib/storage/storageScope";
// F5 resource 4, flow & privacy tests: real StoreProvider, AuthProvider, DayProvider, store bridge, and
// synthetic backend with UUID ids. Covers guest -> A -> B -> A with delayed answers, same-user token refresh,
// provider outage with markers, unmount during pending read, no stuck loading flags, zero storage writes from
// the store side, and zero private markers (free text, instructor/student names, hashes, emails) in Redux.
import React from "react";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { AuthProvider, useAuth } from "../../providers/AuthContext";
import { DayProvider, useDay } from "../../providers/DayContext";
import { StoreProvider } from "../../providers/StoreProvider";
import { createAppStore } from "../../store";
import ReportCardsPage from "../../../features/decksupervisor/ReportCards/ReportCards.component";
import { useRequestsLogic } from "../../../features/decksupervisor/Requests/Requests.logic";
import { useRosterData } from "../../../features/decksupervisor/Rosters/hooks/useRosterData";
import { useRosterEdits } from "../../../features/decksupervisor/Rosters/hooks/useRosterEdits";
import StaffNotesPage from "../../../features/decksupervisor/StaffNotes/StaffNotes.component";
import { refreshSession, signOut as clientSignOut } from "../../../lib/auth/authClient";
import { getStudentsForDay, setStudentsForDay } from "../../../lib/storage/storage";
import { clearSessionLoader, sessionLoaderStats } from "../../../state/api/sessions/sessionsLoader";
import { type Account, createAccountBackend, PASSWORD } from "../../../test/accountHarness";
import { gate, jsonResponse, textResponse } from "../../../test/fakeBackend";
import { createStoreRecorder, findMarkers, MARKERS } from "../../../test/storeRecorder";
import { installLocalStorage } from "../../../test/storage";
import type { Student } from "../../../types/app";

const A: Account = {
    id: "user-a",
    email: "alice.a@example.invalid",
    first: "AliceA",
    last: "PrivateA",
    sessionId: "00000000-0000-4000-8000-0000000000b1",
    location: "POOL-A-PRIVATE",
    teamId: "00000000-0000-4000-8000-0000000000c1",
    teamName: "TEAM-A-PRIVATE",
};
const B: Account = {
    id: "user-b",
    email: "bob.b@example.invalid",
    first: "BobB",
    last: "PrivateB",
    sessionId: "00000000-0000-4000-8000-0000000000b2",
    location: "POOL-B-PRIVATE",
    teamId: "00000000-0000-4000-8000-0000000000c2",
    teamName: "TEAM-B-PRIVATE",
};

let backend: ReturnType<typeof createAccountBackend>;
let recorder: ReturnType<typeof createStoreRecorder>;
let store: ReturnType<typeof createAppStore>;
let auth: ReturnType<typeof useAuth> | undefined;
let accountTypeMode: "part_time" | "full_time";
let view: { unmount: () => void } | null;

function AuthHandle() {
    auth = useAuth();
    return null;
}

const settle = () => act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
});

const Wrapper = ({ children }: { children: React.ReactNode }) => (
    <StoreProvider store={store}>
        <AuthProvider>
            <DayProvider>
                <AuthHandle />
                {children}
            </DayProvider>
        </AuthProvider>
    </StoreProvider>
);

beforeEach(() => {
    vi.stubGlobal("crypto", webcrypto);
    installLocalStorage();
    clearSessionLoader();
    sessionStorage.clear();
    localStorage.clear();
    accountTypeMode = "part_time";
    backend = createAccountBackend([A, B]);
    // Override /api/account so tests can exercise both part_time and full_time accounts.
    backend.fake.route("GET /api/account", () => {
        const user = backend.serverUser();
        if (!user) return textResponse("Unauthorized", 401);
        return jsonResponse({
            profile: {
                id: user.id,
                email: user.email,
                first_name: user.first,
                last_name: user.last,
                account_type: accountTypeMode,
            },
        });
    });
    recorder = createStoreRecorder({
        markers: [
            A.id, B.id, A.email, B.email,
            "POOL-A-PRIVATE", "POOL-B-PRIVATE",
            "AliceA", "BobB",
            "SECRET-NOTE-A", "SECRET-NOTE-B",
            "COACH-A-PRIVATE", "COACH-B-PRIVATE",
            "Swimmer Private",
        ],
    });
    store = createAppStore(undefined, { extraMiddleware: [recorder.middleware] });
    recorder.attach(store);
    auth = undefined;
    view = null;
    sessionStorage.setItem("cob:user-a:currentSessionId", A.sessionId);
    sessionStorage.setItem("cob:user-b:currentSessionId", B.sessionId);
    sessionStorage.setItem("cob:user-a:currentTeamId", A.teamId);
    sessionStorage.setItem("cob:user-b:currentTeamId", B.teamId);
    sessionStorage.setItem("cob:user-a:currentTermKey", "fall-2026");
    sessionStorage.setItem("cob:user-b:currentTermKey", "fall-2026");
    sessionStorage.setItem("cob:user-a:selectedDay", "Th");
    sessionStorage.setItem("cob:user-b:selectedDay", "Th");
});

afterEach(async () => {
    view?.unmount();
    await clientSignOut().catch(() => {});
    recorder.restoreConsole();
    vi.unstubAllGlobals();
});

function assertNoPrivateDataInStore() {
    expect(recorder.scan()).toEqual({});
    expect(Object.keys(store.getState().api.queries)).toEqual([]);
    const stateJson = JSON.stringify(store.getState());
    expect(findMarkers(stateJson, [
        A.id, B.id, A.email, B.email,
        "SECRET-NOTE-A", "SECRET-NOTE-B",
        "COACH-A-PRIVATE", "COACH-B-PRIVATE",
        "Swimmer Private",
    ])).toEqual([]);
}

describe("StaffNotes guest -> A -> B -> A with delayed answers and privacy scan", () => {
    it("isolates guest local storage and accounts A/B across delayed reads, refresh, and outage", async () => {
        localStorage.setItem(
            "cob:guest:notes::guest-sess::general",
            JSON.stringify([{ id: "g1", createdAt: "2026-09-01T10:00:00Z", text: "Guest local note" }]),
        );

        const heldReportA = gate<void>();
        backend.fake.route(`GET /api/session-notes?sessionId=${A.sessionId}`, () =>
            jsonResponse({
                notes: [{
                    id: "na",
                    session_id: A.sessionId,
                    created_by: A.id,
                    created_at: "2026-09-19T12:00:00Z",
                    note_type: "general",
                    text: `SECRET-NOTE-A ${MARKERS.freeText}`,
                    done: false,
                    employee_name: `COACH-A-PRIVATE ${MARKERS.name}`,
                }],
            }));
        backend.fake.route(`GET /api/session-reports?sessionId=${A.sessionId}`, async () => {
            await heldReportA.promise;
            return jsonResponse({
                reports: [{
                    id: "ra",
                    session_id: A.sessionId,
                    created_by: A.id,
                    created_at: "2026-09-19T12:00:00Z",
                    updated_at: "2026-09-19T12:00:00Z",
                    title: "SECRET-REPORT-A",
                    report_data: {},
                    author: { first_name: "AliceA", last_name: "PrivateA", email: A.email },
                }],
            });
        });
        backend.fake.route(`GET /api/session-notes?sessionId=${B.sessionId}`, () =>
            jsonResponse({
                notes: [{
                    id: "nb",
                    session_id: B.sessionId,
                    created_by: B.id,
                    created_at: "2026-09-19T12:00:00Z",
                    note_type: "general",
                    text: "SECRET-NOTE-B",
                    done: false,
                    employee_name: "COACH-B-PRIVATE",
                }],
            }));
        backend.fake.route(`GET /api/session-reports?sessionId=${B.sessionId}`, () =>
            jsonResponse({
                reports: [{
                    id: "rb",
                    session_id: B.sessionId,
                    created_by: B.id,
                    created_at: "2026-09-19T12:00:00Z",
                    updated_at: "2026-09-19T12:00:00Z",
                    title: "Report B",
                    report_data: {},
                    author: { first_name: "BobB", last_name: "PrivateB", email: B.email },
                }],
            }));
        backend.fake.route(`GET /api/sessions/${A.sessionId}/instructors`, () => jsonResponse({ instructors: [] }));
        backend.fake.route(`GET /api/sessions/${B.sessionId}/instructors`, () => jsonResponse({ instructors: [] }));

        view = render(<StaffNotesPage />, { wrapper: Wrapper });
        await waitFor(() => expect(auth?.loading).toBe(false));
        expect(backend.fake.callsTo(`GET /api/session-notes?sessionId=${A.sessionId}`)).toHaveLength(0);

        // Sign in A
        await act(async () => { await auth!.signIn(A.email, PASSWORD); });
        await screen.findByText(/SECRET-NOTE-A/);
        expect(localStorage.getItem(`cob:${A.id}:notes::${A.sessionId}::general`)).toBeNull();

        // Open Report tab for A (held in flight), then switch A -> B before A settles
        fireEvent.click(screen.getByRole("button", { name: "Report" }));
        await waitFor(() => expect(backend.fake.callsTo(`GET /api/session-reports?sessionId=${A.sessionId}`)).toHaveLength(1));

        await act(async () => { await auth!.signIn(B.email, PASSWORD); });
        await waitFor(() => expect(screen.getByRole("textbox", { name: "Report Title" })).toHaveValue("Report B"));

        // Release A's late report answer: must NOT overwrite B's report
        await act(async () => { heldReportA.release(); await new Promise((r) => setTimeout(r, 20)); });
        expect(screen.getByRole("textbox", { name: "Report Title" })).toHaveValue("Report B");
        expect(screen.queryByDisplayValue("SECRET-REPORT-A")).toBeNull();

        // Same-user token refresh for B does not reset generation or wipe B's report
        const genBefore = store.getState().auth.generation;
        await act(async () => { await refreshSession(); });
        await settle();
        expect(store.getState().auth.generation).toBe(genBefore);
        expect(screen.getByRole("textbox", { name: "Report Title" })).toHaveValue("Report B");

        // Switch B -> A with a 503 outage containing markers: nothing enters Redux or console
        backend.fake.route(`GET /api/session-reports?sessionId=${A.sessionId}`, () =>
            textResponse(`Outage ${MARKERS.name} ${MARKERS.token}`, 503));
        await act(async () => { await auth!.signIn(A.email, PASSWORD); });
        await settle();
        expect(screen.queryByDisplayValue("Report B")).toBeNull();

        // Sign out back to guest: A's state cleared, guest note untouched
        await act(async () => { await auth!.signOut(); });
        await settle();
        expect(localStorage.getItem("cob:guest:notes::guest-sess::general")).toContain("Guest local note");
        expect(sessionLoaderStats().inflight).toBe(0);
        assertNoPrivateDataInStore();
    });
});

describe("Requests flow: A -> B isolation, no stuck loading flag, refresh, unmount", () => {
    it("drops superseded reads without leaving assignmentsLoading stuck and does not refetch on same-user refresh", async () => {
        const heldA = gate<void>();
        backend.fake.route("GET /api/request-assignments", async () => {
            const user = backend.serverUser();
            if (user?.id === A.id) {
                await heldA.promise;
                return jsonResponse({
                    assignments: [{ id: "a1", eventId: "1001", term: "Fall 2026", location: "Pool", instructor: `COACH-A-PRIVATE ${MARKERS.name}` }],
                });
            }
            return jsonResponse({
                assignments: [{ id: "b1", eventId: "2002", term: "Fall 2026", location: "Pool", instructor: "COACH-B-PRIVATE" }],
            });
        });

        backend.setServerUser(A);
        const { result, unmount } = renderHook(() => useRequestsLogic(), { wrapper: Wrapper });
        await waitFor(() => expect(auth?.loading).toBe(false));
        expect(result.current.assignmentsLoading).toBe(true);

        // Switch A -> B while A's read is pending
        await act(async () => { await auth!.signIn(B.email, PASSWORD); });
        await waitFor(() => expect(result.current.assignmentsLoading).toBe(false));
        expect(result.current.assignments.map((a) => a.instructor)).toEqual(["COACH-B-PRIVATE"]);

        // Release A's late response: B's list is untouched
        await act(async () => { heldA.release(); await new Promise((r) => setTimeout(r, 20)); });
        expect(result.current.assignments.map((a) => a.instructor)).toEqual(["COACH-B-PRIVATE"]);

        // Same-user token refresh: no extra request
        const readsBefore = backend.fake.callsTo("GET /api/request-assignments").length;
        await act(async () => { await refreshSession(); });
        await settle();
        expect(backend.fake.callsTo("GET /api/request-assignments")).toHaveLength(readsBefore);
        assertNoPrivateDataInStore();

        unmount();
    });

    it("clears assignmentsLoading when superseded directly by clearSessionLoader and handles unmount while pending", async () => {
        const held = gate<void>();
        backend.fake.route("GET /api/request-assignments", async () => {
            await held.promise;
            return jsonResponse({ assignments: [] });
        });
        backend.setServerUser(A);
        const { result, unmount } = renderHook(() => useRequestsLogic(), { wrapper: Wrapper });
        await waitFor(() => expect(result.current.assignmentsLoading).toBe(true));

        await act(async () => {
            clearSessionLoader();
            held.release();
            await new Promise((r) => setTimeout(r, 20));
        });
        expect(result.current.assignmentsLoading).toBe(false);
        expect(result.current.error).toBe("");

        // Remount pending and unmount before settlement
        const held2 = gate<void>();
        backend.fake.route("GET /api/request-assignments", async () => {
            await held2.promise;
            return jsonResponse({ assignments: [] });
        });
        const second = renderHook(() => useRequestsLogic(), { wrapper: Wrapper });
        await waitFor(() => expect(second.result.current.assignmentsLoading).toBe(true));
        second.unmount();
        await act(async () => { held2.release(); await new Promise((r) => setTimeout(r, 20)); });
        unmount();
    });
});

describe("ReportCards flow: full-time loading/isolation and part-time UUID store path", () => {
    it("full-time A -> B clears employeeTotalsLoading, drops stale totals, and keeps instructor names out of Redux", async () => {
        accountTypeMode = "full_time";
        const heldA = gate<void>();
        backend.fake.route(`GET /api/report-cards/totals?session=Fall+2026&teamId=${A.teamId}`, async () => {
            await heldA.promise;
            return jsonResponse({ totals: [{ instructor: `COACH-A-PRIVATE ${MARKERS.name}`, number_of_report_cards: 5 }] });
        });
        backend.fake.route(`GET /api/report-cards/totals?session=Fall+2026&teamId=${B.teamId}`, () =>
            jsonResponse({ totals: [{ instructor: "COACH-B-PRIVATE", number_of_report_cards: 2 }] }));

        backend.setServerUser(A);
        view = render(<ReportCardsPage />, { wrapper: Wrapper });
        await waitFor(() => expect(auth?.loading).toBe(false));
        await waitFor(() => expect(backend.fake.callsTo(`GET /api/report-cards/totals?session=Fall+2026&teamId=${A.teamId}`)).toHaveLength(1));

        await act(async () => { await auth!.signIn(B.email, PASSWORD); });
        await screen.findByText("COACH-B-PRIVATE");

        await act(async () => { heldA.release(); await new Promise((r) => setTimeout(r, 20)); });
        expect(screen.queryByText(/COACH-A-PRIVATE/)).toBeNull();
        expect(screen.getByText("COACH-B-PRIVATE")).toBeVisible();
        assertNoPrivateDataInStore();
    });

    it("part-time UUID sessionId reads roster-edits once and syncs report cards through the store", async () => {
        const student: Student = {
            id: "s1", service_name: "Splash 4", code: "1001", day: "Th", time: "09:00-09:30", location: "Pool A",
            schedule: "Morning", name: "Swimmer Private", phone: "", instructor: "", level: "Splash 4",
            registered_level: "Splash 4", waitlist: false,
        };
        const stop = onStorageScopeChanged(scope => {
            if (scope === A.id) {
                stop();
                setStudentsForDay("Th", [student], A.sessionId);
            }
        });
        backend.fake.route(`GET /api/roster-edits?sessionId=${A.sessionId}`, () =>
            jsonResponse({ rosterEdits: [], studentEdits: [] }));
        backend.fake.route(`GET /api/schematics/${A.sessionId}`, () =>
            jsonResponse({ schematic: { data: { codes: ["1001"], instructors: ["COACH-A-PRIVATE"] } } }));
        backend.fake.route("POST /api/report-cards/sync", () => jsonResponse({ status: "synced" }));

        backend.setServerUser(A);
        view = render(<ReportCardsPage />, { wrapper: Wrapper });
        await waitFor(() => expect(backend.fake.callsTo("POST /api/report-cards/sync").length).toBeGreaterThanOrEqual(1));
        expect(backend.fake.callsTo(`GET /api/roster-edits?sessionId=${A.sessionId}`)).toHaveLength(1);
        expect(screen.getByText("COACH-A-PRIVATE")).toBeVisible();
        assertNoPrivateDataInStore();
    });
});

describe("Rosters flow: UUID store path, A -> B isolation, and late save guard", () => {
    it("drops late roster-edit reads and late save confirmations after an identity change", async () => {
        const student: Student = {
            id: "s1", service_name: "Splash 4", code: "1001", day: "Th", time: "09:00-09:30", location: "Pool A",
            schedule: "Morning", name: "Swimmer Private", phone: "", instructor: "Coach Amy", level: "Splash 4",
            registered_level: "Splash 4", waitlist: false,
        };
        setStorageScope(A.id);
        setStudentsForDay("Th", [student], A.sessionId);
        const heldSaveA = gate<void>();
        backend.fake.route(`GET /api/schematics/${A.sessionId}`, () => jsonResponse({ schematic: null }));
        backend.fake.route(`GET /api/schematics/${B.sessionId}`, () => jsonResponse({ schematic: null }));
        backend.fake.route(`GET /api/roster-edits?sessionId=${A.sessionId}`, () =>
            jsonResponse({ rosterEdits: [], studentEdits: [] }));
        backend.fake.route(`GET /api/roster-edits?sessionId=${B.sessionId}`, () =>
            jsonResponse({ rosterEdits: [], studentEdits: [] }));
        backend.fake.route("POST /api/roster-edits/class", async () => {
            await heldSaveA.promise;
            return new Response(null, { status: 204 });
        });

        backend.setServerUser(A);
        const { result, unmount } = renderHook(
            () => {
                const { selectedDay } = useDay();
                const currentAuth = useAuth();
                const data = useRosterData(selectedDay, currentAuth.user?.id === A.id ? A.sessionId : B.sessionId, currentAuth.isGuest);
                const edits = useRosterEdits({
                    selectedDay,
                    students: data.students,
                    setStudents: data.setStudents,
                    sessionId: currentAuth.user?.id === A.id ? A.sessionId : B.sessionId,
                    currentUserId: currentAuth.user?.id,
                    canEdit: true,
                });
                return { data, edits };
            },
            { wrapper: Wrapper },
        );
        await waitFor(() => expect(result.current.data.students).toHaveLength(1));

        // Start a save for A, then switch A -> B before the server responds
        act(() => result.current.edits.handleClassLevelChange("1001", "Splash 6"));
        await waitFor(() => expect(backend.fake.callsTo("POST /api/roster-edits/class")).toHaveLength(1));
        expect(result.current.edits.saveStates["1001"]?.status).toBe("saving");

        await act(async () => { await auth!.signIn(B.email, PASSWORD); });
        await waitFor(() => expect(auth?.user?.id).toBe(B.id));
        expect(getStudentsForDay("Th", A.sessionId)).toEqual([]);
        act(() => setStudentsForDay("Th", [{ ...student, id: "sb" }], B.sessionId));
        await waitFor(() => expect(result.current.data.students[0]?.id).toBe("sb"));
        // Identity switch resets saveStates so B never sees A's stuck "saving" indicator.
        expect(result.current.edits.saveStates["1001"]).toBeUndefined();

        // Release A's late save confirmation: B's storage must stay Splash 4, receive no entry for A.sessionId, and never flip saveStates to "saved"
        await act(async () => { heldSaveA.release(); await new Promise((r) => setTimeout(r, 20)); });
        expect(getStudentsForDay("Th", B.sessionId)[0].level).toBe("Splash 4");
        expect(sessionStorage.getItem("cob:user-b:studentsBySession") ?? "").not.toContain("Splash 6");
        expect((JSON.parse(sessionStorage.getItem("cob:user-b:studentsBySession") ?? "{}") as Record<string, unknown>)[A.sessionId]).toBeUndefined();
        expect(result.current.edits.saveStates["1001"]).toBeUndefined();

        // Subsequent save in B works cleanly and transitions to "saved" (inFlight and queues were reset on generation change).
        backend.fake.route("POST /api/roster-edits/class", () => new Response(null, { status: 204 }));
        act(() => result.current.edits.handleClassLevelChange("1001", "Splash 7"));
        await waitFor(() => expect(result.current.edits.saveStates["1001"]).toEqual({ status: "saved", failures: [] }));
        expect(getStudentsForDay("Th", B.sessionId)[0].level).toBe("Splash 7");
        assertNoPrivateDataInStore();
        unmount();
    });
});
