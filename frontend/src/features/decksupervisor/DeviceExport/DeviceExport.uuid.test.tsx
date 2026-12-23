import { clearExportRegistries } from "./services/exportStorage";
// UUID mirror tests for DeviceExport through a real Redux store (production store-gated path).
import { webcrypto } from "node:crypto";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { act, fireEvent, render, screen } from "@testing-library/react";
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
import { buildCourses } from "./services/exportPackage";
import { loadExportCourses } from "./services/loadExportCourses";
const SESS_A = "00000000-0000-4000-8000-0000000000a1";
const SESS_B = "00000000-0000-4000-8000-0000000000b1";

const sessionA: SessionRecord = { ...baseSession, id: SESS_A };

const mocks = vi.hoisted(() => ({
    current: vi.fn(),
    download: vi.fn(),
    workspace: {
        workspace: {},
        accountId: null,
        state: "unlocked",
        isGuest: true,
        isLocked: false,
        onClear: () => () => {},
    },
}));
vi.mock("../../../app/hooks/useCurrentSession", () => ({ useCurrentSession: mocks.current }));
vi.mock("../../../app/providers/AuthContext", () => ({ useAuth: () => ({ isGuest: true, user: null }) }));
vi.mock("../../../app/providers/PrivateWorkspaceContext", () => ({
    usePrivateWorkspace: () => mocks.workspace,
}));
vi.mock("./services/loadExportCourses", () => ({ loadExportCourses: vi.fn() }));
vi.mock("./services/exportStorage", async (orig) => ({
    ...(await orig<typeof import("./services/exportStorage")>()),
    downloadJSON: mocks.download,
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
    setStorageScope("guest");
    setCurrentSessionId(SESS_A);
    vi.stubGlobal("fetch", vi.fn());
    mocks.current.mockReturnValue({
        access: { mode: "guest" },
        session: sessionA,
        sessionId: SESS_A,
        loading: false,
    });
    vi.mocked(loadExportCourses)
        .mockReset()
        .mockResolvedValue(buildCourses(sessionA, classes, students));
    mocks.download.mockReset();
    store = createAppStore();
    store.dispatch(authResolved("guest"));
    store.dispatch(scopeSelectionsLoaded({ sessionId: SESS_A, teamId: "", termKey: "", day: "Fr" }));
});

afterEach(() => {
    expect(fetch).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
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
            store.dispatch(authResolved("guest"));
            store.dispatch(scopeSelectionsLoaded({ sessionId: SESS_B, teamId: "", termKey: "", day: "Fr" }));
        });
        expect(loadExportCourses).not.toHaveBeenCalled();

        // Now store and facade agree on SESS_A (case-insensitively)
        act(() => {
            store.dispatch(
                scopeSelectionsLoaded({
                    sessionId: SESS_A.toUpperCase(),
                    teamId: "",
                    termKey: "",
                    day: "Fr",
                }),
            );
        });
        await screen.findByRole("option", { name: "Alex" });
        expect(loadExportCourses).toHaveBeenCalledWith(sessionA);
    });

    it("drops guest names and passphrases before an account switches the storage scope", async () => {
        renderWithStore();
        await screen.findByRole("option", { name: "Alex" });
        fireEvent.change(screen.getByLabelText(/Backup passphrase/), {
            target: { value: "guest passphrase" },
        });
        act(() => {
            sweepOnIdentityChange();
            store.dispatch(identityChanged("authenticated"));
            store.dispatch(scopeSelectionsLoaded({ sessionId: SESS_A, teamId: "", termKey: "", day: "Fr" }));
        });
        expect(screen.queryByRole("option", { name: "Alex" })).toBeNull();
        expect(screen.queryByDisplayValue("guest passphrase")).toBeNull();
        expect(mocks.download).not.toHaveBeenCalled();
    });

    it("resets the guest form on a generation change for the same session ID", async () => {
        renderWithStore();
        await screen.findByRole("option", { name: "Alex" });
        fireEvent.change(screen.getByLabelText(/Backup passphrase/), {
            target: { value: "guest passphrase" },
        });
        act(() => {
            store.dispatch(identityChanged("guest"));
            store.dispatch(scopeSelectionsLoaded({ sessionId: SESS_A, teamId: "", termKey: "", day: "Fr" }));
        });
        await screen.findByRole("option", { name: "Alex" });
        expect(screen.getByLabelText(/Backup passphrase/)).toHaveValue("");
        expect(loadExportCourses).toHaveBeenCalledTimes(2);
    });

    it("clears loading and suppresses error if an identity sweep hits while loadExportCourses is pending", async () => {
        let rejectLoad!: (err: unknown) => void;
        vi.mocked(loadExportCourses).mockImplementationOnce(
            () =>
                new Promise((_, rej) => {
                    rejectLoad = rej;
                }),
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
            () =>
                new Promise((res) => {
                    resolveLoad = res;
                }),
        );
        const view = renderWithStore();
        await screen.findByRole("status");
        view.unmount();
        await act(async () => {
            resolveLoad(buildCourses(sessionA, classes, students));
        });
        expect(mocks.download).not.toHaveBeenCalled();
    });
});
