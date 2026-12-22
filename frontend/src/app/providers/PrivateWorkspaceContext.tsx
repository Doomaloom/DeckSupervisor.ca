import { handleRemoteSignOut } from "../../lib/auth/authClient";
import { clearParticipantStorage } from "../../lib/storage/participantStorage";
import React, {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
} from "react";
import {
    createPrivateWorkspace,
    type Environment,
    type KeyProvider,
    type KeyRequest,
    type LockReason,
    type PendingEditInfo,
    PrivateWorkspace,
    type RecordHandle,
    type ReleasedKey,
    type Scope,
    type SignOutResult,
    type SignOutSummary,
    type WarningCode,
    WorkspaceError,
    type WorkspaceEvent,
    type WorkspaceSnapshot,
    type WorkspaceState,
} from "../../platform/private-workspace";
import { fetchAccountData, workspaceKeysApi } from "../../lib/serverApi";
import type { RequestError } from "../../lib/http/request";
import { useAuth } from "./AuthContext";
import type { ClassRoster } from "../../types/app";
import { onCurrentTeamChanged } from "../../lib/storage/teamStorage";
import { onStorageScopeChanged } from "../../lib/storage/storageScope";

export const PRIVATE_WORKSPACE_SCHEMA_EPOCH = "2";

// Give the authenticated revoke a chance to finish before the logout POST.
// A stalled connection must not keep the user signed in indefinitely.
const SIGN_OUT_REVOKE_TIMEOUT_MS = 1500;

async function revokeRosterKeys() {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
        await Promise.race([
            workspaceKeysApi.revoke("sign_out", "roster"),
            new Promise<void>(resolve => { timeout = setTimeout(resolve, SIGN_OUT_REVOKE_TIMEOUT_MS); }),
        ]);
    } catch {
        // Best effort when offline or already expired.
    } finally {
        clearTimeout(timeout);
    }
}

const OPAQUE_ID =
    /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32}|[0-9a-f]{48}|[0-9a-f]{64}|[A-Za-z0-9_-]{22}|[A-Za-z0-9_-]{32}|[A-Za-z0-9_-]{43})$/i;

export function isOpaqueWorkspaceId(value: string | null | undefined): value is string {
    return typeof value === "string" && OPAQUE_ID.test(value);
}

export function decodeKeyMaterial(encoded: string): Uint8Array<ArrayBuffer> {
    const trimmed = encoded.trim();
    if (/^[0-9a-f]{64}$/i.test(trimmed)) {
        const buffer = new ArrayBuffer(32);
        const out = new Uint8Array(buffer);
        for (let i = 0; i < 32; i += 1) {
            out[i] = Number.parseInt(trimmed.slice(i * 2, i * 2 + 2), 16);
        }
        return out;
    }
    const raw = atob(trimmed);
    const buffer = new ArrayBuffer(raw.length);
    const out = new Uint8Array(buffer);
    for (let i = 0; i < raw.length; i += 1) {
        out[i] = raw.charCodeAt(i);
    }
    return out;
}

function mapKeyApiError(error: unknown): WorkspaceError {
    if (error instanceof WorkspaceError) return error;
    const status = (error as RequestError | undefined)?.status;
    if (status === 404) return new WorkspaceError("key-missing");
    if (status === 410) return new WorkspaceError("key-expired");
    if (status === 403) return new WorkspaceError("key-denied");
    // Session expiry, throttling and unknown failures are retryable.
    return new WorkspaceError("offline");
}

const classSessions = new Map<string, string>();

// Register only opaque IDs; key material remains in the workspace.
export function registerWorkspaceClass(sessionId: string, classId: string): void {
    classSessions.set(classId, sessionId);
}

export function workspaceSessionForClass(classId: string) {
    return classSessions.get(classId);
}

export function createWorkspaceKeyProvider(options?: {
    onVerifyAccess?: (accountId: string) => Promise<void>;
    initialCheck?: (accountId: string) => Promise<boolean> | undefined;
}): KeyProvider {
    const verifyAccess =
        options?.onVerifyAccess ??
        (async (accountId: string) => {
            try {
                const account = await fetchAccountData();
                const resolvedId = account.capabilities?.accountId ?? account.profile?.id;
                if (resolvedId !== accountId) {
                    throw new WorkspaceError("key-denied");
                }
            } catch (error) {
                throw mapKeyApiError(error);
            }
        });

    return {
        async rosterKeys({ accountId, workIds, sessionId }) {
            const result: (ReleasedKey | null)[] = [];
            try {
                const { keys } = await workspaceKeysApi.rosters({
                    account_id: accountId, work_ids: workIds, ...(sessionId ? { session_id: sessionId } : {}),
                });
                if (keys.length !== workIds.length) throw new WorkspaceError("offline");
                for (const [index, row] of keys.entries()) {
                    if (row.work_id !== workIds[index]) throw new WorkspaceError("offline");
                    if (row.key === null && !sessionId) {
                        result.push(null);
                        continue;
                    }
                    if (!row.key || !row.key.key_ref || !Number.isFinite(Date.parse(row.key.expires_at))) {
                        throw new WorkspaceError("offline");
                    }
                    const material = decodeKeyMaterial(row.key.key);
                    result.push({ keyRef: row.key.key_ref, material, expiresAtWall: Date.parse(row.key.expires_at) });
                    if (material.length !== 32) throw new WorkspaceError("offline");
                }
                return result;
            } catch (error) {
                for (const key of result) key?.material.fill(0);
                throw mapKeyApiError(error);
            }
        },

        async create(req: KeyRequest): Promise<ReleasedKey> {
            if (req.purpose !== "roster" && req.purpose !== "pending_edits") {
                throw new WorkspaceError("key-denied");
            }
            try {
                const response = await workspaceKeysApi.issue({
                    kind: req.purpose,
                    session_id: classSessions.get(req.workId) ?? req.workId,
                    ...(classSessions.has(req.workId) ? { class_id: req.workId } : {}),
                });
                const expiresAtWall = Date.parse(response.expires_at);
                if (!Number.isFinite(expiresAtWall)) {
                    throw new WorkspaceError("offline");
                }
                return {
                    keyRef: response.key_ref,
                    material: decodeKeyMaterial(response.key),
                    expiresAtWall,
                };
            } catch (error) {
                throw mapKeyApiError(error);
            }
        },

        async release(req: KeyRequest): Promise<ReleasedKey> {
            if (req.purpose !== "roster" && req.purpose !== "pending_edits") {
                throw new WorkspaceError("key-denied");
            }
            try {
                const response = await workspaceKeysApi.release(req.workId, req.purpose);
                const expiresAtWall = Date.parse(response.expires_at);
                if (!Number.isFinite(expiresAtWall)) {
                    throw new WorkspaceError("offline");
                }
                return {
                    keyRef: response.key_ref,
                    material: decodeKeyMaterial(response.key),
                    expiresAtWall,
                };
            } catch (error) {
                throw mapKeyApiError(error);
            }
        },

        async assertAccess(accountId: string): Promise<void> {
            if (typeof navigator !== "undefined" && navigator.onLine === false) {
                throw new WorkspaceError("offline");
            }
            const initial = options?.initialCheck?.(accountId);
            if (initial) {
                if (!await initial) throw new WorkspaceError("key-denied");
                return;
            }
            await verifyAccess(accountId);
        },
    };
}

function warningMessageFor(warnings: readonly WarningCode[]): string | null {
    if (warnings.includes("storage-unavailable")) {
        return "Encrypted local storage is unavailable in this browser; rosters stay in memory for this tab only.";
    }
    if (warnings.includes("storage-write-failed")) {
        return "Unable to write encrypted roster data to local storage.";
    }
    if (warnings.includes("purge-failed")) {
        return "Some expired local workspace data could not be purged cleanly.";
    }
    if (warnings.includes("clock-rollback")) {
        return "Browser clock rollback detected; cached private rosters were cleared for safety.";
    }
    return null;
}

export type PendingEditsSummary = {
    count: number;
    earliestExpiresAtWall: number | null;
    items: PendingEditInfo[];
};

export type PrivateWorkspaceContextValue = {
    workspace: PrivateWorkspace | null;
    schemaEpoch: string;
    state: WorkspaceState;
    isLocked: boolean;
    isGuest: boolean;
    accountId: string | null;
    snapshot: WorkspaceSnapshot;
    storageFailureWarning: string | null;
    pendingEditsSummary: PendingEditsSummary;
    localTeamRoster: { teamId: string; sessionId: string; classes: ClassRoster[] } | null;
    setLocalTeamRoster: (value: { teamId: string; sessionId: string; classes: ClassRoster[] } | null) => void;
    unlock: (options?: { permissionEndsAtWall?: number | null }) => Promise<RecordHandle[]>;
    lockNow: (reason?: LockReason) => void;
    prepareSignOut: () => SignOutSummary;
    completeSignOut: () => Promise<SignOutResult>;
    switchAccount: (
        next: { accountId: string | null; isGuest: boolean; keyProvider?: KeyProvider },
    ) => Promise<WorkspaceState>;
    refreshPendingEdits: () => Promise<PendingEditsSummary>;
    prepareSessionRosterKey: (sessionId: string) => Promise<void>;
    prepareRosterKeys?: (sessionId: string, classIds?: string[]) => Promise<void>;
    putRoster: (workId: string, value: unknown) => Promise<RecordHandle>;
    updateRecord: (handle: RecordHandle, value: unknown) => Promise<RecordHandle>;
    loadRoster: <T = unknown>(handle: RecordHandle) => Promise<T>;
    peekRoster: <T = unknown>(handle: RecordHandle) => T;
    listRosterHandles: (sessionId?: string) => Promise<RecordHandle[]>;
    putPendingEdit: (input: {
        workId: string;
        editId: string;
        revision: number;
        value: unknown;
    }) => Promise<RecordHandle>;
    discardRecord: (handle: RecordHandle) => Promise<void>;
    onClear: (hook: () => void) => () => void;
};

function useOptionalAuth() {
    try {
        return useAuth();
    } catch {
        return undefined;
    }
}

const EMPTY_SNAPSHOT: WorkspaceSnapshot = {
    state: "unlocked",
    scopeKind: "guest",
    storage: "memory",
    crossTab: false,
    warnings: [],
};

const EMPTY_PENDING_SUMMARY: PendingEditsSummary = {
    count: 0,
    earliestExpiresAtWall: null,
    items: [],
};

function createFallbackWorkspaceContext(): PrivateWorkspaceContextValue {
    const records = new Map<string, unknown>();
    let seq = 0;

    return {
        workspace: null,
        schemaEpoch: PRIVATE_WORKSPACE_SCHEMA_EPOCH,
        state: "unlocked",
        isLocked: false,
        isGuest: true,
        accountId: null,
        snapshot: EMPTY_SNAPSHOT,
        storageFailureWarning: null,
        pendingEditsSummary: EMPTY_PENDING_SUMMARY,
        localTeamRoster: null,
        setLocalTeamRoster: () => {},
        unlock: async () => [],
        lockNow: () => {
            records.clear();
        },
        prepareSignOut: () => ({
            rosterRecords: records.size,
            handoffDrafts: 0,
            pendingEditsRetained: 0,
            pendingEditsExpireAtWall: null,
            warn: records.size > 0,
        }),
        completeSignOut: async () => {
            const count = records.size;
            records.clear();
            return {
                rosterDiscarded: count,
                handoffsDiscarded: 0,
                pendingEditsRetained: 0,
            };
        },
        switchAccount: async () => "unlocked",
        refreshPendingEdits: async () => EMPTY_PENDING_SUMMARY,
        prepareSessionRosterKey: async () => { throw new WorkspaceError("not-ready"); },
        putRoster: async (workId, value) => {
            const handle: RecordHandle = {
                id: `mem-${++seq}`,
                purpose: "roster",
                workId,
                revision: 1,
            };
            records.set(handle.id, value);
            return handle;
        },
        updateRecord: async (handle, value) => {
            const next: RecordHandle = { ...handle, revision: handle.revision + 1 };
            records.set(handle.id, value);
            return next;
        },
        loadRoster: async <T,>(handle: RecordHandle) => records.get(handle.id) as T,
        peekRoster: <T,>(handle: RecordHandle) => records.get(handle.id) as T,
        listRosterHandles: async () => [],
        putPendingEdit: async (input) => ({
            id: `edit-${++seq}`,
            purpose: "pending_edits",
            workId: input.workId,
            revision: input.revision,
        }),
        discardRecord: async (handle) => {
            records.delete(handle.id);
        },
        onClear: () => () => {},
    };
}

const DEFAULT_FALLBACK_CONTEXT = createFallbackWorkspaceContext();

const PrivateWorkspaceContext = createContext<PrivateWorkspaceContextValue | undefined>(
    undefined,
);

export type PrivateWorkspaceProviderProps = {
    children: React.ReactNode;
    accountId?: string | null;
    isGuest?: boolean;
    permissionEndsAtWall?: number | null;
    keyProvider?: KeyProvider;
    env?: Partial<Environment>;
    persistence?: "indexeddb" | "memory";
    onVerifyAccess?: (accountId: string) => Promise<void>;
    autoUnlock?: boolean;
};

function resolveScope(isGuest: boolean, accountId: string | null): Scope {
    if (isGuest || !isOpaqueWorkspaceId(accountId)) {
        return { kind: "guest" };
    }
    return { kind: "account", accountId };
}

export function PrivateWorkspaceProvider({
    children,
    accountId: accountIdProp,
    isGuest: isGuestProp,
    permissionEndsAtWall = null,
    keyProvider: keyProviderProp,
    env,
    persistence,
    onVerifyAccess,
    autoUnlock = false,
}: PrivateWorkspaceProviderProps) {
    const auth = useOptionalAuth();
    const effectiveIsGuest = isGuestProp ?? (auth ? auth.isGuest : true);
    const effectiveAccountId =
        accountIdProp !== undefined ? accountIdProp : (auth?.user?.id ?? null);

    const [unlockError, setUnlockError] = useState(false);
    const pendingUnlock = useRef<Promise<RecordHandle[]> | null>(null);
    const providerRef = useRef<KeyProvider | undefined>(keyProviderProp);
    const takeInitialAccountCheck = auth?.takeInitialAccountCheck;

    const scope = useMemo(
        () => resolveScope(effectiveIsGuest, effectiveAccountId),
        [effectiveIsGuest, effectiveAccountId],
    );

    const [activeAccountId, setActiveAccountId] = useState<string | null>(
        scope.kind === "account" ? scope.accountId : null,
    );
    useEffect(() => {
        setActiveAccountId(scope.kind === "account" ? scope.accountId : null);
    }, [scope]);

    const workspaceRef = useRef<PrivateWorkspace | null>(null);
    const [snapshot, setSnapshot] = useState<WorkspaceSnapshot>({
        state: "preparing",
        scopeKind: scope.kind,
        storage: "none",
        crossTab: false,
        warnings: [],
    });
    const [localTeamRoster, setLocalTeamRoster] = useState<{ teamId: string; sessionId: string; classes: ClassRoster[] } | null>(null);
    useEffect(() => {
        const unsubscribe = onCurrentTeamChanged((teamId) => {
            setLocalTeamRoster((current) => current?.teamId === teamId ? current : null);
        });
        const unsubscribeScope = onStorageScopeChanged(() => setLocalTeamRoster(null));
        return () => { unsubscribe(); unsubscribeScope(); };
    }, []);
    const [pendingEditsSummary, setPendingEditsSummary] =
        useState<PendingEditsSummary>(EMPTY_PENDING_SUMMARY);

    const syncPendingSummary = useCallback(async (ws: PrivateWorkspace) => {
        try {
            const signOut = ws.summarizeSignOut();
            let items: PendingEditInfo[] = [];
            if (ws.getState() === "unlocked" && ws.getSnapshot().scopeKind === "account") {
                items = await ws.listPendingEdits();
            }
            setPendingEditsSummary({
                count: signOut.pendingEditsRetained,
                earliestExpiresAtWall: signOut.pendingEditsExpireAtWall,
                items,
            });
        } catch {
            setPendingEditsSummary(EMPTY_PENDING_SUMMARY);
        }
    }, []);

    useEffect(() => {
        let active = true;
        // Only the first automatic unlock may share the sign-in request. Even
        // if it failed before access verification, a retry must go online.
        let opening = scope.kind === "account" && (autoUnlock || !keyProviderProp);
        const check = scope.kind === "account" && !keyProviderProp && !onVerifyAccess
            ? takeInitialAccountCheck?.(scope.accountId) : undefined;
        providerRef.current = keyProviderProp ?? createWorkspaceKeyProvider({
            onVerifyAccess,
            initialCheck: id => opening && scope.kind === "account" && scope.accountId === id ? check?.() : undefined,
        });
        const ws = createPrivateWorkspace({
            scope,
            schemaEpoch: PRIVATE_WORKSPACE_SCHEMA_EPOCH,
            keyProvider: scope.kind === "account" ? providerRef.current : undefined,
            env,
            persistence: scope.kind === "guest" ? "memory" : persistence,
        });
        ws.onClear(clearParticipantStorage);
        setUnlockError(false);
        ws.onClear(() => { if (active) setLocalTeamRoster(null); });
        workspaceRef.current = ws;
        setLocalTeamRoster(null);

        const updateSnapshot = () => {
            if (!active) return;
            setSnapshot(ws.getSnapshot());
        };

        updateSnapshot();
        // Keep consumers in preparing until all restored roster handles are available.
        const unsubscribe = ws.subscribe((event: WorkspaceEvent) => {
            if (!active) return;
            if (event.type === "remote-signout") handleRemoteSignOut();
            if (event.type === "locked" && event.reason === "remote") setUnlockError(true);
            if (!opening && (!pendingUnlock.current || ws.getState() !== "unlocked")) updateSnapshot();
            if (event.type === "locked" || event.type === "purged") {
                setLocalTeamRoster(null);
                void syncPendingSummary(ws);
            }
        });

        const prepare = async () => {
            if (opening) {
                // unlock awaits preparation and observes any lock or sign-out during it.
                const pending = ws.unlock({ permissionEndsAtWall });
                pendingUnlock.current = pending;
                try {
                    await pending;
                } catch {
                    if (active) setUnlockError(true);
                } finally {
                    opening = false;
                    if (pendingUnlock.current === pending) pendingUnlock.current = null;
                }
            } else {
                await ws.prepare();
                if (active && permissionEndsAtWall !== null) ws.setPermissionDeadline(permissionEndsAtWall);
            }
            if (!active) return;
            updateSnapshot();
            await syncPendingSummary(ws);
        };
        void prepare();

        return () => {
            active = false;
            pendingUnlock.current = null;
            unsubscribe();
            clearParticipantStorage();
            ws.dispose();
            if (workspaceRef.current === ws) {
                workspaceRef.current = null;
            }
        };
    }, [
        autoUnlock,
        keyProviderProp,
        env,
        permissionEndsAtWall,
        persistence,
        scope,
        syncPendingSummary,
        takeInitialAccountCheck,
    ]);

    useEffect(() => {
        const ws = workspaceRef.current;
        if (!ws || snapshot.state !== "unlocked") {
            return;
        }
        // Record expiry is scheduled independently. Keep the clock rollback
        // safeguard current without tracking user input or re-rendering the app.
        const interval = setInterval(() => ws.enforce(), 60_000);
        return () => clearInterval(interval);
    }, [snapshot.state]);

    const unlock = useCallback(
        async (options?: { permissionEndsAtWall?: number | null }) => {
            const ws = workspaceRef.current;
            if (!ws) throw new WorkspaceError("not-ready");
            if (pendingUnlock.current) return pendingUnlock.current;
            setUnlockError(false);
            const pending = ws.unlock(options ?? (permissionEndsAtWall === null ? {} : { permissionEndsAtWall }));
            pendingUnlock.current = pending;
            const handles = await pending.catch(error => {
                if (workspaceRef.current === ws) setUnlockError(true);
                throw error;
            }).finally(() => {
                if (pendingUnlock.current === pending) pendingUnlock.current = null;
            });
            if (workspaceRef.current !== ws) throw new WorkspaceError("locked");
            setSnapshot(ws.getSnapshot());
            await syncPendingSummary(ws);
            return handles;
        },
        [permissionEndsAtWall, syncPendingSummary],
    );

    const lockNow = useCallback((reason: LockReason = "manual") => {
        const ws = workspaceRef.current;
        if (!ws) return;
        ws.lock(reason);
        setSnapshot(ws.getSnapshot());
    }, []);

    const prepareSignOut = useCallback((): SignOutSummary => {
        const ws = workspaceRef.current;
        if (!ws) {
            return {
                rosterRecords: 0,
                handoffDrafts: 0,
                pendingEditsRetained: 0,
                pendingEditsExpireAtWall: null,
                warn: false,
            };
        }
        return ws.summarizeSignOut();
    }, []);

    const completeSignOut = useCallback(async (): Promise<SignOutResult> => {
        setLocalTeamRoster(null);
        const ws = workspaceRef.current;
        if (!ws) {
            return {
                rosterDiscarded: 0,
                handoffsDiscarded: 0,
                pendingEditsRetained: 0,
            };
        }
        const revoke = ws.getSnapshot().scopeKind === "account";
        const cleanup = ws.signOut();
        const revocation = revoke ? revokeRosterKeys() : undefined;
        const result = await cleanup;
        setSnapshot(ws.getSnapshot());
        await syncPendingSummary(ws);
        await revocation;
        return result;
    }, [syncPendingSummary]);

    const switchAccount = useCallback(
        async (next: {
            accountId: string | null;
            isGuest: boolean;
            keyProvider?: KeyProvider;
        }): Promise<WorkspaceState> => {
            setLocalTeamRoster(null);
            const ws = workspaceRef.current;
            if (!ws) throw new WorkspaceError("not-ready");
            if (next.keyProvider) {
                providerRef.current = next.keyProvider;
            }
            const nextScope = resolveScope(next.isGuest, next.accountId);
            const nextState = await ws.switchScope(nextScope);
            setActiveAccountId(
                nextScope.kind === "account" ? nextScope.accountId : null,
            );
            setSnapshot(ws.getSnapshot());
            await syncPendingSummary(ws);
            return nextState;
        },
        [syncPendingSummary],
    );

    const refreshPendingEdits = useCallback(async () => {
        const ws = workspaceRef.current;
        if (!ws) return EMPTY_PENDING_SUMMARY;
        await syncPendingSummary(ws);
        const signOut = ws.summarizeSignOut();
        const items =
            ws.getState() === "unlocked" && ws.getSnapshot().scopeKind === "account"
                ? await ws.listPendingEdits()
                : [];
        return {
            count: signOut.pendingEditsRetained,
            earliestExpiresAtWall: signOut.pendingEditsExpireAtWall,
            items,
        };
    }, [syncPendingSummary]);

    const putRoster = useCallback(async (workId: string, value: unknown) => {
        const ws = workspaceRef.current;
        if (!ws) throw new WorkspaceError("not-ready");
        const handle = await ws.putRoster(workId, value);
        setSnapshot(ws.getSnapshot());
        return handle;
    }, []);

    const updateRecord = useCallback(async (handle: RecordHandle, value: unknown) => {
        const ws = workspaceRef.current;
        if (!ws) throw new WorkspaceError("not-ready");
        const next = await ws.updateRecord(handle, value);
        setSnapshot(ws.getSnapshot());
        return next;
    }, []);

    const loadRoster = useCallback(async <T,>(handle: RecordHandle): Promise<T> => {
        const ws = workspaceRef.current;
        if (!ws) throw new WorkspaceError("not-ready");
        return ws.load<T>(handle);
    }, []);

    const peekRoster = useCallback(<T,>(handle: RecordHandle): T => {
        const ws = workspaceRef.current;
        if (!ws) throw new WorkspaceError("not-ready");
        return ws.peek<T>(handle);
    }, []);

    const prepareSessionRosterKey = useCallback(async (sessionId: string) => {
        const ws = workspaceRef.current;
        if (!ws) throw new WorkspaceError("not-ready");
        await ws.prepareSessionRosterKey(sessionId);
    }, []);

    const prepareRosterKeys = useCallback(async (sessionId: string, classIds?: string[]) => {
        const ws = workspaceRef.current;
        if (!ws) throw new WorkspaceError("not-ready");
        await ws.prepareRosterKeys(sessionId, classIds);
    }, []);

    const listRosterHandles = useCallback(async (sessionId?: string) => {
        const ws = workspaceRef.current;
        if (!ws) throw new WorkspaceError("not-ready");
        return ws.listHandles("roster", sessionId);
    }, []);

    const putPendingEdit = useCallback(
        async (input: {
            workId: string;
            editId: string;
            revision: number;
            value: unknown;
        }) => {
            const ws = workspaceRef.current;
            if (!ws) throw new WorkspaceError("not-ready");
            const handle = await ws.putPendingEdit(input);
            await syncPendingSummary(ws);
            return handle;
        },
        [syncPendingSummary],
    );

    const discardRecord = useCallback(
        async (handle: RecordHandle) => {
            const ws = workspaceRef.current;
            if (!ws) throw new WorkspaceError("not-ready");
            await ws.discard(handle);
            await syncPendingSummary(ws);
        },
        [syncPendingSummary],
    );

    const onClear = useCallback((hook: () => void) => {
        const ws = workspaceRef.current;
        if (!ws) return () => {};
        return ws.onClear(hook);
    }, []);

    const storageFailureWarning = useMemo(
        () => warningMessageFor(snapshot.warnings),
        [snapshot.warnings],
    );

    useEffect(() => {
        if (!auth?.registerBeforeSignOut) return;
        return auth.registerBeforeSignOut(async () => {
            await completeSignOut();
        });
    }, [auth, completeSignOut]);

    const value = useMemo<PrivateWorkspaceContextValue>(
        () => ({
            workspace: workspaceRef.current,
            schemaEpoch: PRIVATE_WORKSPACE_SCHEMA_EPOCH,
            state: snapshot.state,
            isLocked: snapshot.state !== "unlocked",
            isGuest: snapshot.scopeKind === "guest",
            accountId: snapshot.scopeKind === "account" ? activeAccountId : null,
            snapshot,
            storageFailureWarning,
            pendingEditsSummary,
            localTeamRoster,
            setLocalTeamRoster,
            unlock,
            lockNow,
            prepareSignOut,
            completeSignOut,
            switchAccount,
            refreshPendingEdits,
            prepareSessionRosterKey,
            prepareRosterKeys,
            putRoster,
            updateRecord,
            loadRoster,
            peekRoster,
            listRosterHandles,
            putPendingEdit,
            discardRecord,
            onClear,
        }),
        [
            activeAccountId,
            localTeamRoster,
            completeSignOut,
            discardRecord,
            listRosterHandles,
            loadRoster,
            lockNow,
            onClear,
            peekRoster,
            pendingEditsSummary,
            prepareSignOut,
            putPendingEdit,
            prepareSessionRosterKey,
            prepareRosterKeys,
            putRoster,
            refreshPendingEdits,
            snapshot,
            storageFailureWarning,
            switchAccount,
            unlock,
            updateRecord,
        ],
    );

    return (
        <PrivateWorkspaceContext.Provider value={value}>
            {children}
            {snapshot.state === "unavailable" && (
                <p role="alert" className="fixed inset-x-4 bottom-4 z-50 mx-auto max-w-lg rounded border border-line bg-accent p-4 text-text shadow-lg">
                    This browser can’t open private data. Use a current browser and a secure connection (HTTPS).
                </p>
            )}
            {unlockError && snapshot.state === "locked" && (
                <div role="alert" className="fixed inset-x-4 bottom-4 z-50 mx-auto flex max-w-lg items-center gap-3 rounded border border-line bg-accent p-4 text-text shadow-lg">
                    Couldn’t load your private data. Check your connection and try again.
                    <button type="button" className="min-h-11 rounded bg-primary px-4 font-medium text-onAction"
                        onClick={() => void unlock().catch(() => {})}>Retry</button>
                </div>
            )}
        </PrivateWorkspaceContext.Provider>
    );
}

export function usePrivateWorkspace(): PrivateWorkspaceContextValue {
    const context = useContext(PrivateWorkspaceContext);
    return context ?? DEFAULT_FALLBACK_CONTEXT;
}
