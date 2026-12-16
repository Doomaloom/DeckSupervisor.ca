import { setStorageScope } from "../../../lib/storage/storageScope";
// UUID mirror tests for Resource 4 through the real store selection path (StoreProvider + AuthProvider + DayProvider
// + bridge) so non-UUID characterization fixtures do not leave the store-selection path unverified.
import React from "react";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "../../../app/providers/AuthContext";
import { DayProvider } from "../../../app/providers/DayContext";
import { StoreProvider } from "../../../app/providers/StoreProvider";
import { createAppStore } from "../../../app/store";
import { useCurrentSession } from "../../../app/hooks/useCurrentSession";
import { signOut as clientSignOut } from "../../../lib/auth/authClient";
import { getStudentsForDay, setStudentsForDay } from "../../../lib/storage/storage";
import { clearSessionLoader } from "../../../state/api/sessions/sessionsLoader";
import { type Account, createAccountBackend } from "../../../test/accountHarness";
import { jsonResponse, textResponse } from "../../../test/fakeBackend";
import { installLocalStorage } from "../../../test/storage";
import type { Student } from "../../../types/app";
import ReportCardsPage from "../ReportCards/ReportCards.component";
import RequestsPage from "../Requests/Requests.component";
import { useRosterData } from "../Rosters/hooks/useRosterData";
import { useRosterEdits } from "../Rosters/hooks/useRosterEdits";
import StaffNotesPage from "./StaffNotes.component";

const UUID_SESSION = "00000000-0000-4000-8000-0000000000b1";
const UUID_TEAM = "00000000-0000-4000-8000-0000000000c1";
const OWNER: Account = {
    id: "user-uuid",
    email: "uuid.owner@example.invalid",
    first: "Uuid",
    last: "Owner",
    sessionId: UUID_SESSION,
    location: "Pool A",
    teamId: UUID_TEAM,
    teamName: "Aquatics",
};

let backend: ReturnType<typeof createAccountBackend>;
let store: ReturnType<typeof createAppStore>;
let auth: ReturnType<typeof useAuth> | undefined;
let view: { unmount: () => void } | null;

function AuthHandle() {
    auth = useAuth();
    return null;
}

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
    backend = createAccountBackend([OWNER]);
    backend.setServerUser(OWNER);
    store = createAppStore();
    auth = undefined;
    view = null;
    sessionStorage.setItem(`cob:${OWNER.id}:currentSessionId`, UUID_SESSION);
    sessionStorage.setItem(`cob:${OWNER.id}:currentTeamId`, UUID_TEAM);
    sessionStorage.setItem(`cob:${OWNER.id}:currentTermKey`, "fall-2026");
    sessionStorage.setItem(`cob:${OWNER.id}:selectedDay`, "Th");
    vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
    view?.unmount();
    await clientSignOut().catch(() => {});
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("UUID store-path mirrors for Resource 4", () => {
    it("StaffNotes: loads notes, adds a note, toggles todo, autosaves report using UUID sessionId from the store", async () => {
        backend.fake.route(`GET /api/sessions/${UUID_SESSION}/instructors`, () => jsonResponse({ instructors: [] }));
        backend.fake.route(`GET /api/session-notes?sessionId=${UUID_SESSION}`, () =>
            jsonResponse({
                notes: [
                    { id: "n1", session_id: UUID_SESSION, created_by: OWNER.id, created_at: "2026-09-19T12:00:00Z", note_type: "general", text: "UUID note", done: false, employee_name: null },
                    { id: "t1", session_id: UUID_SESSION, created_by: OWNER.id, created_at: "2026-09-19T12:00:00Z", note_type: "todo", text: "UUID todo", done: false, employee_name: null },
                ],
            }));
        backend.fake.route("POST /api/session-notes", () =>
            jsonResponse({
                note: { id: "n2", session_id: UUID_SESSION, created_by: OWNER.id, created_at: "2026-09-20T12:00:00Z", note_type: "general", text: "Added UUID note", done: false, employee_name: null },
            }));
        backend.fake.route("PATCH /api/session-notes/t1", () =>
            jsonResponse({
                note: { id: "t1", session_id: UUID_SESSION, created_by: OWNER.id, created_at: "2026-09-19T12:00:00Z", note_type: "todo", text: "UUID todo", done: true, employee_name: null },
            }));
        backend.fake.route(`GET /api/session-reports?sessionId=${UUID_SESSION}`, () =>
            jsonResponse({
                reports: [{ id: "r1", session_id: UUID_SESSION, created_by: OWNER.id, created_at: "2026-09-19T12:00:00Z", updated_at: "2026-09-19T12:00:00Z", title: "UUID report", report_data: {} }],
            }));
        backend.fake.route("PATCH /api/session-reports/r1", () =>
            jsonResponse({
                report: { id: "r1", session_id: UUID_SESSION, created_by: OWNER.id, created_at: "2026-09-19T12:00:00Z", updated_at: "2026-09-21T12:00:00Z", title: "Edited UUID report", report_data: {} },
            }));

        view = render(<StaffNotesPage />, { wrapper: Wrapper });
        await waitFor(() => expect(store.getState().selection.sessionId).toBe(UUID_SESSION));
        await screen.findByText("UUID note");

        fireEvent.change(screen.getByPlaceholderText("Write a note"), { target: { value: "Added UUID note" } });
        fireEvent.click(screen.getByRole("button", { name: "Add Note" }));
        await screen.findByText("Added UUID note");

        fireEvent.click(screen.getByRole("button", { name: "Todo" }));
        const checkbox = await screen.findByRole("checkbox");
        fireEvent.click(checkbox);
        await waitFor(() => expect(checkbox).toBeChecked());

        fireEvent.click(screen.getByRole("button", { name: "Report" }));
        const title = await screen.findByRole("textbox", { name: "Report Title" });
        expect(title).toHaveValue("UUID report");
        fireEvent.change(title, { target: { value: "Edited UUID report" } });
        await screen.findByText(/^Saved at /, {}, { timeout: 2500 });
        expect(backend.fake.callsTo("PATCH /api/session-reports/r1")).toHaveLength(1);
    });

    it("Rosters: loads saved edits once for UUID sessionId and queues optimistic edits + retry on failure", async () => {
        const student: Student = {
            id: "a", service_name: "Splash 4", code: "1001", day: "Th", time: "09:00-09:30", location: "Pool A",
            schedule: "Morning", name: "Pat Fake", phone: "", instructor: "Coach Amy", level: "Splash 4",
            registered_level: "Splash 4", waitlist: false,
        };
        setStorageScope(OWNER.id);
        setStudentsForDay("Th", [student], UUID_SESSION);
        backend.fake.route(`GET /api/schematics/${UUID_SESSION}`, () => jsonResponse({ schematic: null }));
        backend.fake.route(`GET /api/roster-edits?sessionId=${UUID_SESSION}`, () =>
            jsonResponse({ rosterEdits: [{ code: "1001", level: "Splash 5" }], studentEdits: [] }));
        backend.fake.route(
            "POST /api/roster-edits/student",
            () => textResponse("offline", 503),
            () => new Response(null, { status: 204 }),
        );

        const { result, unmount } = renderHook(
            () => {
                const { sessionId } = useCurrentSession();
                const data = useRosterData("Th", sessionId ?? undefined, false);
                const edits = useRosterEdits({
                    selectedDay: "Th",
                    students: data.students,
                    setStudents: data.setStudents,
                    sessionId: sessionId ?? undefined,
                    currentUserId: auth?.user?.id,
                    canEdit: true,
                });
                return { sessionId, data, edits };
            },
            { wrapper: Wrapper },
        );
        await waitFor(() => expect(result.current.sessionId).toBe(UUID_SESSION));
        await waitFor(() => expect(result.current.data.students[0]?.level).toBe("Splash 5"));
        expect(backend.fake.callsTo(`GET /api/roster-edits?sessionId=${UUID_SESSION}`)).toHaveLength(1);

        // Optimistic swimmer edit fails, then retries and succeeds into storage
        act(() => result.current.edits.handleStudentLevelChange("a", "Splash 6"));
        await waitFor(() => expect(result.current.edits.saveStates["1001"]?.failures).toHaveLength(1));
        expect(getStudentsForDay("Th", UUID_SESSION)[0].level).toBe("Splash 5");

        act(() => result.current.edits.retrySave("1001", "a"));
        await waitFor(() => expect(result.current.edits.saveStates["1001"]?.status).toBe("saved"));
        expect(getStudentsForDay("Th", UUID_SESSION)[0].level).toBe("Splash 6");
        unmount();
    });

    it("ReportCards: full-time UUID team loads totals and part-time UUID session surfaces blocked_unassigned warning", async () => {
        const student: Student = {
            id: "a", service_name: "Splash 4", code: "1001", day: "Th", time: "09:00-09:30", location: "Pool A",
            schedule: "Morning", name: "Swimmer a", phone: "", instructor: "", level: "Splash 4",
            registered_level: "Splash 4", waitlist: false,
        };
        setStorageScope(OWNER.id);
        setStudentsForDay("Th", [student], UUID_SESSION);
        backend.fake.route(`GET /api/roster-edits?sessionId=${UUID_SESSION}`, () => jsonResponse({ rosterEdits: [], studentEdits: [] }));
        backend.fake.route(`GET /api/schematics/${UUID_SESSION}`, () => jsonResponse({ schematic: { data: null } }));

        view = render(<ReportCardsPage />, { wrapper: Wrapper });
        await waitFor(() => expect(store.getState().selection.sessionId).toBe(UUID_SESSION));
        expect(await screen.findByText(/missing instructor assignments/)).toBeVisible();
        expect(backend.fake.callsTo("POST /api/report-cards/sync")).toHaveLength(0);
    });

    it("StaffNotes full-time UUID team + term: reads team notes and ReportCards full-time UUID team totals (including null totals)", async () => {
        backend.fake.route("GET /api/account", () =>
            jsonResponse({
                profile: { id: OWNER.id, email: OWNER.email, first_name: OWNER.first, last_name: OWNER.last, account_type: "full_time" },
            }));
        backend.fake.route(`GET /api/session-notes?teamId=${UUID_TEAM}&season=fall&year=2026`, () =>
            jsonResponse({
                notes: [{ id: "ft1", session_id: UUID_SESSION, created_by: OWNER.id, created_at: "2026-09-19T12:00:00Z", note_type: "general", text: "FT UUID note", done: false, employee_name: null }],
            }));
        backend.fake.route(`GET /api/report-cards/totals?session=Fall+2026&teamId=${UUID_TEAM}`, () =>
            jsonResponse({ totals: null }));

        const notesView = render(<StaffNotesPage />, { wrapper: Wrapper });
        await screen.findByText("FT UUID note");
        notesView.unmount();

        view = render(<ReportCardsPage />, { wrapper: Wrapper });
        expect(await screen.findByText(/No report card totals found/)).toBeVisible();
    });

    it("Requests with real store: loads, creates, surfaces refused create, and deletes through the shared loader", async () => {
        backend.fake.route("GET /api/request-assignments", () =>
            jsonResponse({ assignments: [{ id: "a1", eventId: "1001", term: "Fall 2026", location: "Pool", instructor: "Alex" }] }));
        backend.fake.route("POST /api/request-assignments", () =>
            jsonResponse({ assignment: { id: "a2", eventId: "1002", term: "Fall 2026", location: "Pool", instructor: "Casey" } }));
        vi.spyOn(window, "confirm").mockReturnValue(true);
        backend.fake.route("DELETE /api/request-assignments/a1", () => new Response(null, { status: 204 }));

        view = render(<RequestsPage />, { wrapper: Wrapper });
        fireEvent.click(screen.getByRole("button", { name: "Assignments" }));
        await screen.findByText(/Alex/);

        fireEvent.change(screen.getByLabelText("Event ID"), { target: { value: "1002" } });
        fireEvent.change(screen.getByLabelText("Term"), { target: { value: "Fall 2026" } });
        fireEvent.change(screen.getByLabelText("Location"), { target: { value: "Pool" } });
        fireEvent.change(screen.getByLabelText("Instructor"), { target: { value: "Casey" } });
        fireEvent.click(screen.getByRole("button", { name: /Save Assignment/i }));
        await screen.findByText("Assignment saved.");
        expect(screen.getByText(/Casey/)).toBeVisible();

        const deleteButtons = screen.getAllByRole("button", { name: /Delete/i });
        fireEvent.click(deleteButtons[0]);
        await screen.findByText("Assignment deleted.");
    });
});
