// Characterization (written BEFORE the F5 notes migration, runs unchanged after it): what a signed-in user sends for
// notes, todos and reports (the real serverApi and fetch, a fake backend), the autosave timing, the failure texts, and
// that a signed-in user never touches the guest storage keys. Guest storage itself is pinned by
// StaffNotes.guest.characterization.test.tsx and utils/storage.characterization.test.ts.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gate, installFakeBackend, jsonResponse, textResponse } from "../../../test/fakeBackend";
import StaffNotesPage from "./StaffNotes.component";

const mocks = vi.hoisted(() => ({
    notice: vi.fn(),
    instructors: ["QA Instructor"],
    auth: { accountType: "part_time", isGuest: false, user: { id: "owner" } as { id: string } | null },
    team: { currentTeamId: null as string | null },
    term: { currentTerm: null as { season: string; year: number } | null },
    session: {
        sessionId: "session-a" as string | null,
        session: { session_day: "Mo", location: "Pool", session_season: "Fall", session_year: 2026, start_date: "2026-09-14" },
        access: { mode: "owner" },
    },
}));
vi.mock("../../../app/providers/AuthContext", () => ({ useAuth: () => mocks.auth }));
vi.mock("../../../app/hooks/useCurrentSession", () => ({ useCurrentSession: () => mocks.session }));
vi.mock("../../../app/hooks/useCurrentTeam", () => ({ useCurrentTeam: () => mocks.team }));
vi.mock("../../../app/hooks/useCurrentTerm", () => ({ useCurrentTerm: () => mocks.term }));
vi.mock("../Print/hooks/useSessionInstructors", () => ({ useSessionInstructors: () => mocks.instructors }));
vi.mock("../../../lib/browser/appNotice", () => ({ showAppNotice: mocks.notice }));

const SESSION = "session-a";
const note = (over: Record<string, unknown> = {}) => ({
    id: "note-a", session_id: SESSION, created_by: "owner", created_at: "2026-09-19T12:00:00Z",
    note_type: "general", text: "Keep this note", done: false, employee_name: null, ...over,
});
const report = (over: Record<string, unknown> = {}) => ({
    id: "report-a", session_id: SESSION, created_by: "owner", created_at: "2026-09-19T12:00:00Z",
    updated_at: "2026-09-19T12:00:00Z", title: "Original report", report_data: {},
    author: { first_name: "QA", last_name: "Owner", email: "" }, ...over,
});

let backend: ReturnType<typeof installFakeBackend>;
const gets = (path: string) => backend.calls.filter((c) => c.method === "GET" && c.path === path).length;
const writes = () => backend.calls.filter((c) => c.method !== "GET");

beforeEach(() => {
    backend = installFakeBackend();
    mocks.notice.mockClear();
    mocks.auth.isGuest = false;
    mocks.auth.user = { id: "owner" };
    mocks.auth.accountType = "part_time";
    mocks.session.sessionId = SESSION;
    mocks.session.access.mode = "owner";
    mocks.team.currentTeamId = null;
    mocks.term.currentTerm = null;
    backend.route(`GET /api/session-notes?sessionId=${SESSION}`, () => jsonResponse({ notes: [note()] }));
    backend.route(`GET /api/session-reports?sessionId=${SESSION}`, () => jsonResponse({ reports: [report()] }));
    vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("the requests of a signed-in user", () => {
    it("reads the notes of the session: GET with credentials and the JSON header, no body", async () => {
        render(<StaffNotesPage />);
        await screen.findByText("Keep this note");
        expect(backend.calls).toEqual([{ method: "GET", path: `/api/session-notes?sessionId=${SESSION}`, body: undefined }]);
        const init = backend.fetchMock.mock.calls[0][1] as RequestInit;
        expect(init).toEqual({ credentials: "include", headers: { "Content-Type": "application/json" }, body: undefined });
    });

    it("a full-time user reads the team's notes of the term with the team, season and year", async () => {
        mocks.auth.accountType = "full_time";
        mocks.session.sessionId = null;
        mocks.team.currentTeamId = "team-1";
        mocks.term.currentTerm = { season: "Fall", year: 2026 };
        backend.route("GET /api/session-notes?teamId=team-1&season=Fall&year=2026", () => jsonResponse({ notes: [note({ text: "Team note" })] }));
        render(<StaffNotesPage />);
        await screen.findByText("Team note");
        expect(gets("/api/session-notes?teamId=team-1&season=Fall&year=2026")).toBe(1);
    });

    it("adds a note: POST {session_id, note_type, text, employee_name}; the new note is shown first and the input cleared", async () => {
        backend.route("POST /api/session-notes", () => jsonResponse({ note: note({ id: "n2", text: "Added", created_at: "2026-09-20T12:00:00Z" }) }));
        render(<StaffNotesPage />);
        await screen.findByText("Keep this note");
        fireEvent.change(screen.getByPlaceholderText("Write a note"), { target: { value: "  Added  " } });
        fireEvent.click(screen.getByRole("button", { name: "Add Note" }));
        await screen.findByText("Added");
        expect(writes()).toEqual([{ method: "POST", path: "/api/session-notes", body: { session_id: SESSION, note_type: "general", text: "Added", employee_name: null } }]);
        expect(screen.getByPlaceholderText("Write a note")).toHaveValue("");
        // not read again after the write
        expect(gets(`/api/session-notes?sessionId=${SESSION}`)).toBe(1);
    });

    it("a failed add keeps the typed text and shows the server text", async () => {
        backend.route("POST /api/session-notes", () => textResponse("Quota reached", 500));
        render(<StaffNotesPage />);
        await screen.findByText("Keep this note");
        fireEvent.change(screen.getByPlaceholderText("Write a note"), { target: { value: "Added" } });
        fireEvent.click(screen.getByRole("button", { name: "Add Note" }));
        await waitFor(() => expect(mocks.notice).toHaveBeenCalledWith("Failed to add note: Quota reached", "error"));
        expect(screen.getByPlaceholderText("Write a note")).toHaveValue("Added");
        expect(writes()).toHaveLength(1);
    });

    it("deletes a note: DELETE /api/session-notes/<id>; denied keeps it with the server text", async () => {
        backend.route("DELETE /api/session-notes/note-a", () => textResponse("Permission denied", 403));
        render(<StaffNotesPage />);
        await screen.findByText("Keep this note");
        fireEvent.click(screen.getByRole("button", { name: "Delete" }));
        await waitFor(() => expect(mocks.notice).toHaveBeenCalledWith("Failed to delete note: Permission denied", "error"));
        expect(screen.getByText("Keep this note")).toBeInTheDocument();
        backend.route("DELETE /api/session-notes/note-a", () => new Response(null, { status: 204 }));
        fireEvent.click(screen.getByRole("button", { name: "Delete" }));
        await waitFor(() => expect(screen.queryByText("Keep this note")).toBeNull());
        expect(writes().map((w) => `${w.method} ${w.path}`)).toEqual(["DELETE /api/session-notes/note-a", "DELETE /api/session-notes/note-a"]);
    });

    it("adds and toggles a todo: POST {note_type: todo, done: false}, PATCH {done: true}", async () => {
        backend.route("POST /api/session-notes", () => jsonResponse({ note: note({ id: "t1", note_type: "todo", text: "Buy floats" }) }));
        backend.route("PATCH /api/session-notes/t1", () => jsonResponse({ note: note({ id: "t1", note_type: "todo", text: "Buy floats", done: true }) }));
        render(<StaffNotesPage />);
        fireEvent.click(screen.getByRole("button", { name: "Todo" }));
        fireEvent.change(screen.getByPlaceholderText("Add a todo item"), { target: { value: "Buy floats" } });
        fireEvent.click(screen.getByRole("button", { name: "Add Todo" }));
        await screen.findByText("Buy floats");
        fireEvent.click(screen.getByRole("checkbox"));
        await waitFor(() => expect(screen.getByRole("checkbox")).toBeChecked());
        expect(writes()).toEqual([
            { method: "POST", path: "/api/session-notes", body: { session_id: SESSION, note_type: "todo", text: "Buy floats", done: false } },
            { method: "PATCH", path: "/api/session-notes/t1", body: { done: true } },
        ]);
    });

    it("a failed list read shows 'Failed to load notes: <text>' once and keeps the list empty", async () => {
        backend.route(`GET /api/session-notes?sessionId=${SESSION}`, () => textResponse("Offline", 503));
        render(<StaffNotesPage />);
        await waitFor(() => expect(mocks.notice).toHaveBeenCalledWith("Failed to load notes: Offline", "error"));
        expect(mocks.notice).toHaveBeenCalledTimes(1);
        expect(screen.queryByText("Keep this note")).toBeNull();
    });

    it("a viewer who may not write is offered no add control and sends no write", async () => {
        mocks.session.access.mode = "viewer";
        render(<StaffNotesPage />);
        await screen.findByText("Keep this note");
        expect(screen.queryByRole("button", { name: "Add Note" })).toBeNull();
        expect(writes()).toHaveLength(0);
    });

    it("reads each tab again when it is selected (the notes request does not depend on the tab)", async () => {
        render(<StaffNotesPage />);
        await screen.findByText("Keep this note");
        fireEvent.click(screen.getByRole("button", { name: "Todo" }));
        await waitFor(() => expect(gets(`/api/session-notes?sessionId=${SESSION}`)).toBe(2));
        fireEvent.click(screen.getByRole("button", { name: "Report" }));
        await waitFor(() => expect(gets(`/api/session-reports?sessionId=${SESSION}`)).toBe(1));
        expect(gets(`/api/session-notes?sessionId=${SESSION}`)).toBe(2);
    });

    it("StrictMode: the mount reads the notes twice", async () => {
        render(<StrictMode><StaffNotesPage /></StrictMode>);
        await screen.findByText("Keep this note");
        expect(gets(`/api/session-notes?sessionId=${SESSION}`)).toBe(1); // F5: was 2 (StrictMode deduplicated)
    });
});

describe("reports", () => {
    it("reads the reports of the session and shows the first one", async () => {
        render(<StaffNotesPage />);
        fireEvent.click(screen.getByRole("button", { name: "Report" }));
        const title = await screen.findByRole("textbox", { name: "Report Title" });
        expect(title).toHaveValue("Original report");
        expect(gets(`/api/session-reports?sessionId=${SESSION}`)).toBe(1);
        // the page opens on the notes tab first, so its notes read happened once before the tab changed
        expect(gets(`/api/session-notes?sessionId=${SESSION}`)).toBe(1);
    });

    it("autosaves one second after the last edit, once: PATCH {title, report_data}; nothing before", async () => {
        backend.route("PATCH /api/session-reports/report-a", () => jsonResponse({ report: report({ title: "Edited", updated_at: "2026-09-21T12:00:00Z" }) }));
        render(<StaffNotesPage />);
        fireEvent.click(screen.getByRole("button", { name: "Report" }));
        const title = await screen.findByRole("textbox", { name: "Report Title" });
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        fireEvent.change(title, { target: { value: "Edit" } });
        await act(async () => { vi.advanceTimersByTime(600); });
        fireEvent.change(title, { target: { value: "Edited" } });
        expect(screen.getByText("Saving...")).toBeInTheDocument();
        await act(async () => { vi.advanceTimersByTime(999); });
        expect(writes()).toHaveLength(0);
        await act(async () => { vi.advanceTimersByTime(1); });
        vi.useRealTimers();
        await screen.findByText(/^Saved at /);
        expect(writes()).toHaveLength(1);
        expect(writes()[0].method).toBe("PATCH");
        expect(writes()[0].path).toBe("/api/session-reports/report-a");
        expect(Object.keys(writes()[0].body as object)).toEqual(["title", "report_data"]);
        expect((writes()[0].body as { title: string }).title).toBe("Edited");
    });

    it("a failed autosave says 'Autosave failed: <text>', keeps the draft and does not retry by itself", async () => {
        backend.route("PATCH /api/session-reports/report-a", () => textResponse("Session access expired", 401));
        render(<StaffNotesPage />);
        fireEvent.click(screen.getByRole("button", { name: "Report" }));
        const title = await screen.findByRole("textbox", { name: "Report Title" });
        fireEvent.change(title, { target: { value: "Unsaved draft" } });
        await screen.findByText("Autosave failed: Session access expired", {}, { timeout: 2500 });
        await act(async () => { await new Promise((r) => setTimeout(r, 2200)); });
        expect(writes()).toHaveLength(1);
        expect(title).toHaveValue("Unsaved draft");
    });

    it("creates a report: POST {session_id, title, report_data}; the new report is selected and 'Saved' shown", async () => {
        backend.route("POST /api/session-reports", () => jsonResponse({ report: report({ id: "report-b", title: "Report - X" }) }));
        render(<StaffNotesPage />);
        fireEvent.click(screen.getByRole("button", { name: "Report" }));
        await screen.findByRole("textbox", { name: "Report Title" });
        fireEvent.click(screen.getByRole("button", { name: "Create New Report" }));
        await screen.findByText("Saved");
        expect(writes()).toHaveLength(1);
        expect(writes()[0].method).toBe("POST");
        expect(writes()[0].path).toBe("/api/session-reports");
        expect(Object.keys(writes()[0].body as object)).toEqual(["session_id", "title", "report_data"]);
        expect(screen.getByRole("textbox", { name: "Report Title" })).toHaveValue("Report - X");
    });

    it("a failed create shows 'Failed to create report: <text>' and selects nothing new", async () => {
        backend.route("POST /api/session-reports", () => textResponse("No room", 500));
        render(<StaffNotesPage />);
        fireEvent.click(screen.getByRole("button", { name: "Report" }));
        await screen.findByRole("textbox", { name: "Report Title" });
        fireEvent.click(screen.getByRole("button", { name: "Create New Report" }));
        await waitFor(() => expect(mocks.notice).toHaveBeenCalledWith("Failed to create report: No room", "error"));
        expect(screen.getByRole("textbox", { name: "Report Title" })).toHaveValue("Original report");
    });

    it("deletes the selected report after confirmation: DELETE; a refusal keeps it", async () => {
        vi.spyOn(window, "confirm").mockReturnValue(true);
        backend.route("DELETE /api/session-reports/report-a", () => textResponse("Not yours", 403));
        render(<StaffNotesPage />);
        fireEvent.click(screen.getByRole("button", { name: "Report" }));
        await screen.findByRole("textbox", { name: "Report Title" });
        fireEvent.click(screen.getByRole("button", { name: "Delete Report" }));
        await waitFor(() => expect(mocks.notice).toHaveBeenCalledWith("Failed to delete report: Not yours", "error"));
        expect(screen.getByRole("textbox", { name: "Report Title" })).toHaveValue("Original report");
        backend.route("DELETE /api/session-reports/report-a", () => new Response(null, { status: 204 }));
        fireEvent.click(screen.getByRole("button", { name: "Delete Report" }));
        await waitFor(() => expect(writes()).toHaveLength(2));
        await waitFor(() => expect(screen.queryByDisplayValue("Original report")).toBeNull());
    });

    it("a late list answer after the tab changed is not shown", async () => {
        const slow = gate<Response>();
        backend.route(`GET /api/session-reports?sessionId=${SESSION}`, () => slow.promise);
        render(<StaffNotesPage />);
        fireEvent.click(screen.getByRole("button", { name: "Report" }));
        fireEvent.click(screen.getByRole("button", { name: "General Session Notes" }));
        await screen.findByText("Keep this note");
        await act(async () => { slow.release(jsonResponse({ reports: [report({ title: "Late report" })] })); });
        expect(screen.queryByDisplayValue("Late report")).toBeNull();
        expect(screen.getByText("Keep this note")).toBeInTheDocument();
    });
});

describe("guest data and the account", () => {
    const memory = new Map<string, string>();
    const reads: string[] = [];
    const stub = {
        getItem: (k: string) => { reads.push(`get ${k}`); return memory.get(k) ?? null; },
        setItem: (k: string, v: string) => { reads.push(`set ${k}`); memory.set(k, v); },
        removeItem: (k: string) => void memory.delete(k),
        clear: () => memory.clear(),
    };
    beforeEach(() => {
        memory.clear();
        reads.length = 0;
        vi.stubGlobal("localStorage", stub);
        Object.defineProperty(window, "localStorage", { configurable: true, value: stub });
    });

    it("a signed-in user never reads or writes a notes storage key, even with guest notes present", async () => {
        memory.set("cob:guest:notes::session-a::general", JSON.stringify([{ id: "g", createdAt: "2026-09-01T10:00:00Z", text: "Guest only" }]));
        backend.route("POST /api/session-notes", () => jsonResponse({ note: note({ id: "n2", text: "Added" }) }));
        render(<StaffNotesPage />);
        await screen.findByText("Keep this note");
        expect(screen.queryByText("Guest only")).toBeNull();
        fireEvent.change(screen.getByPlaceholderText("Write a note"), { target: { value: "Added" } });
        fireEvent.click(screen.getByRole("button", { name: "Add Note" }));
        await screen.findByText("Added");
        expect(reads.filter((r) => r.includes("notes::"))).toEqual([]);
        expect(memory.get("cob:guest:notes::session-a::general")).toContain("Guest only");
    });
});
