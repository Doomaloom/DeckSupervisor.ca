import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { webcrypto } from "node:crypto";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { getScopedKey } from "../../lib/storage/storageScope";
import { MemoryKeyProvider } from "../../platform/private-workspace";
import { createAccountBackend, PASSWORD } from "../../test/accountHarness";
import { session } from "../../test/deviceExportFixtures";
import { installLocalStorage } from "../../test/storage";
import { newRegistry } from "../../features/decksupervisor/DeviceExport/services/exportPackage";
import {
    loadRegistry,
    registryOwnerGuard,
    saveRegistry,
} from "../../features/decksupervisor/DeviceExport/services/exportStorage";
import { AuthProvider, useAuth } from "./AuthContext";
import { ExportRegistryLifecycle } from "./ExportRegistryLifecycle";
import { PrivateWorkspaceProvider, usePrivateWorkspace } from "./PrivateWorkspaceContext";

afterEach(() => vi.unstubAllGlobals());

it("discards in-memory IDs and recovery inputs on lock, account switch and sign-out", async () => {
    vi.stubGlobal("crypto", webcrypto);
    installLocalStorage();
    localStorage.clear();
    sessionStorage.clear();
    const alice = {
        id: "00000000-0000-4000-8000-000000000001",
        email: "alice@example.invalid",
        first: "Alice",
        last: "One",
        teamId: "",
        teamName: "",
        location: "",
        sessionId: session.id,
    };
    const bob = { ...alice, id: "00000000-0000-4000-8000-000000000002", email: "bob@example.invalid" };
    const backend = createAccountBackend([alice, bob]);
    backend.setServerUser(alice);
    localStorage.setItem(
        `cob:${alice.id}:rec-tablet-export:old-session`,
        JSON.stringify(newRegistry("old-session")),
    );
    const keys = new MemoryKeyProvider(Date.now, (bytes) => webcrypto.getRandomValues(bytes));
    let auth!: ReturnType<typeof useAuth>;
    let workspace!: ReturnType<typeof usePrivateWorkspace>;
    function Probe() {
        auth = useAuth();
        workspace = usePrivateWorkspace();
        return null;
    }
    render(
        <MemoryRouter>
            <AuthProvider>
                <PrivateWorkspaceProvider keyProvider={keys} persistence="memory" autoUnlock>
                    <Probe />
                    <ExportRegistryLifecycle />
                </PrivateWorkspaceProvider>
            </AuthProvider>
        </MemoryRouter>,
    );

    await screen.findByText("old-session");
    fireEvent.change(screen.getByLabelText(/Recovery passphrase/), { target: { value: "private phrase" } });
    const checkUnlocked = registryOwnerGuard();
    saveRegistry(newRegistry(session.id));
    expect(loadRegistry(session.id)).toBeTruthy();
    act(() => workspace.lockNow());
    expect(screen.queryByText("old-session")).toBeNull();
    expect(screen.queryByDisplayValue("private phrase")).toBeNull();
    expect(checkUnlocked).toThrow();
    expect(loadRegistry(session.id)).toBeNull();
    await act(async () => {
        await workspace.unlock();
    });
    expect(await screen.findByLabelText(/Recovery passphrase/)).toHaveValue("");

    // The historical copy must remain recoverable by its owner until a backup has been verified.
    fireEvent.change(screen.getByLabelText(/Recovery passphrase/), { target: { value: "recovery phrase" } });
    saveRegistry(newRegistry(session.id));
    const checkAlice = registryOwnerGuard();
    await act(async () => {
        await auth.signIn(bob.email, PASSWORD);
    });
    await waitFor(() => expect(workspace.accountId).toBe(bob.id));
    expect(screen.queryByText("old-session")).toBeNull();
    expect(screen.queryByDisplayValue("recovery phrase")).toBeNull();
    expect(checkAlice).toThrow();
    await waitFor(() => expect(workspace.state).toBe("unlocked"));
    const checkBob = registryOwnerGuard();
    saveRegistry(newRegistry(session.id));
    await act(async () => {
        await auth.signOut();
    });
    expect(checkBob).toThrow();
    expect(getScopedKey("test")).toBe("cob:guest:test");
    expect(screen.queryByLabelText(/Recovery passphrase/)).toBeNull();
    await act(async () => {
        await auth.signIn(bob.email, PASSWORD);
    });
    await waitFor(() => expect(workspace.accountId).toBe(bob.id));
    expect(loadRegistry(session.id)).toBeNull();
    await act(async () => {
        await auth.signIn(alice.email, PASSWORD);
    });
    await screen.findByText("old-session");
    expect(screen.getByLabelText(/Recovery passphrase/)).toHaveValue("");
    expect(loadRegistry(session.id)).toBeNull();
    expect(checkAlice).toThrow();
    await act(async () => {
        await auth.signOut();
    });
});
