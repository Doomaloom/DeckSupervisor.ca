import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { webcrypto } from "node:crypto";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { setCurrentSessionId } from "../../lib/storage/sessionStorage";
import { getScopedKey } from "../../lib/storage/storageScope";
import { MemoryKeyProvider } from "../../platform/private-workspace";
import { createAccountBackend, PASSWORD } from "../../test/accountHarness";
import { classes, session, students } from "../../test/deviceExportFixtures";
import { installLocalStorage } from "../../test/storage";
import DeviceExportPage from "../../features/decksupervisor/DeviceExport/DeviceExport.component";
import { buildCourses, newRegistry } from "../../features/decksupervisor/DeviceExport/services/exportPackage";
import { loadRegistry, registryOwnerGuard, saveRegistry } from "../../features/decksupervisor/DeviceExport/services/exportStorage";
import { AuthProvider, useAuth } from "./AuthContext";
import { ExportRegistryLifecycle } from "./ExportRegistryLifecycle";
import { PrivateWorkspaceProvider, usePrivateWorkspace } from "./PrivateWorkspaceContext";

vi.mock("../hooks/useCurrentSession", () => ({
    useCurrentSession: () => ({ session, sessionId: session.id, access: { mode: "owner" } }),
}));
vi.mock("../../features/decksupervisor/DeviceExport/services/loadExportCourses", () => ({
    loadExportCourses: async () => buildCourses(session, classes, students),
}));
vi.mock("../../features/decksupervisor/DeviceExport/services/resultRegistry", () => ({
    recoverRegistry: async () => newRegistry(session.id),
}));

afterEach(() => vi.unstubAllGlobals());

it("discards IDs, drafts and backup inputs on lock, account switch and sign-out", async () => {
    vi.stubGlobal("crypto", webcrypto);
    installLocalStorage();
    localStorage.clear();
    sessionStorage.clear();
    const alice = {
        id: "00000000-0000-4000-8000-000000000001", email: "alice@example.invalid",
        first: "Alice", last: "One", teamId: "", teamName: "", location: "", sessionId: session.id,
    };
    const bob = { ...alice, id: "00000000-0000-4000-8000-000000000002", email: "bob@example.invalid" };
    const backend = createAccountBackend([alice, bob]);
    backend.setServerUser(alice);
    localStorage.setItem(`cob:${alice.id}:rec-tablet-export:old-session`, JSON.stringify(newRegistry("old-session")));
    const keys = new MemoryKeyProvider(Date.now, bytes => webcrypto.getRandomValues(bytes));
    let auth!: ReturnType<typeof useAuth>;
    let workspace!: ReturnType<typeof usePrivateWorkspace>;
    function Probe() {
        auth = useAuth();
        workspace = usePrivateWorkspace();
        return null;
    }
    render(<MemoryRouter><AuthProvider>
        <PrivateWorkspaceProvider keyProvider={keys} persistence="memory" autoUnlock>
            <Probe />
            <ExportRegistryLifecycle />
            <DeviceExportPage />
        </PrivateWorkspaceProvider>
    </AuthProvider></MemoryRouter>);

    await screen.findByText("old-session");
    act(() => setCurrentSessionId(session.id));
    fireEvent.change(await screen.findByRole("combobox"), { target: { value: "Alex" } });
    fireEvent.change(screen.getByLabelText("Lesson dates for 004201"), { target: { value: "2026-10-14" } });
    fireEvent.change(screen.getByLabelText(/Backup passphrase/), { target: { value: "private phrase" } });
    saveRegistry(newRegistry(session.id));
    act(() => workspace.lockNow());
    expect(screen.queryByText("old-session")).toBeNull();
    expect(screen.queryByDisplayValue("private phrase")).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(loadRegistry(session.id)).toBeNull();
    await act(async () => { await workspace.unlock(); });
    expect(await screen.findByLabelText(/Backup passphrase/)).toHaveValue("");
    fireEvent.change(await screen.findByRole("combobox"), { target: { value: "Alex" } });
    expect(screen.getByLabelText("Lesson dates for 004201")).not.toHaveValue("2026-10-14");

    const checkAlice = registryOwnerGuard();
    await act(async () => { await auth.signIn(bob.email, PASSWORD); });
    await waitFor(() => expect(workspace.accountId).toBe(bob.id));
    expect(screen.queryByText("old-session")).toBeNull();
    expect(checkAlice).toThrow();
    await waitFor(() => expect(workspace.state).toBe("unlocked"));
    const checkBob = registryOwnerGuard();
    saveRegistry(newRegistry(session.id));
    await act(async () => { await auth.signOut(); });
    expect(checkBob).toThrow();
    expect(getScopedKey("test")).toBe("cob:guest:test");
    expect(screen.queryByRole("combobox")).toBeNull();
    await act(async () => { await auth.signIn(bob.email, PASSWORD); });
    await waitFor(() => expect(workspace.accountId).toBe(bob.id));
    expect(loadRegistry(session.id)).toBeNull();
    await act(async () => { await auth.signOut(); });
});
