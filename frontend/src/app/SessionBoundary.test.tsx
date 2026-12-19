import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { notifySessionDataWritten } from "../lib/sessionDataEvents";
import { setCurrentSessionId } from "../lib/storage/sessionStorage";
import { SessionBoundary } from "./SessionBoundary";
import { NavigationSessionContext, useNavigationSessionState } from "./layout/useNavigationSession";

const mocks = vi.hoisted(() => ({
    mine: vi.fn(), auth: vi.fn(), instructor: vi.fn(), upload: vi.fn(),
    handles: vi.fn(), read: vi.fn(),
}));
vi.mock("./providers/AuthContext", () => ({ useAuth: mocks.auth }));
vi.mock("../lib/serverApi", () => ({ sessionsApi: { mine: mocks.mine } }));
vi.mock("../features/instructor/session/InstructorSessionContext", () => ({ useOptionalInstructorSession: mocks.instructor }));
vi.mock("./csv-import/CsvImportFlowContext", () => ({ useCsvImportFlow: () => ({ requestCsvFile: mocks.upload }) }));
vi.mock("./providers/PrivateWorkspaceContext", () => ({ usePrivateWorkspace: () => ({
    accountId: "a", isLocked: false, state: "unlocked", listRosterHandles: mocks.handles, loadRoster: mocks.read,
}) }));

function Page({ path }: { path: string }) {
    const navigation = useNavigationSessionState(!path.startsWith("/instructor"));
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
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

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
    expect(request.sessionId).toBe("teach");
    mocks.read.mockResolvedValue({ sessionId: "teach", students: [] });
    act(() => request.onImported());
    await screen.findByLabelText("Editor");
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

it("rejects expired instructor coverage before touching private data", () => {
    mocks.instructor.mockReturnValue({ sessionId: "teach", session: { id: "teach", windowEnd: new Date(0).toISOString() } });
    render(<Page path="/instructor/print" />);
    expect(screen.getByRole("link")).toHaveAttribute("href", "/");
    expect(mocks.handles).not.toHaveBeenCalled();
});

it("does not render the previous instructor session while a new link resolves", () => {
    mocks.instructor.mockReturnValue({ sessionId: "own", session: { id: "own" } });
    render(<Page path="/instructor/print?session=teach" />);
    expect(mocks.handles).not.toHaveBeenCalled();
});
