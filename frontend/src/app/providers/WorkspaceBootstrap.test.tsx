import { StrictMode, type ReactNode } from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { handleRemoteSignOut } from "../../lib/auth/authClient";
import { FakePage } from "../../platform/private-workspace/testing/fakeBrowser";
import { FakeIndexedDbBackend } from "../../platform/private-workspace/testing/fakeIndexedDb";
import { ACCOUNT_A, ACCOUNT_B, nodeCrypto } from "../../platform/private-workspace/testing/harness";
import { AuthProvider, useAuth } from "./AuthContext";
import { PrivateWorkspaceProvider, usePrivateWorkspace } from "./PrivateWorkspaceContext";

afterEach(() => {
    cleanup();
    handleRemoteSignOut();
    vi.unstubAllGlobals();
});

const user = { id: ACCOUNT_A, email: "user@example.invalid" };
const account = {
    profile: { ...user, first_name: "Test", last_name: "User" },
    capabilities: { accountId: ACCOUNT_A, emailConfirmed: true, roles: [], designations: [], staffLinked:false },
};

function mount(options: { storage?: Promise<void>; online?: boolean; load?: () => Promise<Response> } = {}) {
    const idb = new FakeIndexedDbBackend();
    idb.openGate = options.storage ?? null;
    const page = new FakePage();
    page.online = options.online !== false;
    const env = { page, crypto: nodeCrypto, indexedDB: idb.factory(), createChannel: null, locks: null };
    const read = vi.fn(options.load ?? (async () => Response.json(account)));
    const requests: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
        requests.push(url);
        if (url === "/api/account/bootstrap?include=home") return Response.json({ session: { user } });
        if (url === "/api/auth/session") return Response.json({ session: { user } });
        if (url === "/api/account?include=home" || url === "/api/account") return read();
        throw new Error("Unexpected request " + url);
    });
    const view = renderHook(() => ({ auth: useAuth(), local: usePrivateWorkspace() }), {
        wrapper: ({ children }: { children: ReactNode }) =>
            <StrictMode><AuthProvider initialPage="home"><PrivateWorkspaceProvider env={env}>{children}</PrivateWorkspaceProvider></AuthProvider></StrictMode>,
    });
    return { ...view, page, read, requests };
}

it("verifies the initial account once even with slow local storage and checks again on every manual unlock", async () => {
    let ready!: () => void;
    const storage = new Promise<void>(resolve => { ready = resolve; });
    const { result, read, requests } = mount({ storage });
    await waitFor(() => expect(result.current.auth.profile?.id).toBe(ACCOUNT_A));
    expect(result.current.local.isLocked).toBe(true);
    ready();
    await waitFor(() => expect(result.current.local.state).toBe("unlocked"));
    expect(result.current.local.accountId).toBe(ACCOUNT_A);
    expect(read).toHaveBeenCalledTimes(1);
    act(() => result.current.local.lockNow());
    await act(async () => { await result.current.local.unlock(); });
    expect(read).toHaveBeenCalledTimes(2);
    expect(requests).toEqual(["/api/account/bootstrap?include=home", "/api/account?include=home", "/api/account"]);
});

it("keeps a mismatched profile locked and does not reuse that result on retry", async () => {
    const { result, read } = mount({ load: async () => Response.json({ profile: { ...account.profile, id: ACCOUNT_B } }) });
    await waitFor(() => expect(result.current.local.accountId).toBe(ACCOUNT_A));
    await waitFor(() => expect(result.current.local.state).toBe("locked"));
    expect(read).toHaveBeenCalledTimes(1);
    read.mockResolvedValueOnce(Response.json(account));
    await act(async () => { await result.current.local.unlock(); });
    expect(read).toHaveBeenCalledTimes(2);
    expect(result.current.local.state).toBe("unlocked");
});

it("requires a fresh check after an offline startup", async () => {
    const { page, read, result } = mount({ online: false });
    await waitFor(() => expect(result.current.local.accountId).toBe(ACCOUNT_A));
    await waitFor(() => expect(result.current.local.state).toBe("locked"));
    expect(read).toHaveBeenCalledTimes(1);
    page.online = true;
    await act(async () => { await result.current.local.unlock(); });
    expect(read).toHaveBeenCalledTimes(2);
});

it("drops late account verification on a remote sign-out", async () => {
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const { read, result } = mount({ load: async () => { await pending; return Response.json(account); } });
    await waitFor(() => expect(result.current.local.accountId).toBe(ACCOUNT_A));
    act(handleRemoteSignOut);
    await act(async () => { release(); await pending; });
    await waitFor(() => expect(result.current.local.isGuest).toBe(true));
    expect(result.current.auth.profile).toBeNull();
    expect(result.current.local.accountId).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
});
