import { getStoredItem, setStoredItem } from "../../lib/storage/browserStorage";
import { act, renderHook, screen, waitFor } from "@testing-library/react";
import { webcrypto } from "node:crypto";
import type React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchAccountData, workspaceKeysApi } from "../../lib/serverApi";
import { getCurrentSession, bootstrapAuthSession, signInWithPassword, signOut } from "../../lib/auth/authClient";
import { FakeBroadcastHub, FakePage } from "../../platform/private-workspace/testing/fakeBrowser";
import { MemoryKeyProvider } from "../../platform/private-workspace";
import { ControlledClock } from "../../platform/private-workspace/testing/controlledClock";
import { FakeIndexedDbBackend } from "../../platform/private-workspace/testing/fakeIndexedDb";
import { installRecordingWebStorage } from "../../platform/private-workspace/testing/fakeWebStorage";
import {
    createWorkspaceKeyProvider,
    registerWorkspaceClass,
    PRIVATE_WORKSPACE_SCHEMA_EPOCH,
    PrivateWorkspaceProvider,
    usePrivateWorkspace,
} from "./PrivateWorkspaceContext";

vi.mock("../../lib/serverApi", () => ({
    fetchAccountData: vi.fn(),
    workspaceKeysApi: {
        issue: vi.fn(),
        release: vi.fn(),
        rosters: vi.fn(),
        revoke: vi.fn(),
    },
    handoffsApi: {
        prepare: vi.fn(),
        storeContent: vi.fn(),
        claim: vi.fn(),
        readContent: vi.fn(),
        cancel: vi.fn(),
        status: vi.fn(),
    },
}));

const ACCOUNT_A = "00000000-0000-4000-8000-0000000000a1";
const ACCOUNT_B = "00000000-0000-4000-8000-0000000000b2";
const WORK_SESSION = "00000000-0000-4000-8000-000000001001";
const EDIT_ID = "00000000-0000-4000-8000-000000002001";

const SECRET_NAME = "Maya Lin-SecretParticipant";

function makeRandomBytes(): Uint8Array<ArrayBuffer> {
    const buf = new ArrayBuffer(32);
    const bytes = new Uint8Array(buf);
    webcrypto.getRandomValues(bytes);
    return bytes;
}

function toBase64(bytes: Uint8Array): string {
    let raw = "";
    for (const byte of bytes) raw += String.fromCharCode(byte);
    return btoa(raw);
}

describe("PrivateWorkspaceContext", () => {
        let idb: FakeIndexedDbBackend;
    let clock: ControlledClock;

    beforeEach(() => {
        installRecordingWebStorage();
        idb = new FakeIndexedDbBackend();
        clock = new ControlledClock(1_760_000_000_000);
        vi.clearAllMocks();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("keeps a manual lock made during initial session verification", async () => {
        let finish!: () => void;
        const verification = new Promise<void>(resolve => { finish = resolve; });
        const verify = vi.fn(() => verification);
        const { result } = renderHook(() => usePrivateWorkspace(), {
            wrapper: ({ children }: { children: React.ReactNode }) => (
                <PrivateWorkspaceProvider accountId={ACCOUNT_A} isGuest={false}
                    persistence="memory" onVerifyAccess={verify}
                    env={{ clock, crypto: webcrypto as unknown as Crypto, createChannel: null, locks: null }}>
                    {children}
                </PrivateWorkspaceProvider>
            ),
        });
        await waitFor(() => expect(verify).toHaveBeenCalledWith(ACCOUNT_A));
        expect(result.current.state).toBe("preparing");
        const pending = result.current.unlock();
        act(() => result.current.lockNow());
        await act(async () => {
            finish();
            await expect(pending).rejects.toMatchObject({ code: "locked" });
        });
        expect(result.current.state).toBe("locked");
        expect(verify).toHaveBeenCalledTimes(1);
        await act(async () => { await result.current.unlock(); });
        expect(result.current.state).toBe("unlocked");
        expect(verify).toHaveBeenCalledTimes(2);
    });

    it("clears local authentication when another tab signs out during access verification", async () => {
        const hub = new FakeBroadcastHub();
        const email = "staff@example.invalid";
        const fetchMock = vi.fn().mockImplementation(async () => Response.json({ session: { user: { id: ACCOUNT_A, email } } }));
        vi.stubGlobal("fetch", fetchMock);
        await signInWithPassword(email, "password");
        let finish!: () => void;
        const verify = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
        const view = renderHook(() => usePrivateWorkspace(), {
            wrapper: ({ children }: { children: React.ReactNode }) => (
                <PrivateWorkspaceProvider accountId={ACCOUNT_A} isGuest={false} onVerifyAccess={verify}
                    persistence="memory" env={{ clock, crypto: webcrypto as unknown as Crypto, createChannel: hub.factory(), locks: null }}>
                    {children}
                </PrivateWorkspaceProvider>
            ),
        });
        await waitFor(() => expect(verify).toHaveBeenCalled());
        const peer = hub.factory()("cob-private-workspace");
        await act(async () => {
            peer.postMessage({ v: 1, kind: "signout", tab: "other", scope: null });
            await Promise.resolve();
            finish();
        });
        expect(getCurrentSession()).toBeNull();
        expect(view.result.current.isLocked).toBe(true);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(hub.sent).toHaveLength(1);
        peer.close();
        view.unmount();
    });

    it("accepts only complete ordered keys and distinguishes omitted items from explicit denials", async () => {
        const api = vi.mocked(workspaceKeysApi.rosters);
        const provider = createWorkspaceKeyProvider();
        const request = { accountId: ACCOUNT_A, schemaEpoch: PRIVATE_WORKSPACE_SCHEMA_EPOCH, workIds: [WORK_SESSION, EDIT_ID] };
        const key = { key_ref: "ref", key: "ab".repeat(32), expires_at: new Date(clock.wall + 30000).toISOString() };
        const one = { work_id: WORK_SESSION, key };
        const two = { work_id: EDIT_ID, key };
        api.mockResolvedValueOnce({ keys: [one, { work_id: EDIT_ID, key: null }] });
        const result = await provider.rosterKeys!(request);
        expect(result[0]?.material).toHaveLength(32);
        expect(result[1]).toBeNull();
        expect(api).toHaveBeenCalledExactlyOnceWith({ account_id: ACCOUNT_A, work_ids: [WORK_SESSION, EDIT_ID] });
        for (const keys of [[one], [one, one], [two, one], [one, { ...two, key: { ...key, key: "aa" } }]]) {
            api.mockResolvedValueOnce({ keys });
            await expect(provider.rosterKeys!(request)).rejects.toMatchObject({ code: "offline" });
        }
        api.mockResolvedValueOnce({ keys: [one, { ...two, key: null }] });
        await expect(provider.rosterKeys!({ ...request, sessionId: ACCOUNT_B })).rejects.toMatchObject({ code: "offline" });
        expect(workspaceKeysApi.release).not.toHaveBeenCalled();
        expect(workspaceKeysApi.issue).not.toHaveBeenCalled();
    });

    it("explains unavailable browser storage instead of waiting indefinitely", async () => {
        const { result } = renderHook(() => usePrivateWorkspace(), {
            wrapper: ({ children }: { children: React.ReactNode }) => (
                <PrivateWorkspaceProvider isGuest={true} env={{ clock, crypto: null }}>
                    {children}
                </PrivateWorkspaceProvider>
            ),
        });
        await waitFor(() => expect(result.current.state).toBe("unavailable"));
        expect(result.current.isLocked).toBe(true);
        expect(screen.getByRole("alert")).toHaveTextContent(/secure connection/);
    });

    it("verifies the account on sign-in and reload, stays open while idle and discards only expired data", async () => {
        const email = "staff@example.invalid";
        const page = new FakePage();
        const session = { user: { id: ACCOUNT_A, email } };
        const auth = vi.fn().mockImplementation(async () => Response.json({ session }));
        vi.stubGlobal("fetch", auth);
        const account = { profile: { id: ACCOUNT_A, email, first_name: "A", last_name: "B" } };
        vi.mocked(fetchAccountData).mockResolvedValue(account);
        const key = { key_ref: "test-key", key: toBase64(makeRandomBytes()), expires_at: new Date(clock.wall + 3_600_000).toISOString() };
        vi.mocked(workspaceKeysApi.issue).mockResolvedValue(key);
        const restore = vi.mocked(workspaceKeysApi.rosters);
        restore.mockResolvedValue({ keys: [{ work_id: WORK_SESSION, key }] });
        const mount = () => renderHook(() => usePrivateWorkspace(), {
            wrapper: ({ children }: { children: React.ReactNode }) => (
                <PrivateWorkspaceProvider accountId={ACCOUNT_A} isGuest={false}
                    env={{ clock, page, crypto: webcrypto as unknown as Crypto, indexedDB: idb.factory(), createChannel: null, locks: null }}>
                    {children}
                </PrivateWorkspaceProvider>
            ),
        });
        await signInWithPassword(email, "password");
        const first = mount();
        await waitFor(() => expect(first.result.current.isLocked).toBe(false));
        expect(auth).toHaveBeenCalledTimes(1);
        await act(async () => { await first.result.current.putRoster(WORK_SESSION, SECRET_NAME); });
        act(() => first.result.current.lockNow());
        page.goOffline();
        await act(async () => { await expect(first.result.current.unlock()).rejects.toMatchObject({ code: "offline" }); });
        page.goOnline();
        expect(first.result.current.isLocked).toBe(true);
        expect(fetchAccountData).toHaveBeenCalledTimes(1);
        vi.mocked(fetchAccountData).mockResolvedValueOnce({ profile: { ...account.profile, id: ACCOUNT_B } });
        await act(async () => { await expect(first.result.current.unlock()).rejects.toMatchObject({ code: "key-denied" }); });
        expect(restore).not.toHaveBeenCalled();
        expect(workspaceKeysApi.release).not.toHaveBeenCalled();
        expect(first.result.current.isLocked).toBe(true);
        await act(async () => { await first.result.current.unlock(); });
        expect(restore).toHaveBeenCalledExactlyOnceWith({ account_id: ACCOUNT_A, work_ids: [WORK_SESSION] });
        page.goOffline();
        await act(async () => { await clock.advance(20 * 60_000); });
        expect(first.result.current.isLocked).toBe(false);
        expect(restore).toHaveBeenCalledTimes(1);
        page.goOnline();
        first.unmount();
        await bootstrapAuthSession();
        restore.mockResolvedValueOnce({
            keys: [{ work_id: WORK_SESSION, key: { ...key, expires_at: new Date(clock.wall + 4 * 60_000).toISOString() } }],
        });
        const reload = mount();
        await waitFor(() => expect(reload.result.current.state).toBe("unlocked"));
        expect(screen.queryByLabelText("Account password")).toBeNull();
        expect(auth).toHaveBeenCalledTimes(2);
        expect(fetchAccountData).toHaveBeenCalledTimes(4);
        const [handle] = await reload.result.current.listRosterHandles();
        expect(restore).toHaveBeenCalledTimes(2);
        expect(workspaceKeysApi.release).not.toHaveBeenCalled();
        expect(reload.result.current.peekRoster(handle)).toBe(SECRET_NAME);
        act(() => reload.result.current.setLocalTeamRoster({ teamId: "team", sessionId: WORK_SESSION, classes: [] }));
        page.goOffline();
        await act(async () => { await clock.advance(4 * 60_000); });
        expect(reload.result.current.localTeamRoster).toBeNull();
        expect(reload.result.current.isLocked).toBe(false);
        expect(() => reload.result.current.peekRoster(handle)).toThrow();
        reload.unmount();
        await signOut();
    });

    it.each([401, 429, 500, undefined])("treats %s release failures as retryable", async status => {
        vi.mocked(workspaceKeysApi.release).mockRejectedValueOnce({ status });
        await expect(createWorkspaceKeyProvider().release({
            accountId: ACCOUNT_A, workId: WORK_SESSION, purpose: "roster", schemaEpoch: "2",
        })).rejects.toMatchObject({ code: "offline" });
    });

    it("issues a class-scoped key for a partial assignment", async () => {
        const classId = "00000000-0000-4000-8000-000000003001";
        registerWorkspaceClass(WORK_SESSION, classId);
        vi.mocked(workspaceKeysApi.issue).mockResolvedValue({
            key_ref: "key", key: toBase64(makeRandomBytes()), expires_at: new Date(Date.now() + 60000).toISOString(),
        });
        const provider = createWorkspaceKeyProvider();
        await provider.create({ accountId: ACCOUNT_A, workId: classId, purpose: "roster", schemaEpoch: "2" });
        expect(workspaceKeysApi.issue).toHaveBeenCalledWith({ kind: "roster", session_id: WORK_SESSION, class_id: classId });
    });

    it("clears the shared local Team roster on lock", async () => {
        const { result } = renderHook(() => usePrivateWorkspace(), {
            wrapper: ({ children }: { children: React.ReactNode }) => (
                <PrivateWorkspaceProvider isGuest={true} env={{ clock, crypto: webcrypto as unknown as Crypto, indexedDB: idb.factory(), createChannel: null, locks: null }}>
                    {children}
                </PrivateWorkspaceProvider>
            ),
        });
        await waitFor(() => expect(result.current.state).toBe("unlocked"));
        act(() => result.current.setLocalTeamRoster({ teamId: "team", sessionId: WORK_SESSION, classes: [] }));
        expect(result.current.localTeamRoster?.teamId).toBe("team");
        act(() => result.current.lockNow());
        await waitFor(() => expect(result.current.localTeamRoster).toBeNull());
    });

    it("does not crash when usePrivateWorkspace is called outside a provider", async () => {
        const { result } = renderHook(() => usePrivateWorkspace());
        expect(result.current.isLocked).toBe(false);
        expect(result.current.isGuest).toBe(true);
        expect(result.current.schemaEpoch).toBe(PRIVATE_WORKSPACE_SCHEMA_EPOCH);
        const handle = await result.current.putRoster(WORK_SESSION, { name: SECRET_NAME });
        expect(result.current.peekRoster<{ name: string }>(handle)).toEqual({ name: SECRET_NAME });
        result.current.lockNow();
    });

    it("keeps guest mode memory-only and clears on lock", async () => {
        const { result } = renderHook(() => usePrivateWorkspace(), {
            wrapper: ({ children }: { children: React.ReactNode }) => (
                <PrivateWorkspaceProvider
                    isGuest={true}
                    env={{
                        clock,
                        crypto: webcrypto as unknown as Crypto,
                        indexedDB: idb.factory(),
                        createChannel: null,
                        locks: null,
                    }}
                >
                    {children}
                </PrivateWorkspaceProvider>
            ),
        });

        await waitFor(() => expect(result.current.state).toBe("unlocked"));
        expect(result.current.snapshot.storage).toBe("memory");
        expect(result.current.isGuest).toBe(true);

        const handle = await result.current.putRoster(WORK_SESSION, { students: [SECRET_NAME] });
        expect(result.current.peekRoster(handle)).toEqual({ students: [SECRET_NAME] });
        expect(idb.rows()).toHaveLength(0);
        expect(window.localStorage.length).toBe(0);
        await act(async () => { await clock.advance(20 * 60_000); });
        expect(result.current.peekRoster(handle)).toEqual({ students: [SECRET_NAME] });

        const key = "cob:guest:studentsBySession";
        setStoredItem(key, SECRET_NAME);
        expect(getStoredItem(key)).toBe(SECRET_NAME);
        expect(window.sessionStorage.getItem(key)).toBeNull();
        act(() => result.current.lockNow());
        expect(getStoredItem(key)).toBeNull();
        expect(result.current.isLocked).toBe(true);
        expect(() => result.current.peekRoster(handle)).toThrow();
    });

    it("encrypts account rosters in IndexedDB, drops plaintext on lock, and retains <=24h pending edits across sign-out", async () => {
        const keyBytes = new Map<string, { ref: string; b64: string; expiresAt: string }>();
        vi.mocked(workspaceKeysApi.rosters).mockImplementation(async ({ work_ids }) => ({
            keys: work_ids.map(work_id => {
                const entry = keyBytes.get(`roster:${work_id}`);
                const key = entry ? { key_ref: entry.ref, key: entry.b64, expires_at: entry.expiresAt } : null;
                return { work_id, key };
            }),
        }));
        vi.mocked(workspaceKeysApi.release).mockImplementation(async (workId, kind) => {
            const existing = keyBytes.get(`${kind}:${workId}`);
            if (!existing) {
                const err = new Error("Not found") as Error & { status?: number };
                err.status = 404;
                throw err;
            }
            return { key_ref: existing.ref, key: existing.b64, expires_at: existing.expiresAt };
        });
        vi.mocked(workspaceKeysApi.issue).mockImplementation(async ({ kind, session_id }) => {
            const b64 = toBase64(makeRandomBytes());
            const ttlMs = kind === "roster" ? 8 * 3_600_000 : 24 * 3_600_000;
            const entry = {
                ref: `ref-${kind}`,
                b64,
                expiresAt: new Date(clock.wallNow() + ttlMs).toISOString(),
            };
            keyBytes.set(`${kind}:${session_id}`, entry);
            return { key_ref: entry.ref, key: entry.b64, expires_at: entry.expiresAt };
        });
        let failRevoke!: () => void;
        vi.mocked(workspaceKeysApi.revoke).mockReturnValue(new Promise((_, reject) => {
            failRevoke = () => reject(new Error("network lost"));
        }));
        const hub = new FakeBroadcastHub();

        const provider = createWorkspaceKeyProvider({
            onVerifyAccess: vi.fn().mockResolvedValue(undefined),
        });

        const mount = () => renderHook(() => usePrivateWorkspace(), {
            wrapper: ({ children }: { children: React.ReactNode }) => (
                <PrivateWorkspaceProvider
                    accountId={ACCOUNT_A}
                    isGuest={false}
                    keyProvider={provider}
                    env={{
                        clock,
                        crypto: webcrypto as unknown as Crypto,
                        indexedDB: idb.factory(),
                        createChannel: hub.factory(),
                        locks: null,
                    }}
                >
                    {children}
                </PrivateWorkspaceProvider>
            ),
        });

        const { result } = mount();
        await waitFor(() => expect(result.current.state).toBe("locked"));
        expect(result.current.isLocked).toBe(true);

        await act(async () => {
            await result.current.unlock();
        });
        expect(result.current.isLocked).toBe(false);
        expect(result.current.snapshot.storage).toBe("indexeddb");

        const rosterHandle = await act(async () =>
            result.current.putRoster(WORK_SESSION, {
                students: [{ name: SECRET_NAME, level: "Swimmer 1" }],
            })
        );
        await act(async () => {
            await result.current.putPendingEdit({
                workId: WORK_SESSION,
                editId: EDIT_ID,
                revision: 1,
                value: { enrolmentId: "enr-1", level: "Swimmer 2" },
            });
        });

        expect(result.current.pendingEditsSummary.count).toBe(1);
        expect(window.localStorage.length).toBe(0);
        expect(idb.dumpText()).not.toContain(SECRET_NAME);

        const volatileKeys = [
            "cob:user-1:csvImportDatasetsBySession", "cob:user-1:studentsBySession",
            "cob:user-1:customRostersByDay", "cob:user-1:sessionPlannerDataset",
            "cob:user-1:print-update-rosters:s", "cob:full-time-rosters:t",
            "cob:full-time-request-list:t:fall",
        ];
        for (const key of volatileKeys) {
            setStoredItem(key, SECRET_NAME);
            expect(getStoredItem(key)).toBe(SECRET_NAME);
            expect(window.sessionStorage.getItem(key)).toBeNull();
        }

        // Lock drops decrypted records immediately
        act(() => result.current.lockNow());
        expect(result.current.isLocked).toBe(true);
        expect(() => result.current.peekRoster(rosterHandle)).toThrow();

        for (const key of volatileKeys) expect(getStoredItem(key)).toBeNull();

        // Unlock restores encrypted roster via key release
        const restored = await act(async () => result.current.unlock());
        expect(restored).toHaveLength(1);
        expect(result.current.peekRoster(restored[0])).toEqual({
            students: [{ name: SECRET_NAME, level: "Swimmer 1" }],
        });

        const summary = result.current.prepareSignOut();
        expect(summary.rosterRecords).toBe(1);
        expect(summary.pendingEditsRetained).toBe(1);
        expect(summary.warn).toBe(true);

        const oldPackage = `cob:${ACCOUNT_A}:result-display-package:${WORK_SESSION}`;
        window.localStorage.setItem(oldPackage, "legacy package");
        window.sessionStorage.setItem(volatileKeys[0], "legacy CSV");
        for (const key of volatileKeys) setStoredItem(key, SECRET_NAME);
        const sibling = mount().result;
        await waitFor(() => expect(sibling.current.state).toBe("locked"));
        const [peer] = await act(async () => sibling.current.unlock());
        const clearPreview = vi.fn();
        result.current.onClear(clearPreview);
        sibling.current.onClear(clearPreview);
        let signOut!: ReturnType<typeof result.current.completeSignOut>;
        let settled = false;
        await act(async () => {
            signOut = result.current.completeSignOut().finally(() => { settled = true; });
        });
        expect(result.current.isLocked).toBe(true);
        expect(sibling.current.isLocked).toBe(true);
        expect(() => sibling.current.peekRoster(peer)).toThrow();
        expect(clearPreview).toHaveBeenCalledTimes(2);
        await waitFor(() => expect(idb.rows().every(([, row]) =>
            (row as { purpose?: string }).purpose === "pending_edits")).toBe(true));
        expect(settled).toBe(false);
        failRevoke();
        const signOutResult = await act(async () => signOut);
        for (const key of volatileKeys) expect(getStoredItem(key)).toBeNull();
        expect(window.localStorage.getItem(oldPackage)).toBe("legacy package");
        expect(window.sessionStorage.getItem(volatileKeys[0])).toBe("legacy CSV");
        expect(signOutResult.rosterDiscarded).toBe(1);
        expect(signOutResult.pendingEditsRetained).toBe(1);
        expect(workspaceKeysApi.revoke).toHaveBeenCalledWith("sign_out", "roster");
        // Only the encrypted pending edit remains in IndexedDB
        expect(idb.rows().every(([, row]) => (row as { purpose?: string }).purpose === "pending_edits")).toBe(true);
    });

    it("surfaces storageFailureWarning when IndexedDB cannot open and isolates switched accounts", async () => {
        idb.openFault = "open-error";
        const memKeys = new MemoryKeyProvider(
            () => clock.wallNow(),
            (bytes) => webcrypto.getRandomValues(bytes),
        );

        const { result } = renderHook(() => usePrivateWorkspace(), {
            wrapper: ({ children }: { children: React.ReactNode }) => (
                <PrivateWorkspaceProvider
                    accountId={ACCOUNT_A}
                    isGuest={false}
                    keyProvider={memKeys}
                    env={{
                        clock,
                        crypto: webcrypto as unknown as Crypto,
                        indexedDB: idb.factory(),
                        createChannel: null,
                        locks: null,
                    }}
                >
                    {children}
                </PrivateWorkspaceProvider>
            ),
        });

        await waitFor(() => expect(result.current.state).toBe("locked"));
        expect(result.current.storageFailureWarning).toMatch(/memory for this tab only/i);
        expect(result.current.snapshot.storage).toBe("memory");

        await act(async () => {
            await result.current.unlock();
        });
        await act(async () => {
            await result.current.putRoster(WORK_SESSION, { secret: SECRET_NAME });
        });

        await act(async () => {
            await result.current.switchAccount({ accountId: ACCOUNT_B, isGuest: false });
        });
        expect(result.current.accountId).toBe(ACCOUNT_B);
        expect(result.current.state).toBe("locked");
        await act(async () => {
            await result.current.unlock();
        });
        const handlesB = await result.current.listRosterHandles();
        expect(handlesB).toHaveLength(0);
    });
});
