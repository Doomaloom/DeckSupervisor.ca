import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SwimmingDashboard from "../../features/decksupervisor/Dashboard/SwimmingDashboard";
import { SessionPage } from "../../features/decksupervisor/Setup/SessionSetup";
import { notifySessionDataWritten } from "../../lib/sessionDataEvents";
import { setCurrentSessionId } from "../../lib/storage/sessionStorage";
import { SessionBoundary } from "../SessionBoundary";
import { auth, installFetch, mockedUseAuth, renderShell } from "./__fixtures__/layoutShell";

const workspace = vi.hoisted(() => ({
    accountId: "user-new-1", state: "unlocked", isLocked: false,
    listRosterHandles: vi.fn(), loadRoster: vi.fn(),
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

function open(path: string) {
    return renderShell(path, account, { children: (
        <SessionBoundary>
            <Routes>
                <Route path="/" element={<SwimmingDashboard userId={account.capabilities.accountId}
                    capabilities={account.capabilities} workflowCapabilities={account.workflowCapabilities} />} />
                <Route path="/session" element={<SessionPage guided={false} />} />
                <Route path="/setup" element={<SessionPage guided />} />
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

it("opens Home → overview → guided setup in one request and refreshes only setup on manual navigation", async () => {
    const row = { ...session, access: "responsible" };
    const { calls } = installFetch({ [mine]: { sessions: [row, { ...row, id: "other" }] }, [setup]: snapshot });
    open("/");
    fireEvent.click((await screen.findAllByRole("button", { name: /Open session/ }))[0]);
    await screen.findByRole("textbox", { name: "Instructor 1" });
    expect(screen.getByTestId("location")).toHaveTextContent("/setup");
    expect(calls.map(call => call.path)).toEqual([mine, setup]);

    fireEvent.click(screen.getByRole("link", { name: "Exit setup" }));
    await screen.findByRole("heading", { name: "Session overview" });
    expect(screen.getByLabelText("Current session")).toHaveTextContent(/Maple .* · own$/);
    fireEvent.click(screen.getByRole("link", { name: "Resume setup" }));
    await screen.findByRole("textbox", { name: "Instructor 1" });
    fireEvent.click(screen.getByRole("link", { name: "Go to Rosters" }));
    await screen.findByText("Rosters page");
    expect(calls.map(call => call.path)).toEqual([mine, setup, setup, setup]);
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

it("ignores a previous setup after switching the selected session", async () => {
    let finish!: (value: unknown) => void;
    const { calls, impl } = installFetch({
        [setup]: () => new Promise(resolve => { finish = resolve; }),
        "/api/sessions/new/setup": {
            ...snapshot, detail: { ...snapshot.detail, session: { ...session, id: "new" }, access: { mode: "linked" } },
        },
    });
    open("/setup");
    act(() => setCurrentSessionId("new"));
    await screen.findByText("Choose a session on Home");
    expect(impl.mock.calls[0][1]?.signal?.aborted).toBe(true);
    await act(async () => finish(snapshot));
    expect(workspace.listRosterHandles).not.toHaveBeenCalled();
    expect(calls.map(call => call.path)).toEqual([setup, "/api/sessions/new/setup?include=session"]);
});

it("stops showing the manual overview when the coverage in the setup response expires", async () => {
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

it("aborts a pending setup on lock and waits for this account's workspace before trying again", async () => {
    let finish!: (value: unknown) => void;
    const data = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
        .mockResolvedValue(snapshot);
    const { calls, impl } = installFetch({ [setup]: data });
    const view = open("/setup");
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
    await screen.findByRole("textbox", { name: "Instructor 1" });
    expect(calls.map(call => call.path)).toEqual([setup, setup]);
});
