import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setStorageScope } from "../../../lib/storage/storageScope";
import DeviceExportPage from "./DeviceExport.component";

const mocks = vi.hoisted(() => ({
    auth: vi.fn(),
    session: vi.fn(),
    legacy: vi.fn(() => <p>Legacy screen</p>),
    rebuilt: vi.fn(() => <p>Private screen</p>),
}));
vi.mock("../../../app/providers/AuthContext", () => ({ useAuth: mocks.auth }));
vi.mock("../../../app/hooks/useCurrentSession", () => ({ useCurrentSession: mocks.session }));
vi.mock("./PrivateExport", () => ({ PrivateExport: mocks.rebuilt }));
vi.mock("./ExportSession/ExportSession.component", () => ({ ExportSession: mocks.legacy }));

const account = {
    loading: false, user: { id: "alice" }, isGuest: false,
    workflowCapabilities: { instructor: true, supervisor: false },
    capabilities: { accountId: "alice", emailConfirmed: true },
};

function serveVersion(version: string) {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", {
        headers: { "X-Data-Version": version },
    })));
}

beforeEach(() => {
    vi.clearAllMocks();
    setStorageScope("alice");
    serveVersion("2");
    mocks.auth.mockReturnValue(account);
    mocks.session.mockReturnValue({
        session: { id: "session" }, detail: { session: { id: "session" } }, sessionId: "session", access: { mode: "linked" },
    });
});
afterEach(() => vi.unstubAllGlobals());

it("keeps linked instructor reception private and unmounts on loss of authorization", async () => {
    const page = render(<DeviceExportPage />);
    await screen.findByText("Private screen");
    mocks.auth.mockReturnValue({ ...account, capabilities: undefined });
    page.rerender(<DeviceExportPage />);
    expect(screen.queryByText("Private screen")).toBeNull();
    expect(mocks.legacy).not.toHaveBeenCalled();
});

it.each([
    { capabilities: undefined, legacyAccount: true },
    { capabilities: { accountId: "other", emailConfirmed: true } },
    { capabilities: { accountId: "alice", emailConfirmed: false } },
    { workflowCapabilities: { instructor: false, supervisor: false } },
    { user: null, isGuest: true, capabilities: undefined },
])("blocks invalid rebuilt authorization %j", async changes => {
    if ("isGuest" in changes) setStorageScope("guest");
    mocks.auth.mockReturnValue({ ...account, ...changes });
    render(<DeviceExportPage />);
    await screen.findByRole("alert");
    expect(mocks.session).toHaveBeenLastCalledWith({ enabled: false });
    expect(mocks.legacy).not.toHaveBeenCalled();
    expect(mocks.rebuilt).not.toHaveBeenCalled();
});

it.each(["", "3", "1, 2", "2"])("never infers legacy from account type for version %j", async version => {
    serveVersion(version);
    mocks.auth.mockReturnValue({ ...account, capabilities: undefined, legacyAccount: true });
    mocks.session.mockReturnValue({
        session: { id: "session" }, sessionId: "session", access: { mode: "owner" },
    });
    render(<DeviceExportPage />);
    await screen.findByRole("alert");
    expect(mocks.legacy).not.toHaveBeenCalled();
    expect(mocks.rebuilt).not.toHaveBeenCalled();
});

it("does not export when the version request fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    render(<DeviceExportPage />);
    await screen.findByRole("alert");
    expect(mocks.legacy).not.toHaveBeenCalled();
    expect(mocks.rebuilt).not.toHaveBeenCalled();
});

it("rejects a legacy session when the server and account use rebuilt permissions", async () => {
    mocks.session.mockReturnValue({
        session: { id: "session" }, sessionId: "session", access: { mode: "owner" },
    });
    render(<DeviceExportPage />);
    await screen.findByRole("alert");
    expect(mocks.legacy).not.toHaveBeenCalled();
    expect(mocks.rebuilt).not.toHaveBeenCalled();
});
