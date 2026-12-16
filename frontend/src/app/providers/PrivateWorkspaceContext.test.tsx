import { getStoredItem, setStoredItem } from "../../lib/storage/browserStorage";
import { act, renderHook, waitFor } from "@testing-library/react";
import { webcrypto } from "node:crypto";
import type React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workspaceKeysApi } from "../../lib/serverApi";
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
        vi.mocked(workspaceKeysApi.revoke).mockResolvedValue({ revoked: 1 });

        const provider = createWorkspaceKeyProvider({
            onVerifyAccess: vi.fn().mockResolvedValue(undefined),
        });

        const { result } = renderHook(() => usePrivateWorkspace(), {
            wrapper: ({ children }: { children: React.ReactNode }) => (
                <PrivateWorkspaceProvider
                    accountId={ACCOUNT_A}
                    isGuest={false}
                    keyProvider={provider}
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
        const signOutResult = await act(async () => result.current.completeSignOut());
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
