import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useContext } from "react";
import { ClassCountsContext } from "../shared/rosters/classCounts";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { notifySessionDataWritten } from "../lib/sessionDataEvents";
import { setCurrentSessionId } from "../lib/storage/sessionStorage";
import { beginRosterImport } from "../shared/rosters/privateRoster";
import { SessionBoundary } from "./SessionBoundary";
import { NavigationSessionContext, useNavigationSessionState } from "./layout/useNavigationSession";

const mocks = vi.hoisted(() => ({
    mine: vi.fn(), auth: vi.fn(), instructor: vi.fn(), upload: vi.fn(),
    workspace: { subscribe: vi.fn() }, sessionForClass: vi.fn(),
    handles: vi.fn(), read: vi.fn(), classes: vi.fn(), current: vi.fn(), claim: vi.fn(),
}));
vi.mock("./providers/AuthContext", () => ({ useAuth: mocks.auth }));
vi.mock("../lib/serverApi", () => ({ sessionsApi: { mine: mocks.mine, current: mocks.current }, fetchInstructorClasses: mocks.classes }));
vi.mock("../features/instructor/session/InstructorSessionContext", () => ({ useOptionalInstructorSession: mocks.instructor }));
vi.mock("../features/decksupervisor/Rosters/HandoffPanel", () => ({ default: (props: { onClaimedRoster: () => void }) => {
    mocks.claim(props);
    return <button onClick={props.onClaimedRoster}>Claim Handoff</button>;
} }));
vi.mock("./csv-import/CsvImportFlowContext", () => ({ useCsvImportFlow: () => ({ requestCsvFile: mocks.upload }) }));
vi.mock("./providers/PrivateWorkspaceContext", () => ({ workspaceSessionForClass: mocks.sessionForClass, usePrivateWorkspace: () => ({
    accountId: "a", workspace: mocks.workspace, isLocked: false, state: "unlocked", listRosterHandles: mocks.handles, loadRoster: mocks.read,
}) }));

function Page({ path }: { path: string }) {
    const navigation = useNavigationSessionState(true, mocks.instructor()?.sessionId);
    return <MemoryRouter initialEntries={[path]}>
        <NavigationSessionContext.Provider value={navigation}>
            <SessionBoundary><input aria-label="Editor" /></SessionBoundary>
        </NavigationSessionContext.Provider>
    </MemoryRouter>;
}

const account = { user: { id: "a" }, capabilities: { accountId: "a" },
    workflowCapabilities: { instructor: true, supervisor: true } };
beforeEach(() => {
    setCurrentSessionId("own");
    mocks.auth.mockReturnValue(account);
    mocks.mine.mockResolvedValue({ sessions: [
        { id: "own", access: "responsible" }, { id: "teach", access: "linked" },
    ] });
    mocks.handles.mockResolvedValue([{ workId: "own" }]);
    mocks.read.mockResolvedValue({ sessionId: "own", students: [] });
    mocks.instructor.mockReturnValue(null);
    mocks.classes.mockResolvedValue({ classes: [] });
    mocks.current.mockResolvedValue({ session: { id: "own" }, access: { mode: "responsible" }, classes: [] });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("keeps the editor closed while the signed-in account is missing permissions", () => {
    mocks.auth.mockReturnValue({ ...account, capabilities: undefined });
    render(<Page path="/rosters" />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading account");
    expect(screen.queryByLabelText("Editor")).toBeNull();
    expect(mocks.read).not.toHaveBeenCalled();
});

it.each(["Supervisor", "Instructor"] as const)("checks a %s session before returning to Rosters after sign-in", async role => {
    render(<MemoryRouter initialEntries={[{ pathname: "/rosters", state: { afterSignIn: true } }]}>
        <NavigationSessionContext.Provider value={{ loading: false, session: { id: "own", label: "Pool", role } }}>
            <Routes>
                <Route path="/" element={<p>Home</p>} />
                <Route path="/rosters" element={<SessionBoundary><p>Rosters</p></SessionBoundary>} />
            </Routes>
        </NavigationSessionContext.Provider>
    </MemoryRouter>);
    expect(await screen.findByText(role === "Supervisor" ? "Rosters" : "Home")).toBeVisible();
    expect(mocks.read).toHaveBeenCalledTimes(role === "Supervisor" ? 1 : 0);
});

it("rejects supervisor tools after switching to a taught session, including encoded paths", async () => {
    render(<Page path="/%52OSTERS/" />);
    await screen.findByLabelText("Editor");
    act(() => setCurrentSessionId("teach"));
    expect(screen.queryByLabelText("Editor")).toBeNull();
    expect(screen.getByRole("link")).toHaveAttribute("href", "/");
    expect(mocks.read).toHaveBeenCalledTimes(1);
});

it.each(["/device-exports", "/instructor/my-classes?session=teach"])("requires the exact roster on %s", async path => {
    if (path === "/device-exports") setCurrentSessionId("teach");
    else mocks.instructor.mockReturnValue({ sessionId: "teach", session: { id: "teach" } });
    render(<Page path={path} />);
    fireEvent.click(await screen.findByRole("button", { name: "Upload CSV" }));
    const request = mocks.upload.mock.lastCall![0];
    expect(request).toMatchObject({ sessionId: "teach", expectedRole: "Instructor" });
    mocks.read.mockResolvedValue({ sessionId: "teach", students: [] });
    act(() => request.onImported());
    await screen.findByLabelText("Editor");
});

it.each(["own", "assigned-class"])("keeps unrelated drafts and rechecks the roster when %s expires", async workId => {
    mocks.read.mockResolvedValue({ sessionId: "own", students: [], loadedClassIds: ["assigned-class"] });
    render(<Page path="/session-planning" />);
    const editor = await screen.findByLabelText("Editor");
    fireEvent.change(editor, { target: { value: "Draft" } });
    const notify = mocks.workspace.subscribe.mock.lastCall![0];
    act(() => notify({ type: "roster-expired", workIds: ["other"] }));
    expect(screen.getByLabelText("Editor")).toHaveValue("Draft");
    mocks.handles.mockResolvedValue([]);
    act(() => notify({ type: "roster-expired", workIds: [workId] }));
    expect(editor).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Upload CSV" })).toBeVisible();
});

it("drops an expired class claimed after opening Rosters and retains the original session roster", async () => {
    render(<Page path="/rosters" />);
    const editor = await screen.findByLabelText("Editor");
    mocks.sessionForClass.mockImplementationOnce(id => id === "new-class" ? "own" : undefined);
    const notify = mocks.workspace.subscribe.mock.lastCall![0];
    act(() => notify({ type: "roster-expired", workIds: ["new-class"] }));
    expect(editor).not.toBeInTheDocument();
    await screen.findByLabelText("Editor");
    expect(mocks.read).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: "Upload CSV" })).toBeNull();
});

it("keeps the editor through a write but drops it on an account change", async () => {
    const page = render(<Page path="/session-planning?popout=1" />);
    const editor = await screen.findByLabelText("Editor");
    act(() => notifySessionDataWritten("session"));
    await waitFor(() => expect(mocks.mine).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText("Editor")).toBe(editor);
    mocks.auth.mockReturnValue({ ...account, user: { id: "b" } });
    page.rerender(<Page path="/session-planning?popout=1" />);
    expect(screen.queryByLabelText("Editor")).toBeNull();
});

it("rejects expired instructor coverage before touching private data", async () => {
    mocks.instructor.mockReturnValue({ sessionId: "teach", session: { id: "teach", windowEnd: new Date(0).toISOString() } });
    render(<Page path="/instructor/print" />);
    expect(await screen.findByRole("link")).toHaveAttribute("href", "/");
    expect(mocks.handles).not.toHaveBeenCalled();
});

it("does not render the previous instructor session while a new link resolves", async () => {
    mocks.instructor.mockReturnValue({ sessionId: "own", session: { id: "own" } });
    render(<Page path="/instructor/print?session=teach" />);
    await screen.findByRole("link");
    expect(mocks.handles).not.toHaveBeenCalled();
});

it("verifies conflicting roles before offering instructor tools and recovers from discovery failure", async () => {
    mocks.instructor.mockReturnValue({ sessionId: "own", session: { id: "own" } });
    mocks.mine.mockRejectedValueOnce(new Error("offline"));
    render(<Page path="/instructor/attendance" />);
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await screen.findByText("Choose a session on Home");
    expect(mocks.handles).not.toHaveBeenCalled();
    expect(screen.queryByText("Upload CSV")).toBeNull();
});

it.each(["/manage-sessions", "/staff-notes"])("keeps oversight access to %s separate from private tools", async path => {
    mocks.mine.mockResolvedValue({ sessions: [{ id: "own", access: "oversight" }] });
    render(<Page path={path} />);
    await screen.findByLabelText("Editor");
    expect(mocks.handles).not.toHaveBeenCalled();
});

it("keeps private tools out of oversight", async () => {
    mocks.mine.mockResolvedValue({ sessions: [{ id: "own", access: "oversight" }] });
    render(<Page path="/rosters" />);
    await screen.findByText("Choose a session on Home");
    expect(mocks.handles).not.toHaveBeenCalled();
});

it("limits a recipient to their classes and checks the roster again after claiming", async () => {
    mocks.instructor.mockReturnValue({ sessionId: "teach", session: { id: "teach" } });
    mocks.mine.mockResolvedValue({ sessions: [{ id: "teach", access: "oversight", linked: true }] });
    mocks.classes.mockResolvedValue({ classes: [{ id: "a", session_id: "teach" }, { id: "b", session_id: "other" }] });
    render(<Page path="/instructor/my-classes?session=teach" />);
    const claim = await screen.findByRole("button", { name: "Claim Handoff" });
    expect(mocks.claim.mock.lastCall![0]).toMatchObject({ sessionId: "teach", claimOnly: true, allowedClassIds: ["a"] });
    mocks.read.mockResolvedValue({ sessionId: "teach", classes: [{ class_id: "a", students: [] }] });
    fireEvent.click(claim);
    await screen.findByLabelText("Editor");
    expect(mocks.handles).toHaveBeenCalledTimes(2);
});

it.each([true, false])("preserves access to archived data when available (%s) and suppresses impossible imports", async available => {
    mocks.mine.mockResolvedValue({ sessions: [{ id: "own", access: "responsible", archived_at: "2025-01-01" }] });
    if (!available) mocks.handles.mockResolvedValue([]);
    render(<Page path="/session" />);
    if (available) await screen.findByLabelText("Editor");
    else await screen.findByText(/This session is archived/);
    expect(screen.queryByText("Upload CSV")).toBeNull();
    expect(mocks.current).not.toHaveBeenCalled();
});

it("closes a loaded editor after an interrupted import and requests the same supervisor role", async () => {
    render(<Page path="/session" />);
    await screen.findByLabelText("Editor");
    const partial = beginRosterImport("own");
    try {
        act(() => partial.fail());
        fireEvent.click(await screen.findByRole("button", { name: "Upload CSV" }));
        expect(screen.queryByLabelText("Editor")).toBeNull();
        expect(mocks.current).not.toHaveBeenCalled();
        expect(screen.getByText(/last import was interrupted/)).toBeVisible();
        expect(mocks.upload.mock.lastCall![0]).toMatchObject({ sessionId: "own", expectedRole: "Supervisor" });
    } finally {
        partial.finish();
    }
});

it.each(["/schematic", "/setup"])("refreshes anonymous counts on entering %s in the same session", async destination => {
    function Counts() {
        const counts = useContext(ClassCountsContext);
        return <Link to={destination}>{JSON.stringify([...counts])}</Link>;
    }
    function Scope() {
        const navigation = useNavigationSessionState(true);
        return <NavigationSessionContext.Provider value={navigation}>
            <SessionBoundary><Counts /></SessionBoundary>
        </NavigationSessionContext.Provider>;
    }
    render(<MemoryRouter initialEntries={["/rosters"]}><Scope /></MemoryRouter>);
    const link = await screen.findByRole("link", { name: "[]" });
    mocks.read.mockResolvedValue({ sessionId: "own", students: [
        { class_id: "class-a", name: "Private Name" }, { class_id: "class-a", waitlist: true },
    ] });
    fireEvent.click(link);
    await screen.findByRole("link", { name: '[["class-a",1]]' });
    expect(mocks.handles).toHaveBeenCalledTimes(2);
    expect(mocks.mine).toHaveBeenCalledTimes(1);
});
