import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setStorageScope } from "../../../lib/storage/storageScope";
import DeviceExportPage from "./DeviceExport.component";

const mocks = vi.hoisted(() => ({
    auth: vi.fn(),
    session: vi.fn(),
    workspace: vi.fn(),
    guest: vi.fn(() => <p>Guest download</p>),
    signedIn: vi.fn((_props: unknown) => <p>Private screen</p>),
}));
vi.mock("../../../app/providers/AuthContext", () => ({ useAuth: mocks.auth }));
vi.mock("../../../app/providers/PrivateWorkspaceContext", () => ({ usePrivateWorkspace: mocks.workspace }));
vi.mock("../../../app/hooks/useCurrentSession", () => ({ useCurrentSession: mocks.session }));
vi.mock("./SupervisorExport", () => ({ SupervisorExport: () => <p>Supervisor codes</p> }));
vi.mock("./PrivateExport", () => ({ PrivateExport: mocks.signedIn }));
vi.mock("./ExportSession/ExportSession.component", () => ({ GuestExport: mocks.guest }));

const account = {
    loading: false,
    user: { id: "alice" },
    isGuest: false,
    workflowCapabilities: { instructor: true, supervisor: false },
    capabilities: { accountId: "alice", emailConfirmed: true },
};
const workspace = { workspace: {}, isGuest: false, state: "unlocked", isLocked: false, accountId: "alice" };
const session = { id: "session" };
const current = (mode: string) => ({
    session,
    detail: { session, access: { mode } },
    sessionId: session.id,
    access: { mode },
});

beforeEach(() => {
    vi.clearAllMocks();
    setStorageScope("alice");
    vi.stubGlobal("fetch", vi.fn());
    mocks.auth.mockReturnValue(account);
    mocks.workspace.mockReturnValue(workspace);
    mocks.session.mockReturnValue(current("linked"));
});

afterEach(() => {
    expect(fetch).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
});

it.each(["linked", "covering", "responsible", "oversight"])(
    "keeps %s delivery private and unmounts on loss of access",
    (mode) => {
        mocks.session.mockReturnValue(current(mode));
        const page = render(<DeviceExportPage />);
        expect(screen.getByText("Private screen")).toBeVisible();
        mocks.auth.mockReturnValue({ ...account, capabilities: undefined });
        page.rerender(<DeviceExportPage />);
        expect(screen.queryByText("Private screen")).toBeNull();
        expect(mocks.guest).not.toHaveBeenCalled();
    },
);

it.each([
    { capabilities: undefined },
    { capabilities: { accountId: "other", emailConfirmed: true } },
    { capabilities: { accountId: "alice", emailConfirmed: false } },
    { workflowCapabilities: { instructor: false, supervisor: false } },
    { user: null, isGuest: false, capabilities: undefined },
    { user: null, isGuest: true },
    { isGuest: true, capabilities: undefined },
    { profileLoadFailed: true },
])("blocks unverifiable account state %j", (changes) => {
    if ("isGuest" in changes) setStorageScope("guest");
    mocks.auth.mockReturnValue({ ...account, ...changes });
    render(<DeviceExportPage />);
    expect(screen.getByRole("alert")).toBeVisible();
    expect(mocks.session).toHaveBeenCalledWith({ enabled: false });
    expect(mocks.guest).not.toHaveBeenCalled();
    expect(mocks.signedIn).not.toHaveBeenCalled();
});

it.each([
    { ...workspace, isLocked: true },
    { ...workspace, state: "preparing" },
    { ...workspace, workspace: null },
    { ...workspace, accountId: "bob" },
    { ...workspace, isGuest: true, accountId: null },
])("waits for a matching, unlocked workspace %j", (state) => {
    mocks.workspace.mockReturnValue(state);
    render(<DeviceExportPage />);
    expect(screen.getByRole("status")).toBeVisible();
    expect(mocks.session).toHaveBeenCalledWith({ enabled: false });
    expect(mocks.guest).not.toHaveBeenCalled();
    expect(mocks.signedIn).not.toHaveBeenCalled();
});

it.each([
    current("owner"),
    current("shared"),
    current("guest"),
    { ...current("linked"), detail: null },
    { ...current("linked"), detail: { session: { id: "other" }, access: { mode: "linked" } } },
    { ...current("linked"), detail: { session, access: { mode: "responsible" } } },
])("requires a verified session with current access %j", (state) => {
    mocks.session.mockReturnValue(state);
    render(<DeviceExportPage />);
    expect(screen.getByRole("alert")).toBeVisible();
    expect(mocks.guest).not.toHaveBeenCalled();
    expect(mocks.signedIn).not.toHaveBeenCalled();
});

it("requires guest auth, storage, workspace and session to agree before showing local controls", () => {
    mocks.auth.mockReturnValue({ user: null, loading: false, isGuest: true });
    const page = render(<DeviceExportPage />);
    expect(screen.queryByText("Guest download")).toBeNull();
    setStorageScope("guest");
    page.rerender(<DeviceExportPage />);
    expect(screen.queryByText("Guest download")).toBeNull();
    mocks.workspace.mockReturnValue({ ...workspace, accountId: null, isGuest: true });
    page.rerender(<DeviceExportPage />);
    expect(screen.queryByText("Guest download")).toBeNull();
    mocks.session.mockReturnValue({ ...current("guest"), detail: null });
    page.rerender(<DeviceExportPage />);
    expect(screen.getByText("Guest download")).toBeVisible();
    expect(mocks.signedIn).not.toHaveBeenCalled();
});

it("routes supervisors to automatic sharing and preserves dual-role teaching delivery", () => {
    mocks.auth.mockReturnValue({ ...account, workflowCapabilities: { instructor: true, supervisor: true } });
    mocks.session.mockReturnValue(current("responsible"));
    const page = render(<DeviceExportPage />);
    expect(screen.getByText("Supervisor codes")).toBeVisible();
    const teaching = current("oversight");
    mocks.session.mockReturnValue({ ...teaching, detail: { session, access: { mode: "oversight", linked: true } } });
    page.rerender(<DeviceExportPage />);
    expect(screen.getByText("Private screen")).toBeVisible();
});

it("explains supervisor coverage and limits a linked instructor to assigned teaching classes", () => {
    mocks.auth.mockReturnValue({ ...account, workflowCapabilities: { instructor: true, supervisor: true } });
    const access = { mode: "covering", supervisorWindowEnd: new Date(Date.now() + 60_000).toISOString() };
    const assigned = { id: "mine", assigned: true };
    const classes = [assigned, { id: "covered", supervisor_covered: true, assigned: false }];
    const covering = (linked: boolean) => ({
        ...current("covering"), detail: { session, access: { ...access, linked }, classes },
    });
    mocks.session.mockReturnValue(covering(false));
    const page = render(<DeviceExportPage />);
    expect(screen.getByRole("alert")).toHaveTextContent(/ask the session supervisor/i);
    expect(screen.queryByText("Supervisor codes")).toBeNull();
    expect(mocks.signedIn).not.toHaveBeenCalled();

    mocks.session.mockReturnValue(covering(true));
    page.rerender(<DeviceExportPage />);
    expect(screen.getByText("Private screen")).toBeVisible();
    expect(mocks.signedIn.mock.lastCall?.[0]).toMatchObject({ detail: { classes: [assigned] } });
});
