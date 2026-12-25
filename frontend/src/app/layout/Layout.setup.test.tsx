import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { webcrypto } from "node:crypto";
import { Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SwimmingDashboard from "../../features/decksupervisor/Dashboard/SwimmingDashboard";
import { encryptHandoffPayload } from "../../features/decksupervisor/Rosters/HandoffPanel";
import SchematicPage from "../../features/decksupervisor/Schematic/Schematic.component";
import { SessionPage, SessionPrint } from "../../features/decksupervisor/Setup/SessionSetup";
import { notifySessionDataWritten } from "../../lib/sessionDataEvents";
import { getCurrentSessionId, setCurrentSessionId } from "../../lib/storage/sessionStorage";
import { SessionBoundary } from "../SessionBoundary";
import { auth, installFetch, mockedUseAuth, renderShell } from "./__fixtures__/layoutShell";

const workspace = vi.hoisted(() => ({
    accountId: "user-new-1", state: "unlocked", isLocked: false,
    listRosterHandles: vi.fn(), loadRoster: vi.fn(), putRoster: vi.fn(), onClear: () => () => {},
}));
vi.mock("../providers/PrivateWorkspaceContext", async original => ({
    ...await original<typeof import("../providers/PrivateWorkspaceContext")>(),
    usePrivateWorkspace: () => workspace,
}));
vi.mock("../providers/AuthContext", () => ({ useAuth: () => mockedUseAuth() }));

const account = {
    ...auth.unresolved(),
    capabilities: { accountId: "user-new-1", emailConfirmed: true, roles: [], designations: [], staffLinked: false },
    workflowCapabilities: { supervisor: true, instructor: false },
};
const session = {
    id: "own", centre_name: "Maple", weekday: 1, season: "Winter", year: 2099,
    start_date: "2099-01-05", end_date: "2099-03-02", start_time: "10:00", end_time: "11:00",
};
const snapshot = {
    detail: { session, instructors: [], classes: [], access: { mode: "responsible" } },
    record: null, progress: { step: null, acceptedRevision: null, dayOneStatus: "pending" },
};
const mine = "/api/sessions/mine";
const setup = "/api/sessions/own/setup?include=session";
const schematic = "/api/schematics/own";
const instructor = "11111111-1111-4111-8111-111111111111";
const classId = "22222222-2222-4222-8222-222222222222";
const board = {
    ...snapshot,
    detail: {
        ...snapshot.detail, session: { ...session, revision: 2 },
        instructors: [{ id: instructor, display_name: "Coach", active: true }],
        classes: [{ id: classId, code: "91001", level: "Swimmer 1", session_instructor_id: instructor,
            start_time: "10:00", end_time: "10:30", active: true }],
    },
    record: {
        session_id: session.id, revision: 4,
        data: { version: 1, cover: true, spaces: [], assignments: [
            { lane: 0, order: 0, classIds: [] },
            { lane: 1, order: 1, classIds: [classId], instructorId: instructor },
        ] },
    },
};

function open(path: string) {
    return renderShell(path, account, { children: (
        <SessionBoundary>
            <Routes>
                <Route path="/" element={<SwimmingDashboard userId={account.capabilities.accountId}
                    capabilities={account.capabilities} workflowCapabilities={account.workflowCapabilities} />} />
                <Route path="/manage-sessions" element={<p>Session editor</p>} />
                <Route path="/session" element={<SessionPage guided={false} />} />
                <Route path="/setup" element={<SessionPage guided />} />
                <Route path="/schematic" element={<SchematicPage />} />
                <Route path="/print" element={<SessionPrint />} />
                <Route path="/rosters" element={<p>Rosters page</p>} />
            </Routes>
        </SessionBoundary>
    ) });
}

beforeEach(() => {
    sessionStorage.clear();
    setCurrentSessionId("own");
    workspace.accountId = account.capabilities.accountId;
    workspace.state = "unlocked";
    workspace.isLocked = false;
    workspace.listRosterHandles.mockResolvedValue([{ workId: "own" }]);
    workspace.loadRoster.mockResolvedValue({ sessionId: "own", students: [] });
});
afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
});

it("opens incomplete sessions in guided setup and exits Add instructors to Manage Session", async () => {
    setCurrentSessionId("other");
    const row = { ...session, access: "responsible" };
    const { calls } = installFetch({ [mine]: { sessions: [{ ...row, id: "other", centre_name: "Oak" }, row] }, [setup]: snapshot });
    await act(async () => { open("/"); });
    const maple = screen.getByRole("button", { name: /Maple/ });
    await act(async () => { fireEvent.click(maple); });
    expect(getCurrentSessionId()).toBe(session.id);
    expect(screen.getByLabelText("Instructor 1")).toBeVisible();
    expect(screen.getByTestId("location")).toHaveTextContent("/setup");
    expect(calls.map(call => call.path)).toEqual([mine, setup]);

    fireEvent.click(screen.getByRole("link", { name: "Exit setup" }));
    await screen.findByText("Session editor");
    expect(screen.queryByLabelText("Current session")).toBeNull();
    expect(screen.queryByRole("link", { name: "Change session" })).toBeNull();
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "Manage Session" })).toHaveAttribute("aria-current", "page");
    expect(calls.map(call => call.path)).toEqual([mine, setup, mine]);
});

it("opens a completed session from Home in Manage Session", async () => {
    setCurrentSessionId("other");
    const row = { ...session, access: "responsible" };
    installFetch({ [mine]: { sessions: [{ ...row, id: "other", centre_name: "Oak" }, row] }, [setup]: board });
    open("/");
    fireEvent.click(await screen.findByRole("button", { name: /Maple/ }));
    await screen.findByText("Session editor");
    expect(getCurrentSessionId()).toBe("own");
    expect(screen.getByTestId("location")).toHaveTextContent("/manage-sessions");
    expect(screen.queryByRole("link", { name: "Exit setup" })).toBeNull();
});

it.each([
    { complete: false, path: "/setup", page: "Save Schedule" },
    { complete: true, path: "/manage-sessions", page: "Session editor" },
])("checks setup again after claiming a roster from Home and opens $path", async ({ complete, path, page }) => {
    vi.stubGlobal("crypto", webcrypto);
    const key = "a1".repeat(32);
    const ciphertext = await encryptHandoffPayload(key, "handoff", {
        version: 1, session_id: session.id,
        classes: [{ class_id: classId, code: "91001", level: "Swimmer 1", students: [] }],
    });
    const unfinished = { ...board, record: null };
    const read = vi.fn().mockResolvedValueOnce(complete ? unfinished : board)
        .mockResolvedValue(complete ? board : unfinished);
    installFetch({
        [mine]: { sessions: [{ ...session, access: "responsible" }] },
        [setup]: read,
        "/api/sessions/current/own": { ...board.detail, classes: [{ ...board.detail.classes[0], session_id: session.id }] },
        "/api/handoffs/claim": { handoff_id: "handoff", content_key: key },
        "/api/handoffs/handoff/content": { ciphertext },
    });
    workspace.listRosterHandles.mockResolvedValue([]);
    workspace.putRoster.mockImplementationOnce(async (workId, roster) => {
        workspace.listRosterHandles.mockResolvedValue([{ workId }]);
        workspace.loadRoster.mockResolvedValue(roster);
    });
    open("/");
    fireEvent.click(await screen.findByRole("button", { name: /Open session/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Claim a shared roster" }));
    fireEvent.change(await screen.findByLabelText("Handoff Reference Code"), { target: { value: "b2".repeat(32) } });
    fireEvent.click(screen.getByRole("button", { name: "Claim Handoff" }));
    await screen.findByText(page);
    expect(screen.getByTestId("location").textContent).toBe(path);
    expect(workspace.loadRoster).toHaveBeenCalledWith({ workId: classId });
    expect(read).toHaveBeenCalledTimes(2);
});

it("exits Build the schematic to the regular schematic without restarting setup", async () => {
    installFetch({ [setup]: { ...board, record: null } });
    open("/setup");
    await screen.findByText("Save Schedule");
    fireEvent.click(screen.getByRole("link", { name: "Exit setup" }));
    await screen.findByRole("link", { name: "Switch session on Home" });
    expect(screen.getByRole("link", { name: "Schematic" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("link", { name: "Exit setup" })).toBeNull();
});

it("returns from Print to the Past sessions list via Home", async () => {
    const archived = { ...session, archived_at: "2026-01-01" };
    const detail = { ...board.detail, session: archived };
    installFetch({
        [mine]: { sessions: [{ ...archived, access: "responsible" }] },
        [setup]: { detail, record: null, progress: null },
        "/api/sessions/current/own": { ...detail, print: { record: null, pending_updates: 0 },
            edits: { classes: [], enrolments: [] } },
    });
    open("/?past=1");
    fireEvent.click(await screen.findByRole("button", { name: /Maple/ }));
    fireEvent.click(await screen.findByRole("link", { name: "Print centre" }));
    await screen.findByText("All caught up. No reprints waiting.");
    fireEvent.click(screen.getByRole("link", { name: "Home" }));
    fireEvent.click(await screen.findByRole("link", { name: "Past sessions" }));
    expect(screen.getByTestId("location").textContent).toBe("/?past=1");
    expect(await screen.findByRole("button", { name: /Maple/ })).toHaveTextContent("Archived");
});

it("revalidates on retry and rejects a mismatched session before opening private records", async () => {
    const data = vi.fn().mockResolvedValueOnce({
        ...snapshot, detail: { ...snapshot.detail, session: { ...session, id: "other" } },
    }).mockResolvedValue(snapshot);
    const { calls } = installFetch({ [setup]: data });
    open("/setup");
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(workspace.listRosterHandles).not.toHaveBeenCalled();
    await screen.findByRole("textbox", { name: "Instructor 1" });
    expect(calls.map(call => call.path)).toEqual([setup, setup]);
});

it("drops the opening snapshot if the roster could not be read", async () => {
    workspace.listRosterHandles.mockRejectedValueOnce(new Error("unavailable"));
    const { calls } = installFetch({ [setup]: snapshot });
    open("/setup");
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await screen.findByRole("textbox", { name: "Instructor 1" });
    expect(calls.map(call => call.path)).toEqual([setup, setup]);
});

it("saves the names and opens the schematic with one request, without reloading Home", async () => {
    const save = "/api/sessions/own/instructors?setup=schematic";
    const { calls } = installFetch({
        [setup]: {
            ...board, record: null,
            detail: { ...board.detail, instructors: [{ id: instructor, display_name: "", active: true }] },
        },
        [save]: {
            instructors: board.detail.instructors, revision: 3,
            progress: { ...snapshot.progress, step: "schematic" },
        },
        [mine]: { sessions: [{ ...session, access: "responsible" }] },
    });
    open("/setup");
    const input = await screen.findByRole("textbox", { name: "Instructor 1" });
    fireEvent.change(input, { target: { value: "Coach" } });
    fireEvent.click(screen.getByText("Save and continue"));
    await screen.findByText("Save Schedule");
    expect(calls.map(call => call.path)).toEqual([setup, save]);
    expect(calls[1].body).toEqual({
        roster: [{ id: instructor, display_name: "Coach", position: 0 }], expected_revision: 2,
    });
    await act(async () => notifySessionDataWritten("session", { instructorSetupId: "another" }));
    expect(calls.map(call => call.path)).toEqual([setup, save, mine]);
});

it("keeps a draft through a session refresh and closes it on loss of access", async () => {
    const refresh = vi.fn().mockResolvedValueOnce({ sessions: [{ ...session, access: "responsible" }] })
        .mockResolvedValue({ sessions: [] });
    const { calls } = installFetch({ [setup]: snapshot, [mine]: refresh });
    open("/setup");
    const input = await screen.findByRole("textbox", { name: "Instructor 1" });
    fireEvent.change(input, { target: { value: "Draft" } });
    await act(async () => notifySessionDataWritten("session"));
    expect(input).toBeInTheDocument();
    expect(input).toHaveValue("Draft");
    await act(async () => notifySessionDataWritten("share"));
    expect(input).not.toBeInTheDocument();
    expect(screen.getByText("Choose a session on Home")).toBeVisible();
    expect(calls.map(call => call.path)).toEqual([setup, mine, mine]);
});

it("skips a superseded setup before sending any request for it", async () => {
    const { calls } = installFetch({
        "/api/sessions/new/setup": {
            ...snapshot, detail: { ...snapshot.detail, session: { ...session, id: "new" }, access: { mode: "linked" } },
        },
    });
    open("/setup");
    act(() => setCurrentSessionId("new"));
    await screen.findByText("Choose a session on Home");
    expect(calls.map(call => call.path)).toEqual(["/api/sessions/new/setup?include=session"]);
    expect(workspace.listRosterHandles).not.toHaveBeenCalled();
});

it("ignores a previous setup after switching the selected session", async () => {
    let finish!: (value: unknown) => void;
    const { calls, impl } = installFetch({
        [setup]: () => new Promise(resolve => { finish = resolve; }),
        "/api/sessions/new/setup": {
            ...snapshot, detail: { ...snapshot.detail, session: { ...session, id: "new" }, access: { mode: "linked" } },
        },
    });
    open("/setup");
    await waitFor(() => expect(calls.map(call => call.path)).toEqual([setup]));
    act(() => setCurrentSessionId("new"));
    await screen.findByText("Choose a session on Home");
    expect(impl.mock.calls[0][1]?.signal?.aborted).toBe(true);
    await act(async () => finish(snapshot));
    expect(workspace.listRosterHandles).not.toHaveBeenCalled();
    expect(calls.map(call => call.path)).toEqual([setup, "/api/sessions/new/setup?include=session"]);
});

it("stops showing the unavailable setup notice when the coverage in the setup response expires", async () => {
    vi.useFakeTimers();
    const access = { mode: "covering", linked: true, supervisorWindowEnd: new Date(Date.now() + 1000).toISOString() };
    const { calls } = installFetch({
        [setup]: { ...snapshot, detail: { ...snapshot.detail, access }, progress: null },
    });
    await act(async () => { open("/session?open=1"); });
    expect(screen.getByText("Setup is unavailable with your current access.")).toBeVisible();
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByText("Choose a session on Home")).toBeVisible();
    expect(calls.map(call => call.path)).toEqual([setup]);
});

it.each([{ mode: "linked" }, { mode: "oversight" }, { mode: "covering", supervisorWindowEnd: new Date(0).toISOString() }])(
    "does not open a private roster with %j in the setup response", async access => {
        const { calls } = installFetch({ [setup]: { ...snapshot, detail: { ...snapshot.detail, access } } });
        open("/session?open=1");
        await screen.findByText("Choose a session on Home");
        expect(workspace.listRosterHandles).not.toHaveBeenCalled();
        expect(calls.map(call => call.path)).toEqual([setup]);
    },
);

it.each(["/setup", "/schematic"])("aborts %s on lock and waits for this account's workspace before trying again", async path => {
    let finish!: (value: unknown) => void;
    const data = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
        .mockResolvedValue(snapshot);
    const { calls, impl } = installFetch({ [setup]: data });
    const view = open(path);
    await waitFor(() => expect(calls.map(call => call.path)).toEqual([setup]));
    const signal = impl.mock.calls[0][1]?.signal;
    workspace.isLocked = true;
    workspace.state = "locked";
    view.rerenderShell(account);
    expect(signal?.aborted).toBe(true);
    await act(async () => finish(snapshot));
    workspace.isLocked = false;
    workspace.state = "unlocked";
    workspace.accountId = "other";
    view.rerenderShell(account);
    expect(workspace.listRosterHandles).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
    workspace.accountId = account.capabilities.accountId;
    view.rerenderShell(account);
    if (path === "/setup") await screen.findByRole("textbox", { name: "Instructor 1" });
    else await screen.findByRole("button", { name: "Save Schedule" });
    expect(calls.map(call => call.path)).toEqual([setup, setup]);
});

it("opens Schematic in one request, keeps the leave guard and saves the loaded layout revision", async () => {
    const { calls } = installFetch({
        [setup]: board, [schematic]: { ...board.record, revision: 5 },
        [mine]: { sessions: [{ ...session, access: "responsible" }] },
    });
    open("/schematic");
    const course = await screen.findByText("91001");
    expect(course.closest("[data-schematic-column]")).toHaveAttribute("data-schematic-column", "1");
    expect(screen.getByRole("link", { name: "Switch session on Home" })).toBeVisible();
    expect(calls.map(call => call.path)).toEqual([setup]);
    fireEvent.click(screen.getByText("Add column"));
    const column = screen.getByLabelText("Delete empty column 3");
    await act(async () => notifySessionDataWritten("share"));
    expect(column).toBeVisible();
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Save Schedule" }));
    await screen.findByText("Schematic saved.");
    expect(calls.map(call => call.path)).toEqual([setup, mine, schematic]);
    expect(calls.at(-1)).toMatchObject({ method: "PUT", body: { expected_revision: 4, data: { cover: true } } });
});

it("takes a fresh snapshot for a manual Schematic visit and after a save conflict", async () => {
    const read = vi.fn().mockResolvedValueOnce({ ...board, record: null }).mockResolvedValue(board);
    const save = vi.fn().mockRejectedValueOnce({ status: 409 }).mockResolvedValue({ ...board.record, revision: 5 });
    const { calls } = installFetch({ [mine]: { sessions: [{ ...session, access: "responsible" }] }, [setup]: read, [schematic]: save });
    open("/rosters");
    fireEvent.click(await screen.findByRole("link", { name: "Schematic" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save Schedule" }));
    fireEvent.click(await screen.findByRole("button", { name: "Reload schematic" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save Schedule" }));
    await screen.findByText("Schematic saved.");
    expect(calls.map(call => call.path)).toEqual([mine, setup, schematic, setup, schematic]);
    expect(calls.filter(call => call.method === "PUT").map(call => call.body)).toMatchObject([
        { expected_revision: 0 }, { expected_revision: 4 },
    ]);
});

it.each(["covering", "archived"])("reads the separate layout when setup metadata is withheld (%s)", async mode => {
    const until = new Date(Date.now() + 60000).toISOString();
    const detail = mode === "covering" ? {
        ...board.detail, access: { mode, supervisorWindowEnd: until, windowEnd: until },
    } : { ...board.detail, session: { ...board.detail.session, archived_at: "2026-01-01" } };
    const { calls } = installFetch({ [setup]: { detail, record: null, progress: null }, [schematic]: board.record });
    open("/schematic");
    const course = await screen.findByText("91001");
    expect(course.closest("[data-schematic-column]")).toHaveAttribute("data-schematic-column", "1");
    expect(calls.map(call => call.path)).toEqual([setup, schematic]);
    if (mode === "covering") expect(screen.queryByRole("button", { name: "Save Schedule" })).toBeNull();
});

it("never edits a layout returned for another session and replaces it on manual retry", async () => {
    const read = vi.fn().mockResolvedValueOnce({ ...board, record: { ...board.record, session_id: "other" } })
        .mockResolvedValue(board);
    const { calls } = installFetch({ [setup]: read });
    open("/schematic");
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load schematic");
    expect(screen.queryByText("91001")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save Schedule" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reload schematic" }));
    await screen.findByText("91001");
    expect(calls.map(call => call.path)).toEqual([setup, setup]);
});
