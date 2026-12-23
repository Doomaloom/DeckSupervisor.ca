import { MemoryRouter } from "react-router-dom";
import { setStoredItem } from "../../../lib/storage/browserStorage";
import { SWIMMING } from "../../../state/api/accounts/accountCapabilities";
import React from "react";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { AuthProvider, useAuth } from "../../providers/AuthContext";
import { DayProvider } from "../../providers/DayContext";
import { StoreProvider } from "../../providers/StoreProvider";
import { createAppStore } from "../../store";
import RequestsPage from "../../../features/decksupervisor/Requests/Requests.component";
import { useRequestsLogic } from "../../../features/decksupervisor/Requests/Requests.logic";
import StaffNotesPage from "../../../features/decksupervisor/StaffNotes/StaffNotes.component";
import { refreshSession, signOut as clientSignOut } from "../../../lib/auth/authClient";
import { clearSessionLoader, sessionLoaderStats } from "../../../state/api/sessions/sessionsLoader";
import { type Account, createAccountBackend, PASSWORD } from "../../../test/accountHarness";
import { gate, jsonResponse, textResponse } from "../../../test/fakeBackend";
import { createStoreRecorder, findMarkers, MARKERS } from "../../../test/storeRecorder";
import { installLocalStorage } from "../../../test/storage";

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
                <MemoryRouter>{children}</MemoryRouter>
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
    backend = createAccountBackend([A, B]);
    recorder = createStoreRecorder({
        markers: [
            A.id, B.id, A.email, B.email,
            "POOL-A-PRIVATE", "POOL-B-PRIVATE",
            "AliceA", "BobB",
            "SECRET-NOTE-A", "SECRET-NOTE-B",
            "COACH-A-PRIVATE", "COACH-B-PRIVATE",
            "SECRET-REPORT-A", "SECRET-REPORT-B", "Guest local note",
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
        "SECRET-REPORT-A", "SECRET-REPORT-B", "Guest local note",
    ])).toEqual([]);
}

function noteFor(user: Account, body: string) {
    return {
        id: "note", session_id: user.sessionId, author_account_id: user.id,
        created_at: "2026-09-19T12:00:00Z", note_type: "general", body, done: false,
        author: { first_name: user.first, last_name: user.last },
    };
}

function reportFor(user: Account, answer: string) {
    return {
        id: "report", session_id: user.sessionId, author_account_id: user.id,
        template_id: "template", version_no: 1, revision: 1, title: "Weekly",
        created_at: "2026-09-19T12:00:00Z", updated_at: "2026-09-19T12:00:00Z",
        fields: [{ id: "summary", type: "long_text", label: "Summary", required: true }],
        answers: { summary: answer },
    };
}

describe("Staff notes across guest and account changes", () => {
    it("isolates delayed reports, refreshes and failed reads from the next account and the store", async () => {
        sessionStorage.setItem("cob:guest:currentSessionId", "guest-sess");
        setStoredItem("cob:guest:notes::guest-sess::general", JSON.stringify([
            { id: "g1", createdAt: "2026-09-01T10:00:00Z", text: "Guest local note" },
        ]));
        backend.fake.route("GET /api/sessions/mine", () => {
            const user = backend.serverUser()!;
            return jsonResponse({ sessions: [{
                id: user.sessionId, program_id: SWIMMING, centre_id: "pool", centre_name: user.location,
                season: "Fall", year: 2026, weekday: 4, start_date: "2026-09-01", end_date: "2026-12-31",
                start_time: "08:00:00", end_time: "11:00:00", access: "responsible", revision: 1,
            }], centres: [] });
        });
        for (const user of [A, B]) {
            backend.fake.route(`GET /api/session-notes?sessionId=${user.sessionId}`, () =>
                jsonResponse({ notes: [noteFor(user, user === A ? `SECRET-NOTE-A ${MARKERS.freeText}` : "SECRET-NOTE-B")] }));
            backend.fake.route(`GET /api/report-templates?programId=${SWIMMING}&sessionId=${user.sessionId}`, () =>
                jsonResponse({ templates: [] }));
        }
        const heldReport = gate<void>();
        const reportRequestA = `GET /api/report-submissions?sessionId=${A.sessionId}`;
        backend.fake.route(reportRequestA, async () => {
            await heldReport.promise;
            return jsonResponse({ submissions: [reportFor(A, "SECRET-REPORT-A")] });
        }, () => textResponse(`Outage ${MARKERS.name} ${MARKERS.token}`, 503));
        backend.fake.route(`GET /api/report-submissions?sessionId=${B.sessionId}`, () =>
            jsonResponse({ submissions: [reportFor(B, "SECRET-REPORT-B")] }));

        view = render(<StaffNotesPage />, { wrapper: Wrapper });
        await screen.findByText("Guest local note");
        expect(backend.fake.callsTo("GET /api/sessions/mine")).toHaveLength(0);

        await act(async () => { await auth!.signIn(A.email, PASSWORD); });
        await screen.findByText(/SECRET-NOTE-A/);
        expect(screen.queryByText("Guest local note")).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Session Reports" }));
        await waitFor(() => expect(backend.fake.callsTo(reportRequestA)).toHaveLength(1));

        await act(async () => { await auth!.signIn(B.email, PASSWORD); });
        await screen.findByText("SECRET-NOTE-B");
        expect(screen.queryByText(/SECRET-NOTE-A/)).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Session Reports" }));
        await screen.findByDisplayValue("SECRET-REPORT-B");
        await act(async () => { heldReport.release(); });
        expect(screen.getByDisplayValue("SECRET-REPORT-B")).toBeInTheDocument();
        expect(screen.queryByDisplayValue("SECRET-REPORT-A")).toBeNull();

        const generation = store.getState().auth.generation;
        await act(async () => { await refreshSession(); });
        await settle();
        expect(store.getState().auth.generation).toBe(generation);
        expect(screen.getByDisplayValue("SECRET-REPORT-B")).toBeInTheDocument();

        await act(async () => { await auth!.signIn(A.email, PASSWORD); });
        await screen.findByText(/SECRET-NOTE-A/);
        fireEvent.click(screen.getByRole("button", { name: "Session Reports" }));
        await screen.findByText(/Outage/);
        expect(screen.queryByDisplayValue("SECRET-REPORT-B")).toBeNull();
        expect(backend.fake.callsTo(reportRequestA)).toHaveLength(2);

        await act(async () => { await auth!.signOut(); });
        expect(screen.queryByText(/SECRET-NOTE-A/)).toBeNull();
        expect(screen.queryByText(/Outage/)).toBeNull();
        for (const user of [A, B]) {
            for (const tab of ["general", "report"]) {
                const key = `cob:${user.id}:notes::${user.sessionId}::${tab}`;
                expect(sessionStorage.getItem(key)).toBeNull();
                expect(localStorage.getItem(key)).toBeNull();
            }
        }
        expect(sessionLoaderStats().inflight).toBe(0);
        assertNoPrivateDataInStore();
    });
});

const assignmentRequest = `GET /api/request-assignments?programId=${SWIMMING}&include=centres`;
const centre = { centre_id: "pool", centre_name: "Pool" };
const assignment = (id: string, event: string, instructor: string) => ({
    id, program_id: SWIMMING, centre_id: centre.centre_id, event_id: event,
    term: "Fall 2026", instructor_label: instructor,
});

describe("Requests flow: A -> B isolation, no stuck loading flag, refresh, unmount", () => {
    it("creates and removes an assignment in a programmer’s current centre", async () => {
        backend.setServerUser(A);
        backend.fake.route("GET /api/account", () => jsonResponse({
            profile: { id: A.id, email: A.email, first_name: A.first, last_name: A.last },
            capabilities: {
                accountId: A.id, emailConfirmed: true, staffLinked: true, designations: [],
                roles: [{ role: "programmer", programId: SWIMMING, scopes: [{ centreId: centre.centre_id }] }],
            },
        }));
        backend.fake.route(`GET /api/request-assignments?programId=${SWIMMING}&centreId=pool&include=centres`, () =>
            jsonResponse({ assignments: [assignment("a1", "1001", "Alex")], centres: [centre] }));
        backend.fake.route("POST /api/request-assignments", () =>
            jsonResponse({ assignment: assignment("a2", "1002", "COACH-A-PRIVATE") }));
        backend.fake.route("DELETE /api/request-assignments/a1", () => new Response(null, { status: 204 }));
        const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
        view = render(<RequestsPage />, { wrapper: Wrapper });
        fireEvent.click(screen.getByRole("button", { name: "Assignments" }));
        await screen.findByText("Alex");
        for (const [label, value] of [
            ["Event ID", "1002"], ["Term", "Fall 2026"], ["Location", "Pool"], ["Instructor", "COACH-A-PRIVATE"],
        ]) fireEvent.change(screen.getByLabelText(label), { target: { value } });
        fireEvent.click(screen.getByRole("button", { name: "Save Assignment" }));
        await screen.findByText("COACH-A-PRIVATE");
        fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[0]);
        await screen.findByText("Assignment deleted.");
        expect(screen.queryByText("Alex")).toBeNull();
        confirm.mockRestore();
        assertNoPrivateDataInStore();
    });

    it("drops superseded reads without leaving assignmentsLoading stuck and does not refetch on same-user refresh", async () => {
        const heldA = gate<void>();
        backend.fake.route(assignmentRequest, async () => {
            const user = backend.serverUser();
            if (user?.id === A.id) {
                await heldA.promise;
                return jsonResponse({
                    centres: [centre], assignments: [assignment("a1", "1001", `COACH-A-PRIVATE ${MARKERS.name}`)],
                });
            }
            return jsonResponse({
                centres: [centre], assignments: [assignment("b1", "2002", "COACH-B-PRIVATE")],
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
        const readsBefore = backend.fake.callsTo(assignmentRequest).length;
        await act(async () => { await refreshSession(); });
        await settle();
        expect(backend.fake.callsTo(assignmentRequest)).toHaveLength(readsBefore);
        assertNoPrivateDataInStore();

        unmount();
    });

    it("clears assignmentsLoading when superseded directly by clearSessionLoader and handles unmount while pending", async () => {
        const held = gate<void>();
        backend.fake.route(assignmentRequest, async () => {
            await held.promise;
            return jsonResponse({ centres: [centre], assignments: [] });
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
        backend.fake.route(assignmentRequest, async () => {
            await held2.promise;
            return jsonResponse({ centres: [centre], assignments: [] });
        });
        const second = renderHook(() => useRequestsLogic(), { wrapper: Wrapper });
        await waitFor(() => expect(second.result.current.assignmentsLoading).toBe(true));
        second.unmount();
        await act(async () => { held2.release(); await new Promise((r) => setTimeout(r, 20)); });
        unmount();
    });
});
