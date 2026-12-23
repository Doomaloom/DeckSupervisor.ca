import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ManageSessionsPage from "../../features/decksupervisor/ManageSessions/ManageSessions.component";
import StaffNotesPage from "../../features/decksupervisor/StaffNotes/StaffNotes.component";
import { notifySessionDataWritten } from "../../lib/sessionDataEvents";
import { setCurrentSessionId } from "../../lib/storage/sessionStorage";
import { SWIMMING } from "../../state/api/accounts/accountCapabilities";
import { SessionBoundary } from "../SessionBoundary";
import { auth, installFetch, mockedUseAuth, renderShell } from "./__fixtures__/layoutShell";

const workspace = vi.hoisted(() => ({
    accountId: "user-new-1", state: "unlocked", isLocked: false,
    listRosterHandles: async (workId: string) => [{ workId }],
    loadRoster: async ({ workId }: { workId: string }) => ({ sessionId: workId, students: [] }),
}));
vi.mock("../providers/PrivateWorkspaceContext", async original => ({
    ...await original<typeof import("../providers/PrivateWorkspaceContext")>(),
    usePrivateWorkspace: () => workspace,
}));
vi.mock("../providers/AuthContext", () => ({ useAuth: () => mockedUseAuth() }));

const account = {
    ...auth.unresolved(),
    profile: { ...auth.fullTime().profile!, id:"user-new-1" },
    capabilities: {
        accountId: "user-new-1", emailConfirmed: true, roles: [], designations: [{ programId: SWIMMING }], staffLinked: true,
    },
    workflowCapabilities: { supervisor: true, instructor: false },
};
const own = {
    id: "own", program_id: SWIMMING, centre_name: "Maple", centre_id: "c", access: "responsible",
    weekday: 1, season: "Winter", year: 2099, start_date: "2099-01-05", end_date: "2099-03-02",
    start_time: "10:00", end_time: "11:00", revision: 3,
};
const next = { ...own, id: "next", revision: 1 };
const library = { sessions: [own, next], centres: [{ id: "c", name: "Maple" }] };
const mine = "/api/sessions/mine";
const teams = "/api/teams/current";
const notes = "/api/session-notes?sessionId=own";
const detail = "/api/sessions/current/";

function open(path: string, responses: Record<string, unknown> = {}) {
    const { calls } = installFetch({
        [mine]: library, [teams]: { teams: [] }, [notes]: { notes: [] },
        [detail + own.id]: { session: own, access: { mode: own.access }, classes: [], instructors: [] },
        [detail + next.id]: { session: next, access: { mode: next.access }, classes: [], instructors: [] },
        ...responses,
    });
    renderShell(path, account, { children: (
        <SessionBoundary>
            <Routes>
                <Route path="/manage-sessions" element={<ManageSessionsPage />} />
                <Route path="/staff-notes" element={<StaffNotesPage />} />
            </Routes>
        </SessionBoundary>
    ) });
    return () => calls.map(call => call.path);
}

beforeEach(() => { setCurrentSessionId(own.id); });
afterEach(() => {
    cleanup();
    sessionStorage.clear();
    vi.unstubAllGlobals();
});

it("opens New Session without loading the previous selection and verifies the new session once", async () => {
    const requests = open("/manage-sessions?new=1", {
        [mine]: vi.fn().mockResolvedValueOnce({ ...library, sessions: [own] }).mockResolvedValue(library),
        "/api/sessions": { session: next },
    });
    fireEvent.change(await screen.findByLabelText("Start date"), { target: { value: next.start_date } });
    fireEvent.change(screen.getByLabelText("End date"), { target: { value: next.end_date } });
    expect(requests().sort()).toEqual([mine, teams]);
    fireEvent.click(screen.getByRole("button", { name: "Create session" }));
    await screen.findByText("Revision 1");
    expect(requests().filter(path => path !== teams)).toEqual([mine, "/api/sessions", mine, detail + next.id]);
});

it("verifies the new selection once after creating inside the session editor", async () => {
    const requests = open("/manage-sessions", {
        [mine]: vi.fn().mockResolvedValueOnce({ ...library, sessions: [own] }).mockResolvedValue(library),
        "/api/sessions": { session: next },
    });
    await screen.findByText("Revision 3");
    fireEvent.click(screen.getByRole("button", { name: "New Session" }));
    fireEvent.change(screen.getAllByLabelText("Start date")[0], { target: { value: next.start_date } });
    fireEvent.change(screen.getAllByLabelText("End date")[0], { target: { value: next.end_date } });
    fireEvent.click(screen.getByRole("button", { name: "Create session" }));
    await screen.findByText("Revision 1");
    expect(requests().filter(path => path !== teams)).toEqual([mine, detail + own.id, "/api/sessions", mine, detail + next.id]);
});

it("shares the access read, opens the editor while teams load and keeps edits through refreshes", async () => {
    let finish!: (value: unknown) => void;
    const choices = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
        .mockResolvedValue({ teams: [] });
    const requests = open("/manage-sessions", { [teams]: choices });
    await screen.findByText("Revision 3");
    const year = screen.getByLabelText("Year");
    fireEvent.change(year, { target: { value: "2098" } });
    await act(async () => finish({ teams: [{ id: "one", name: "Team one" }] }));
    expect(screen.getByRole("option", { name: "Team one" })).toBeInTheDocument();
    await act(async () => notifySessionDataWritten("session"));
    expect(year).toBeInTheDocument();
    expect(year).toHaveValue(2098);
    expect(requests()).toEqual([mine, teams, detail + own.id, mine]);

    act(() => setCurrentSessionId(next.id));
    expect(year).not.toBeInTheDocument();
    await screen.findByText("Revision 1");
    expect(requests().slice(4)).toEqual([mine, teams, detail + next.id]);
});

it("retries Staff Notes once, refreshes on each visit and closes notes if access is lost", async () => {
    const read = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(library);
    const requests = open("/staff-notes", { [mine]: read });
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await screen.findByLabelText("Note body");
    expect(requests()).toEqual([mine, mine, notes]);
    fireEvent.click(screen.getByRole("link", { name: "Manage Session" }));
    await screen.findByText("Revision 3");
    fireEvent.click(screen.getByRole("link", { name: "Notes" }));
    const body = await screen.findByLabelText("Note body");
    expect(requests().slice(3)).toEqual([mine, teams, detail + own.id, mine, notes]);
    read.mockResolvedValue({ sessions: [], centres: [] });
    await act(async () => notifySessionDataWritten("share"));
    expect(body).not.toBeInTheDocument();
    expect(screen.getByText("Choose a session on Home")).toBeVisible();
    expect(requests().slice(8)).toEqual([mine]);
});
