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
    type Countdowns,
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

export function createWorkspaceKeyProvider(options?: {
    onVerifyAccess?: (accountId: string) => Promise<void>;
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
    countdowns: Countdowns;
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
    putRoster: (workId: string, value: unknown) => Promise<RecordHandle>;
    updateRecord: (handle: RecordHandle, value: unknown) => Promise<RecordHandle>;
    loadRoster: <T = unknown>(handle: RecordHandle) => Promise<T>;
    peekRoster: <T = unknown>(handle: RecordHandle) => T;
    listRosterHandles: () => Promise<RecordHandle[]>;
    putPendingEdit: (input: {
        workId: string;
        editId: string;
        revision: number;
        value: unknown;
    }) => Promise<RecordHandle>;
    discardRecord: (handle: RecordHandle) => Promise<void>;
    noteActivity: () => void;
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

const EMPTY_COUNTDOWNS: Countdowns = {
    idleMs: null,
    offlineMs: null,
    permissionMs: null,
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
        countdowns: EMPTY_COUNTDOWNS,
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
        noteActivity: () => {},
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
    providerRef.current = keyProviderProp ?? createWorkspaceKeyProvider({ onVerifyAccess });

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
    const [countdowns, setCountdowns] = useState<Countdowns>(EMPTY_COUNTDOWNS);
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
            setCountdowns(ws.countdowns());
        };

        updateSnapshot();
        // Keep consumers in preparing until all restored roster handles are available.
        let opening = scope.kind === "account" && (autoUnlock || !keyProviderProp);
        const unsubscribe = ws.subscribe((event: WorkspaceEvent) => {
            if (!active) return;
            // Unmount views holding copies of roster data before asynchronous storage cleanup.
            if (event.type === "roster-expired" && scope.kind === "account") {
                ws.lock("roster-expired");
                return;
            }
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
                } catch (error) {
                    if (active && !(error instanceof WorkspaceError && error.code === "locked")) {
                        setUnlockError(true);
                    }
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
    ]);

    useEffect(() => {
        const ws = workspaceRef.current;
        if (!ws || snapshot.state !== "unlocked") {
            return;
        }
        const onInput = () => {
            ws.noteActivity();
            setCountdowns(ws.countdowns());
        };
        if (typeof window !== "undefined") {
            window.addEventListener("keydown", onInput, { passive: true });
            window.addEventListener("pointerdown", onInput, { passive: true });
            window.addEventListener("touchstart", onInput, { passive: true });
        }
        const interval = setInterval(() => {
            ws.enforce();
            setCountdowns(ws.countdowns());
            setSnapshot(ws.getSnapshot());
        }, 1000);
        return () => {
            clearInterval(interval);
            if (typeof window !== "undefined") {
                window.removeEventListener("keydown", onInput);
                window.removeEventListener("pointerdown", onInput);
                window.removeEventListener("touchstart", onInput);
            }
        };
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
            setCountdowns(ws.countdowns());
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
        setCountdowns(ws.countdowns());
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
        setCountdowns(ws.countdowns());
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
            setCountdowns(ws.countdowns());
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

    const listRosterHandles = useCallback(async () => {
        const ws = workspaceRef.current;
        if (!ws) throw new WorkspaceError("not-ready");
        return ws.listHandles("roster");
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

    const noteActivity = useCallback(() => {
        workspaceRef.current?.noteActivity();
    }, []);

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
            isLocked: snapshot.state === "locked" || snapshot.state === "preparing",
            isGuest: snapshot.scopeKind === "guest",
            accountId: snapshot.scopeKind === "account" ? activeAccountId : null,
            snapshot,
            countdowns,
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
            putRoster,
            updateRecord,
            loadRoster,
            peekRoster,
            listRosterHandles,
            putPendingEdit,
            discardRecord,
            noteActivity,
            onClear,
        }),
        [
            activeAccountId,
            localTeamRoster,
            completeSignOut,
            countdowns,
            discardRecord,
            listRosterHandles,
            loadRoster,
            lockNow,
            noteActivity,
            onClear,
            peekRoster,
            pendingEditsSummary,
            prepareSignOut,
            putPendingEdit,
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
            {unlockError && snapshot.state === "locked" && (
                <p role="alert" className="fixed bottom-4 left-4 z-50 rounded-xl bg-white p-4 shadow-lg">
                    Workspace still locked. Check your connection and try unlocking again.
                </p>
            )}
        </PrivateWorkspaceContext.Provider>
    );
}

export function usePrivateWorkspace(): PrivateWorkspaceContextValue {
    const context = useContext(PrivateWorkspaceContext);
    return context ?? DEFAULT_FALLBACK_CONTEXT;
}
