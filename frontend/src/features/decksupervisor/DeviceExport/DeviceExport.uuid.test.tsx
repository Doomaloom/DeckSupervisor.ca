import { clearExportRegistries } from "./services/exportStorage";
vi.mock("../../../lib/api/useDataVersion", () => ({ useDataVersion: () => "legacy" }));
// UUID mirror tests for DeviceExport through a real Redux store (production store-gated path).
import { webcrypto } from "node:crypto";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAppStore } from "../../../app/store";
import type { SessionRecord } from "../../../app/hooks/useCurrentSession";
import { setCurrentSessionId } from "../../../lib/storage/sessionStorage";
import { setStorageScope } from "../../../lib/storage/storageScope";
import { authResolved, identityChanged } from "../../../state/actions";
import { resetSharedReads } from "../../../state/api/accounts/accountLoader";
import { sweepOnIdentityChange } from "../../../state/identityCleanup";
import { scopeSelectionsLoaded } from "../../../state/slices/selectionSlice";
import { classes, session as baseSession, students } from "../../../test/deviceExportFixtures";
import { installLocalStorage } from "../../../test/storage";
import DeviceExportPage from "./DeviceExport.component";
import { buildCourses, newRegistry } from "./services/exportPackage";
import { loadExportCourses } from "./services/loadExportCourses";
import { recoverRegistry, registerResults, assertRegisteredRoster } from "./services/resultRegistry";

const USER_A = "00000000-0000-4000-8000-00000000aaa1";
const USER_B = "00000000-0000-4000-8000-00000000bbb1";
const SESS_A = "00000000-0000-4000-8000-0000000000a1";
const SESS_B = "00000000-0000-4000-8000-0000000000b1";

const sessionA: SessionRecord = { ...baseSession, id: SESS_A };
const sessionB: SessionRecord = { ...baseSession, id: SESS_B };

const mocks = vi.hoisted(() => ({
    isGuest: false,
    user: { id: "00000000-0000-4000-8000-00000000aaa1" } as { id: string } | null,
    current: vi.fn(),
    download: vi.fn(),
    createShare: vi.fn(),
    heartbeatShare: vi.fn(),
    closeShare: vi.fn(),
    fetchPlans: vi.fn(),
}));

vi.mock("../../../app/hooks/useCurrentSession", () => ({ useCurrentSession: mocks.current }));
vi.mock("../../../app/providers/AuthContext", () => ({ useAuth: () => ({ isGuest: mocks.isGuest, legacyAccount: true, user: mocks.user }) }));
vi.mock("./services/loadExportCourses", () => ({ loadExportCourses: vi.fn() }));
vi.mock("./services/exportStorage", async (orig) => ({
    ...await orig<typeof import("./services/exportStorage")>(),
    downloadJSON: mocks.download,
}));
vi.mock("../../../lib/serverApi", async (orig) => ({
    ...await orig<typeof import("../../../lib/serverApi")>(),
    createDeviceShare: mocks.createShare,
    fetchDeviceLessonPlans: mocks.fetchPlans,
    heartbeatDeviceShare: mocks.heartbeatShare,
    closeDeviceShare: mocks.closeShare,
}));
vi.mock("./services/resultRegistry", () => ({
    recoverRegistry: vi.fn(),
    registerResults: vi.fn(),
    assertRegisteredRoster: vi.fn(),
}));

let store: ReturnType<typeof createAppStore>;

const renderWithStore = () =>
    render(
        <Provider store={store}>
            <MemoryRouter>
                <DeviceExportPage />
            </MemoryRouter>
        </Provider>,
    );

beforeEach(() => {
    clearExportRegistries();
    resetSharedReads();
    vi.stubGlobal("crypto", webcrypto);
    installLocalStorage();
    window.localStorage.clear();
    window.sessionStorage.clear();
    setStorageScope(USER_A);
    setCurrentSessionId(SESS_A);
    mocks.isGuest = false;
    mocks.user = { id: USER_A };
    mocks.current.mockReturnValue({ get access() { return { mode: mocks.isGuest ? "guest" : "owner" }; }, session: sessionA, sessionId: SESS_A, loading: false });
    vi.mocked(loadExportCourses).mockReset().mockResolvedValue(buildCourses(sessionA, classes, students));
    vi.mocked(recoverRegistry).mockReset().mockResolvedValue(newRegistry(SESS_A));
    vi.mocked(registerResults).mockReset().mockResolvedValue({} as never);
    vi.mocked(assertRegisteredRoster).mockReset().mockResolvedValue(undefined);
    mocks.download.mockReset();
    mocks.fetchPlans.mockReset().mockResolvedValue({ plans: [] });
    mocks.createShare.mockReset().mockResolvedValue({
        id: "share-uuid-1",
        hostToken: "host-tok-1",
        expiresAt: "2026-09-22T12:00:00Z",
        codes: [{ instructor: "Alex", code: "123456" }],
    });
    mocks.heartbeatShare.mockReset().mockResolvedValue({ expiresAt: "2026-09-22T12:01:00Z" });
    mocks.closeShare.mockReset().mockResolvedValue(undefined);

    store = createAppStore();
    store.dispatch(authResolved("authenticated"));
    store.dispatch(scopeSelectionsLoaded({ sessionId: SESS_A, teamId: "", termKey: "", day: "Fr" }));
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("DeviceExport UUID & store-gated path", () => {
    it("waits on unresolved store or mismatched store UUID before loading export courses", async () => {
        store = createAppStore();
        store.dispatch(scopeSelectionsLoaded({ sessionId: SESS_A, teamId: "", termKey: "", day: "Fr" }));
        renderWithStore();
        expect(screen.getByRole("status")).toHaveTextContent("Loading selected session");
        expect(loadExportCourses).not.toHaveBeenCalled();

        // Store points at SESS_B while facade still returns SESS_A -> keeps waiting
        act(() => {
            store.dispatch(authResolved("authenticated"));
            store.dispatch(scopeSelectionsLoaded({ sessionId: SESS_B, teamId: "", termKey: "", day: "Fr" }));
        });
        expect(loadExportCourses).not.toHaveBeenCalled();

        // Now store and facade agree on SESS_A (case-insensitively)
        act(() => {
            store.dispatch(scopeSelectionsLoaded({ sessionId: SESS_A.toUpperCase(), teamId: "", termKey: "", day: "Fr" }));
        });
        await screen.findByRole("option", { name: "Alex" });
        expect(loadExportCourses).toHaveBeenCalledWith(sessionA, false, { generation: 0, userId: USER_A });
    });

    it("binds share after assertRegisteredRoster + loadDeviceLessonPlans + registerResults, and closes active share immediately on identity change", async () => {
        const user = userEvent.setup();
        const view = renderWithStore();
        await screen.findByRole("option", { name: "Alex" });

        await user.click(screen.getByRole("button", { name: "Start Session and Create Codes" }));
        await screen.findByText("123456");
        expect(mocks.fetchPlans).toHaveBeenCalledWith(SESS_A);
        expect(registerResults).toHaveBeenCalled();
        expect(mocks.createShare).toHaveBeenCalledWith(expect.any(Array), SESS_A);

        // Identity changes from A -> B -> ExportSession unmounts via generation key and closes share
        act(() => {
            mocks.user = { id: USER_B };
            setStorageScope(USER_B);
            setCurrentSessionId(SESS_B);
            mocks.current.mockReturnValue({ get access() { return { mode: mocks.isGuest ? "guest" : "owner" }; }, session: sessionB, sessionId: SESS_B, loading: false });
            vi.mocked(loadExportCourses).mockResolvedValue([]);
            vi.mocked(recoverRegistry).mockResolvedValue(newRegistry(SESS_B));
            sweepOnIdentityChange();
            store.dispatch(identityChanged("authenticated"));
            store.dispatch(scopeSelectionsLoaded({ sessionId: SESS_B, teamId: "", termKey: "", day: "Fr" }));
        });
        view.rerender(
            <Provider store={store}>
                <MemoryRouter>
                    <DeviceExportPage />
                </MemoryRouter>
            </Provider>,
        );

        await waitFor(() => expect(mocks.closeShare).toHaveBeenCalledWith("share-uuid-1", "host-tok-1"));
        expect(screen.queryByText("123456")).not.toBeInTheDocument();
        await screen.findByText(/No classes are available/);
    });

    it("unmounts ExportSession and closes share on store generation increment even before scope/sessionId strings change", async () => {
        const user = userEvent.setup();
        renderWithStore();
        await screen.findByRole("option", { name: "Alex" });
        await user.click(screen.getByRole("button", { name: "Start Session and Create Codes" }));
        await screen.findByText("123456");

        // Store identity changes immediately while facade scope and sessionId haven't changed yet
        act(() => {
            store.dispatch(identityChanged("authenticated"));
            store.dispatch(scopeSelectionsLoaded({ sessionId: SESS_A, teamId: "", termKey: "", day: "Fr" }));
        });
        await waitFor(() => expect(mocks.closeShare).toHaveBeenCalledWith("share-uuid-1", "host-tok-1"));
        expect(screen.queryByText("123456")).not.toBeInTheDocument();
    });

    it("clears loading and suppresses error if an identity sweep hits while loadExportCourses is pending", async () => {
        let rejectLoad!: (err: unknown) => void;
        vi.mocked(loadExportCourses).mockImplementationOnce(
            () => new Promise((_, rej) => { rejectLoad = rej; }),
        );
        renderWithStore();
        await screen.findByRole("status");

        act(() => {
            sweepOnIdentityChange();
        });
        await act(async () => {
            rejectLoad(new Error("A private error"));
        });
        expect(screen.queryByRole("status")).not.toBeInTheDocument();
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("unmounting during pending loadExportCourses leaves no errors or state updates", async () => {
        let resolveLoad!: (v: ReturnType<typeof buildCourses>) => void;
        vi.mocked(loadExportCourses).mockImplementationOnce(
            () => new Promise((res) => { resolveLoad = res; }),
        );
        const view = renderWithStore();
        await screen.findByRole("status");
        view.unmount();
        await act(async () => {
            resolveLoad(buildCourses(sessionA, classes, students));
        });
        expect(recoverRegistry).not.toHaveBeenCalled();
    });
});
