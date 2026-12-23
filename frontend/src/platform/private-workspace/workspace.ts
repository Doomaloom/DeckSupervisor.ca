import { ClockGuard, CLOCK_TOLERANCE_MS, Countdown } from "./clock";
import { type Environment, resolveEnvironment } from "./env";
import { type ErrorCode, WorkspaceError } from "./errors";
import { Keyring, type KeyProvider } from "./keys";
import { LockController } from "./lockController";
import { FORMAT_VERSION, Sealer, type SlotBinding, fromBase64, toBase64 } from "./sealing";
import {
    IndexedDbStore,
    MemoryStore,
    type RecordStore,
    StoreError,
    type StoredRecord,
    storageKeyOf,
    validateRecord,
} from "./stores";
import {
    type Countdowns,
    LIMITS,
    type LockReason,
    type PendingEditInfo,
    type Purpose,
    type PurgeReason,
    type RecordHandle,
    type Scope,
    type SealedHandoff,
    type SignOutResult,
    type SignOutSummary,
    type StorageFailure,
    type StorageKind,
    type WarningCode,
    type WorkspaceEvent,
    type WorkspaceSnapshot,
    type WorkspaceState,
} from "./types";

export interface WorkspaceOptions {
    readonly scope: Scope;
    /** Data version. Stores written under another epoch (or by the old system) are ignored and purged. */
    readonly schemaEpoch: string;
    /** Required for account scope. */
    readonly keyProvider?: KeyProvider;
    readonly env?: Partial<Environment>;
    /** "memory" skips IndexedDB deliberately (no warning). Guests are always memory only. */
    readonly persistence?: "indexeddb" | "memory";
    readonly tabId?: string;
}

interface HandleEntry {
    readonly key: string;
    readonly purpose: Purpose;
    readonly workId: string;
    readonly recordId: string;
    revision: number;
    // This hint stays in the unlocked handle map. Never trust a session ID from storage metadata.
    rosterHint?: { sessionId: string; iv: string };
}

interface Tracked {
    readonly purpose: Purpose;
    readonly accountId: string;
    readonly createdAtWall: number;
    readonly expiresAtWall: number;
    readonly life: Countdown;
    keyLife?: Countdown;
    /** True once the timestamps were proven by a successful authenticated decrypt (or written by this page). */
    authenticated: boolean;
}

const SWEEP_LOCK = "cob-private-workspace:sweep";
const SIGN_OUT_MARKER = "signOutPurge";
const presenceName = (accountId: string) => `cob-private-workspace:live:${accountId}`;
const PERSIST_GAP_MS = 60_000;
// Strict machine formats only: a UUID, or hex / base64url of at least 128 bits at a fixed length.
const OPAQUE_ID =
    /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|[0-9a-f]{32}|[0-9a-f]{48}|[0-9a-f]{64}|[A-Za-z0-9_-]{22}|[A-Za-z0-9_-]{32}|[A-Za-z0-9_-]{43})$/i;
// Account IDs come from PostgreSQL UUID columns, which accept UUID values without
// RFC version/variant bits. Work and edit IDs still use the strict token check.
const ACCOUNT_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GUEST_ACCOUNT = "guest";

function rosterSession(value: unknown): string | undefined {
    if (!value || typeof value !== "object" || !("sessionId" in value)) return;
    const id = value.sessionId;
    return typeof id === "string" && OPAQUE_ID.test(id) ? id : undefined;
}

function fail(code: ErrorCode): never {
    throw new WorkspaceError(code);
}

/**
 * Format check only, not proof of opacity: the caller must generate identifiers randomly. The strict
 * formats refuse ordinary names, e-mail addresses and short or punctuated text.
 */
function assertOpaque(id: string): void {
    if (typeof id !== "string" || !OPAQUE_ID.test(id)) fail("invalid-argument");
}

function assertAccountId(id: string): void {
    if (typeof id !== "string" || (!ACCOUNT_UUID.test(id) && !OPAQUE_ID.test(id))) fail("invalid-argument");
}

export class PrivateWorkspace {
    private readonly env: Environment;
    private readonly guard: ClockGuard;
    private readonly locker: LockController;
    private readonly keyring: Keyring | null;
    private readonly sealer: Sealer | null;
    private readonly memory = new MemoryStore();
    private primary: RecordStore | null = null;
    private degraded = false;

    private scope: Scope | null;
    private readonly epoch: string;
    private readonly provider: KeyProvider | undefined;
    private readonly persistence: "indexeddb" | "memory";

    private state: WorkspaceState = "preparing";
    private generation = 0;
    private preparePromise: Promise<WorkspaceState> | null = null;

    private readonly handles = new Map<string, HandleEntry>();
    private readonly handleByKey = new Map<string, string>();
    private readonly rosterReleases = new Map<string, ReturnType<PrivateWorkspace["requestKey"]>>();
    private readonly plain = new Map<string, unknown>();
    private readonly tracked = new Map<string, Tracked>();
    private permission: Countdown | null = null;
    private permissionAtWall: number | null = null;
    private expiryTimer: unknown = null;

    private readonly listeners = new Set<(event: WorkspaceEvent) => void>();
    private readonly warningCodes: WarningCode[] = [];
    private readonly clearHooks = new Set<() => void>();
    private readonly inflight = new Set<Promise<unknown>>();
    private disposed = false;
    private signingOut = false;
    private lastPurgeFailed = false;
    private scopeVersion = 0;
    private presenceToken = 0;
    private presenceRelease: (() => void) | null = null;
    private lastPersist = Number.NEGATIVE_INFINITY;
    private unsubscribePage: (() => void) | null = null;

    constructor(options: WorkspaceOptions) {
        if (options.scope.kind === "account") assertAccountId(options.scope.accountId);
        if (options.scope.kind === "account" && !options.keyProvider) fail("invalid-argument");
        this.scope = options.scope;
        this.epoch = options.schemaEpoch;
        this.provider = options.keyProvider;
        this.persistence = options.persistence ?? "indexeddb";
        this.env = resolveEnvironment(options.env);
        this.guard = new ClockGuard(this.env.clock, (anomaly) => {
            this.warn(anomaly.kind === "rollback" ? "clock-rollback" : "clock-jump", anomaly.kind === "rollback" ? "rollback" : "forward");
            // Persist the mark now so a reload after a rollback finds it.
            void this.persistHighWater();
        });
        this.sealer = this.env.crypto ? new Sealer(this.env.crypto) : null;
        this.keyring = this.env.crypto ? new Keyring(this.guard, this.env.crypto) : null;
        this.locker = new LockController({
            createChannel: this.env.createChannel,
            tabId: options.tabId ?? this.randomId(),
            onInvalidation: (kind) => {
                if (this.scope?.kind === "account") this.lock("remote");
                // Auth bootstrap can still be pending while a guest workspace is mounted.
                if (kind === "signout") this.emit({ type: "remote-signout" });
            },
            onCrossTabUnavailable: () => this.warn("cross-tab-unavailable"),
        });
    }

    // ---------------------------------------------------------------- observation

    getState(): WorkspaceState {
        return this.state;
    }

    getWarnings(): readonly WarningCode[] {
        return [...this.warningCodes];
    }

    storageKind(): StorageKind {
        if (this.state === "unavailable") return "none";
        return this.primary && !this.degraded && this.scope?.kind !== "guest" ? "indexeddb" : "memory";
    }

    /** Plain serialisable status: codes, counts and booleans only. Safe for shared state. */
    getSnapshot(): WorkspaceSnapshot {
        return {
            state: this.state,
            scopeKind: this.scope ? this.scope.kind : "none",
            storage: this.storageKind(),
            crossTab: this.locker.crossTab,
            warnings: this.getWarnings(),
        };
    }

    toJSON(): WorkspaceSnapshot {
        return this.getSnapshot();
    }

    subscribe(listener: (event: WorkspaceEvent) => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    /** Register cleanup for things the library cannot see (print previews, object URLs). */
    onClear(hook: () => void): () => void {
        this.clearHooks.add(hook);
        return () => this.clearHooks.delete(hook);
    }

    countdowns(): Countdowns {
        return { permissionMs: this.permission ? Math.max(0, this.permission.remaining()) : null };
    }

    /** Resolves when background purges queued so far have finished. */
    async settled(): Promise<void> {
        while (this.inflight.size > 0) await Promise.allSettled([...this.inflight]);
    }

    // ---------------------------------------------------------------- startup

    /** Must be awaited before anything renders. Nothing is readable until it resolves. */
    prepare(): Promise<WorkspaceState> {
        this.preparePromise ??= this.runPrepare();
        return this.preparePromise;
    }

    private async runPrepare(): Promise<WorkspaceState> {
        this.setState("preparing");
        const startGeneration = this.generation;
        try {
            if (!this.env.crypto || !this.sealer) {
                this.setState("unavailable");
                return this.state;
            }
            this.locker.attach();
            this.holdPresence();
            this.unsubscribePage ??= this.env.page.subscribe(() => this.enforce());
            await this.openStorage();
            await this.withSweepLock(() => this.sweep());
            if (this.scope?.kind === "guest") {
                // A guest only purges what earlier sessions left behind; it never writes a record.
                this.primary?.close();
                this.primary = null;
            }
            this.scheduleExpiry();
        } catch {
            // Never leave the service half-prepared: nothing readable, nothing writable.
            this.setState("unavailable");
            return this.state;
        }
        if (this.generation !== startGeneration || this.disposed) {
            this.setState("locked");
        } else if (this.scope?.kind === "guest") {
            this.setState("unlocked");
        } else {
            this.setState("locked");
        }
        return this.state;
    }

    private async openStorage(): Promise<void> {
        if (this.persistence === "memory") return;
        if (!this.env.indexedDB) {
            this.warn("storage-unavailable", "unsupported");
            return;
        }
        try {
            const store = await IndexedDbStore.open(this.env.indexedDB);
            store.onLost = () => {
                // Another tab upgraded the database, or the browser closed the connection: memory only from now on.
                if (this.primary === store) this.primary = null;
                this.warn("storage-unavailable", "io");
            };
            this.primary = store;
        } catch (error) {
            this.primary = null;
            this.warn("storage-unavailable", error instanceof StoreError ? error.reason : "open-error");
        }
    }

    /** A shared Web Lock held for the life of an account-scope workspace: other tabs can tell a live account from an abandoned one. */
    private holdPresence(): void {
        this.releasePresence();
        const locks = this.env.locks;
        if (!locks || this.scope?.kind !== "account") return;
        const token = ++this.presenceToken;
        void locks
            .request(presenceName(this.scope.accountId), { mode: "shared" }, () =>
                token !== this.presenceToken
                    ? Promise.resolve()
                    : new Promise<void>((resolve) => {
                          this.presenceRelease = resolve;
                      }),
            )
            .catch(() => undefined);
    }

    private releasePresence(): void {
        this.presenceToken++;
        this.presenceRelease?.();
        this.presenceRelease = null;
    }

    /** True only when Web Locks prove that no tab of that account is alive. Unknown means "not abandoned". */
    private async isAbandoned(accountId: string): Promise<boolean> {
        const locks = this.env.locks;
        if (!locks) return false;
        try {
            return await locks.request(presenceName(accountId), { mode: "exclusive", ifAvailable: true }, (lock) => lock !== null);
        } catch {
            return false;
        }
    }

    private async withSweepLock<T>(work: () => Promise<T>): Promise<T> {
        const locks = this.env.locks;
        if (!locks) {
            if (!this.warningCodes.includes("locks-unavailable")) this.warn("locks-unavailable");
            return work();
        }
        return locks.request(SWEEP_LOCK, { mode: "exclusive" }, work);
    }

    /** Purge expired, foreign-epoch, foreign-scope, corrupt and unknown-version bytes. */
    private async sweep(): Promise<void> {
        const store = this.primary;
        if (!store) return;
        let entries: Array<[string, unknown]>;
        try {
            entries = await store.entries();
        } catch {
            this.warn("storage-unavailable", "io");
            this.primary = null;
            return;
        }
        const parsed = entries.map(([key, raw]) => ({ key, raw, result: validateRecord(raw) }));
        const persisted = await store.getMeta("highWater").catch(() => undefined);
        let witness = typeof persisted === "number" ? persisted : 0;
        for (const p of parsed) {
            if (p.result.kind === "ok") witness = Math.max(witness, p.result.record.createdAtWall);
        }
        const rawWall = this.guard.rawWall();
        const rolledBack = witness > 0 && rawWall < witness - CLOCK_TOLERANCE_MS;
        if (rolledBack) {
            this.warn("clock-rollback", "rollback");
        } else {
            this.guard.mergeHighWater(witness);
        }
        const account = this.scope?.kind === "account" ? this.scope.accountId : null;
        const afterFailedSignOut = (await store.getMeta(SIGN_OUT_MARKER).catch(() => undefined)) === 1;
        const doomed: Array<{ key: string; reason: PurgeReason; purpose: Purpose | "unknown" }> = [];
        const abandoned = new Map<string, boolean>();
        const abandonedCached = async (accountId: string): Promise<boolean> => {
            if (!abandoned.has(accountId)) abandoned.set(accountId, await this.isAbandoned(accountId));
            return abandoned.get(accountId)!;
        };
        for (const { key, result } of parsed) {
            if (rolledBack) {
                doomed.push({ key, reason: "clock-rollback", purpose: result.kind === "ok" ? result.record.purpose : "unknown" });
                continue;
            }
            if (result.kind === "unknown-version") {
                doomed.push({ key, reason: "unknown-version", purpose: "unknown" });
                continue;
            }
            if (result.kind === "corrupt") {
                doomed.push({ key, reason: "corrupt", purpose: "unknown" });
                continue;
            }
            const record = result.record;
            const purpose = record.purpose;
            if (storageKeyOf(record) !== key || record.expiresAtWall - record.createdAtWall > LIMITS[purpose]) {
                doomed.push({ key, reason: "corrupt", purpose });
            } else if (record.schemaEpoch !== this.epoch) {
                doomed.push({ key, reason: "foreign-epoch", purpose });
            } else if (record.expiresAtWall - this.guard.wall() <= 0) {
                doomed.push({ key, reason: "expired", purpose });
            } else if (purpose !== "pending_edits" && record.accountId !== account) {
                // Another account's roster or handoff is never readable here (no key, wrong AAD). It is removed
                // only when it is provably abandoned (no tab of that account holds the presence lock); while that
                // account may still be using it, a different scope leaves it alone. Its own sign-out and expiry
                // remove it otherwise. Another account's pending edits stay isolated until their own expiry (D30).
                if (await abandonedCached(record.accountId)) {
                    doomed.push({ key, reason: afterFailedSignOut ? "sign-out" : "foreign-scope", purpose });
                }
            } else if (purpose !== "pending_edits" && afterFailedSignOut) {
                doomed.push({ key, reason: "sign-out", purpose });
            } else {
                this.track(key, record, false);
            }
        }
        await this.deleteFromStores(doomed);
        if (afterFailedSignOut && !this.lastPurgeFailed) await store.setMeta(SIGN_OUT_MARKER, null).catch(() => undefined);
        if (rolledBack) this.guard.resetTo(rawWall);
        await this.persistHighWater();
    }

    // ---------------------------------------------------------------- state, lock

    private setState(next: WorkspaceState): void {
        if (this.state === next) return;
        this.state = next;
        this.emit({ type: "state", state: next });
    }

    /** Synchronous: when this returns, no key, handle or decrypted value remains in the library. */
    lock(reason: LockReason = "manual"): void {
        const announce = this.scope?.kind === "account" && this.state === "unlocked"
            && reason !== "remote" && reason !== "sign-out" && reason !== "dispose";
        this.lockLocally(reason);
        if (announce) this.locker.announceLock();
    }

    private lockLocally(reason: LockReason): void {
        const wasUnlocked = this.state === "unlocked";
        this.generation++;
        this.rosterReleases.clear();
        this.keyring?.clear();
        this.plain.clear();
        this.handles.clear();
        this.handleByKey.clear();
        if (this.scope?.kind === "guest") {
            // A guest has no recovery: the sealed bytes go with the keys.
            void this.memory.clear();
            this.tracked.clear();
        }
        this.runClearHooks();
        if (this.state === "unlocked") this.setState("locked");
        if (wasUnlocked) this.emit({ type: "locked", reason });
        void this.persistHighWater();
    }

    /**
     * The provider uses `assertAccess` to verify online that the signed-in account still has access.
     * The server checks expiry and current permission before releasing each roster key again.
     * Returns fresh handles for the roster records that survived.
     */
    async unlock(options: { permissionEndsAtWall?: number | null } = {}): Promise<RecordHandle[]> {
        const generation = this.generation;
        await this.prepare();
        this.sameGeneration(generation);
        this.requireReady();
        if (this.state === "unlocked") return this.listHandles("roster");
        if (this.state !== "locked") fail("locked");
        const scope = this.scope;
        if (!scope) fail("not-ready");
        if (scope.kind === "account") {
            if (!this.env.page.isOnline()) fail("offline");
            await this.provider?.assertAccess?.(scope.accountId);
            if (generation !== this.generation) fail("locked");
        }
        if (options.permissionEndsAtWall !== undefined) this.setPermissionDeadline(options.permissionEndsAtWall);
        this.setState("unlocked");
        try {
            return await this.restoreRoster(generation);
        } catch (error) {
            if (generation === this.generation) this.lockLocally("manual");
            throw error;
        }
    }

    private async restoreRoster(generation: number): Promise<RecordHandle[]> {
        const records = await this.ownRecords("roster");
        this.sameGeneration(generation);
        const byWork = new Map<string, typeof records>();
        for (const item of records) {
            const list = byWork.get(item.record.workId) ?? [];
            list.push(item);
            byWork.set(item.record.workId, list);
        }
        const handles: RecordHandle[] = [];
        const denied = await this.prepareRosterBatch([...byWork.keys()], generation);
        // Keep key releases sequential. Only overlap local reads and verification
        // for records with an authorized key, preserving their original order.
        const pending: typeof records = [];
        const verify = async () => {
            const loaded = await Promise.all(pending.map(async item => {
                this.sameGeneration(generation);
                const handle = this.adoptHandle(item.key, item.record);
                try {
                    await this.load(handle);
                    return handle;
                } catch (error) {
                    this.sameGeneration(generation);
                    if (!(error instanceof WorkspaceError) || error.code !== "integrity-failure") throw error;
                    return null;
                }
            }));
            this.sameGeneration(generation);
            for (const handle of loaded) if (handle) handles.push(handle);
            pending.length = 0;
        };
        for (const [workId, items] of byWork) {
            this.sameGeneration(generation);
            try {
                if (denied.has(workId)) fail("key-denied");
                await this.ensureKey("roster", workId, false);
            } catch (error) {
                this.sameGeneration(generation);
                if (!(error instanceof WorkspaceError) ||
                    !["key-missing", "key-expired", "key-denied"].includes(error.code)) throw error;
                await this.retire(items.map((i) => ({ key: i.key, purpose: "roster" as const })), "key-unavailable");
                continue;
            }
            for (const item of items) {
                pending.push(item);
                if (pending.length === 4) await verify();
            }
        }
        if (pending.length) await verify();
        this.sameGeneration(generation);
        return handles;
    }

    /** Earliest known end of the person's permission (e.g. coverage end). Shortens roster and handoff lifetimes. */
    setPermissionDeadline(atWall: number | null): void {
        this.permissionAtWall = atWall;
        this.permission = atWall === null ? null : new Countdown(this.guard, atWall - this.guard.wall());
        this.enforce();
    }

    /** Evaluate every deadline now. Called before every read and on every resume signal. */
    enforce(): void {
        if (this.disposed || this.state === "preparing") return;
        this.guard.observe();
        this.maybePersistHighWater();
        this.keyring?.prune();
        this.expireDue();
        this.scheduleExpiry();
    }

    // ---------------------------------------------------------------- records

    private requireReady(): void {
        if (this.signingOut || this.disposed || this.state === "preparing" || this.scope === null) fail("not-ready");
        if (this.state === "unavailable") fail("unavailable");
    }

    private requireUnlocked(): number {
        this.enforce();
        this.requireReady();
        if (this.state !== "unlocked") fail("locked");
        return this.generation;
    }

    private requireAccount(): string {
        if (this.scope?.kind !== "account") fail("guest-not-allowed");
        return this.scope.accountId;
    }

    private accountId(): string {
        return this.scope?.kind === "account" ? this.scope.accountId : GUEST_ACCOUNT;
    }

    async putRoster(workId: string, value: unknown): Promise<RecordHandle> {
        const generation = this.requireUnlocked();
        assertOpaque(workId);
        const key = await this.ensureKey("roster", workId, true);
        this.sameGeneration(generation);
        const now = this.guard.wall();
        const expires = this.cappedExpiry("roster", now, key.expiresAtWall);
        return this.commitNew("roster", workId, this.randomId(), 1, value, key, now, expires, generation);
    }

    /** Write a new revision. Never moves the original expiry. */
    async updateRecord(handle: RecordHandle, value: unknown): Promise<RecordHandle> {
        const generation = this.requireUnlocked();
        const entry = this.resolve(handle);
        const stored = await this.readOwn(entry.key);
        this.sameGeneration(generation);
        if (!stored) fail("handle-revoked");
        this.assertAlive(entry.key);
        const key = await this.ensureKey(entry.purpose, entry.workId, false);
        this.sameGeneration(generation);
        await this.authenticate(entry.key, stored, key);
        this.sameGeneration(generation);
        return this.commitNew(
            entry.purpose,
            entry.workId,
            entry.recordId,
            stored.revision + 1,
            value,
            key,
            stored.createdAtWall,
            stored.expiresAtWall,
            generation,
            handle.id,
        );
    }

    /** Render-time accessor: the decrypted value for a live handle, or a typed failure. Do not store the result. */
    peek<T = unknown>(handle: RecordHandle): T {
        this.requireUnlocked();
        const entry = this.resolve(handle);
        this.assertAlive(entry.key);
        if (!this.plain.has(handle.id)) fail("not-ready");
        return this.plain.get(handle.id) as T;
    }

    /** Decrypt (releasing the key if needed) and cache for `peek`. */
    async load<T = unknown>(handle: RecordHandle): Promise<T> {
        const generation = this.requireUnlocked();
        const entry = this.resolve(handle);
        const stored = await this.readOwn(entry.key);
        this.sameGeneration(generation);
        if (!stored) fail("handle-revoked");
        this.assertAlive(entry.key);
        const key = await this.ensureKey(entry.purpose, entry.workId, false);
        this.sameGeneration(generation);
        // The stored deadline is authenticated. Apply a shorter live grant separately.
        const tracked = this.tracked.get(entry.key);
        if (tracked && entry.purpose === "roster" && key.life.remaining() < (tracked.keyLife ?? tracked.life).remaining()) {
            tracked.keyLife = key.life;
            this.scheduleExpiry();
        }
        try {
            const value = await this.sealer!.open(key.key, this.slotOf(stored), stored.iv, stored.ciphertext);
            this.sameGeneration(generation);
            this.assertAlive(entry.key);
            entry.revision = stored.revision;
            if (entry.purpose === "roster") {
                const sessionId = rosterSession(value);
                entry.rosterHint = sessionId ? { sessionId, iv: toBase64(stored.iv) } : undefined;
            }
            if (tracked) tracked.authenticated = true;
            this.plain.set(handle.id, value);
            return value as T;
        } catch (error) {
            if (error instanceof WorkspaceError && error.code === "integrity-failure") {
                await this.retire([{ key: entry.key, purpose: entry.purpose }], "integrity-failure");
            }
            throw error;
        }
    }

    /** Roster or handoff handles for this account (records that survived a reload, after unlock). */
    async listHandles(purpose: "roster" | "handoff", sessionId?: string): Promise<RecordHandle[]> {
        const generation = this.requireUnlocked();
        const records = await this.ownRecords(purpose);
        this.sameGeneration(generation);
        return records.flatMap(item => {
            const handle = this.adoptHandle(item.key, item.record);
            const known = this.handles.get(handle.id)?.rosterHint?.sessionId;
            // Always inspect unknown records and changes discovered in another tab.
            return sessionId && known && known !== sessionId ? [] : [handle];
        });
    }

    remainingMs(handle: RecordHandle): number {
        this.requireUnlocked();
        const entry = this.resolve(handle);
        return Math.max(0, this.remaining(entry.key));
    }

    /** Remove a record for good (accepted, discarded, retired). */
    async discard(handle: RecordHandle): Promise<void> {
        this.requireUnlocked();
        const entry = this.resolve(handle);
        await this.retire([{ key: entry.key, purpose: entry.purpose }], "retired");
    }

    // ---- pending edits (D30)

    /** Idempotent by (workId, editId): a retry never creates a second mark and never extends the 24 hours. */
    async putPendingEdit(input: { workId: string; editId: string; revision: number; value: unknown }): Promise<RecordHandle> {
        const generation = this.requireUnlocked();
        const accountId = this.requireAccount();
        assertOpaque(input.workId);
        assertOpaque(input.editId);
        if (!Number.isInteger(input.revision) || input.revision < 0) fail("invalid-argument");
        const key = await this.ensureKey("pending_edits", input.workId, true);
        this.sameGeneration(generation);
        const slot = storageKeyOf({ accountId, purpose: "pending_edits", workId: input.workId, recordId: input.editId });
        const existing = await this.readOwn(slot);
        this.sameGeneration(generation);
        let created: number;
        let expires: number;
        if (existing) {
            this.assertAlive(slot);
            await this.authenticate(slot, existing, key);
            this.sameGeneration(generation);
            created = existing.createdAtWall;
            expires = existing.expiresAtWall;
        } else {
            created = this.guard.wall();
            expires = Math.min(created + LIMITS.pending_edits, key.expiresAtWall);
            if (expires <= created) fail("expired");
        }
        return this.commitNew("pending_edits", input.workId, input.editId, input.revision, input.value, key, created, expires, generation);
    }

    async listPendingEdits(): Promise<PendingEditInfo[]> {
        this.requireUnlocked();
        this.requireAccount();
        const records = await this.ownRecords("pending_edits");
        return records
            .sort((a, b) => a.record.createdAtWall - b.record.createdAtWall)
            .map(({ key, record }) => ({
                handle: this.adoptHandle(key, record),
                workId: record.workId,
                editId: record.recordId,
                revision: record.revision,
                expiresAtWall: record.expiresAtWall,
            }));
    }

    // ---- handoffs (D31)

    /** Seal content for a named recipient. Returns the ciphertext for the server plus a local draft handle. */
    async sealHandoff(handoffId: string, value: unknown): Promise<{ handle: RecordHandle; transport: SealedHandoff }> {
        const generation = this.requireUnlocked();
        const accountId = this.requireAccount();
        assertOpaque(handoffId);
        const key = await this.ensureKey("handoff", handoffId, true);
        this.sameGeneration(generation);
        const now = this.guard.wall();
        const expires = this.cappedExpiry("handoff", now, key.expiresAtWall);
        const handle = await this.commitNew("handoff", handoffId, handoffId, 1, value, key, now, expires, generation);
        const stored = await this.readOwn(storageKeyOf({ accountId, purpose: "handoff", workId: handoffId, recordId: handoffId }));
        if (!stored) fail("storage-failure");
        return {
            handle,
            transport: {
                handoffId,
                senderAccountId: accountId,
                schemaEpoch: this.epoch,
                keyRef: stored.keyRef,
                createdAtWall: stored.createdAtWall,
                expiresAtWall: stored.expiresAtWall,
                iv: toBase64(stored.iv),
                ciphertext: toBase64(stored.ciphertext),
            },
        };
    }

    /** Recipient side: the key is released only by the server's claim; the roster then lasts 8 hours from now. */
    async acceptHandoff(sealed: SealedHandoff, rosterWorkId: string): Promise<RecordHandle> {
        const generation = this.requireUnlocked();
        this.requireAccount();
        assertOpaque(rosterWorkId);
        assertOpaque(sealed.handoffId);
        if (sealed.schemaEpoch !== this.epoch) fail("wrong-scope");
        const claimedAt = this.guard.wall();
        // The 15 minutes end exactly at expiresAtWall: a claim at 15:00 fails.
        if (sealed.expiresAtWall - claimedAt <= 0) fail("expired");
        if (sealed.expiresAtWall - sealed.createdAtWall > LIMITS.handoff) fail("invalid-argument");
        const key = await this.ensureKey("handoff", sealed.handoffId, false);
        this.sameGeneration(generation);
        const slot: SlotBinding = {
            accountId: sealed.senderAccountId,
            schemaEpoch: sealed.schemaEpoch,
            purpose: "handoff",
            workId: sealed.handoffId,
            recordId: sealed.handoffId,
            revision: 1,
            keyRef: sealed.keyRef,
            createdAtWall: sealed.createdAtWall,
            expiresAtWall: sealed.expiresAtWall,
        };
        let value: unknown;
        try {
            let iv: Uint8Array<ArrayBuffer>;
            let ciphertext: Uint8Array<ArrayBuffer>;
            try {
                iv = fromBase64(sealed.iv);
                ciphertext = fromBase64(sealed.ciphertext);
            } catch {
                fail("integrity-failure");
            }
            value = await this.sealer!.open(key.key, slot, iv, ciphertext);
        } finally {
            this.keyring?.drop("handoff", sealed.handoffId);
        }
        this.sameGeneration(generation);
        return this.putRoster(rosterWorkId, value);
    }

    // ---------------------------------------------------------------- sign-out and account switch

    /** What a sign-out would discard and keep. Counts only; reads no ciphertext. */
    summarizeSignOut(): SignOutSummary {
        this.enforce();
        const account = this.accountId();
        let rosterRecords = 0;
        let handoffDrafts = 0;
        let pendingEditsRetained = 0;
        let earliest: number | null = null;
        for (const [, t] of this.tracked) {
            if (t.accountId !== account || t.life.remaining() <= 0) continue;
            if (t.purpose === "roster") rosterRecords++;
            else if (t.purpose === "handoff") handoffDrafts++;
            else if (account !== GUEST_ACCOUNT) {
                pendingEditsRetained++;
                earliest = earliest === null ? t.expiresAtWall : Math.min(earliest, t.expiresAtWall);
            }
        }
        return {
            rosterRecords,
            handoffDrafts,
            pendingEditsRetained,
            pendingEditsExpireAtWall: earliest,
            warn: rosterRecords + handoffDrafts + pendingEditsRetained > 0,
        };
    }

    /**
     * Clears names, keys, previews and unsent handoffs; keeps only encrypted pending edits (opaque work ID,
     * revision, expiry, edit ID). Locks first, so nothing is readable even if a deletion fails.
     */
    async signOut(): Promise<SignOutResult> {
        const summary = this.summarizeSignOut();
        this.scopeVersion++;
        this.signingOut = true;
        this.lock("sign-out");
        if (this.scope?.kind === "account") this.locker.announceSignOut();
        await this.preparePromise?.catch(() => undefined);
        this.releasePresence();
        this.permission = null;
        this.permissionAtWall = null;
        const account = this.accountId();
        const doomed = new Map<string, Purpose>();
        for (const [key, t] of this.tracked) {
            if (t.purpose !== "pending_edits") doomed.set(key, t.purpose);
        }
        let swept = { roster: 0, handoff: 0 };
        await this.withSweepLock(async () => {
            // Everything this account has on disk, including records another tab wrote.
            for (const [key, raw] of await this.allEntries()) {
                const result = validateRecord(raw);
                if (result.kind === "ok" && result.record.accountId === account && result.record.purpose !== "pending_edits") {
                    doomed.set(key, result.record.purpose);
                }
            }
            // If a deletion fails, this marker makes the next start purge every roster and handoff record.
            await this.setMarker(1);
            await this.deleteFromStores([...doomed].map(([key, purpose]) => ({ key, purpose, reason: "sign-out" as const })));
            if (!this.lastPurgeFailed) await this.setMarker(null);
            swept = {
                roster: [...doomed.values()].filter((p) => p === "roster").length,
                handoff: [...doomed.values()].filter((p) => p === "handoff").length,
            };
        });
        this.scope = null;
        this.preparePromise = null;
        await this.persistHighWater();
        return {
            rosterDiscarded: Math.max(summary.rosterRecords, swept.roster),
            handoffsDiscarded: Math.max(summary.handoffDrafts, swept.handoff),
            pendingEditsRetained: summary.pendingEditsRetained,
        };
    }

    /** Account switch or new sign-in: clear the old scope completely, then open the new one. */
    async switchScope(next: Scope): Promise<WorkspaceState> {
        if (next.kind === "account") {
            assertAccountId(next.accountId);
            if (!this.provider) fail("invalid-argument");
        }
        if (this.scope !== null) await this.signOut();
        this.scope = next;
        this.signingOut = false;
        this.scopeVersion++;
        this.tracked.clear();
        this.preparePromise = null;
        this.state = "preparing";
        return this.prepare();
    }

    private async setMarker(value: number | null): Promise<void> {
        if (!this.primary) return;
        try {
            await this.primary.setMeta(SIGN_OUT_MARKER, value);
        } catch {
            this.warn("purge-failed");
        }
    }

    dispose(): void {
        if (this.disposed) return;
        this.releasePresence();
        this.lock("dispose");
        this.disposed = true;
        this.locker.detach();
        this.unsubscribePage?.();
        this.cancelExpiryTimer();
        this.primary?.close();
    }

    // ---------------------------------------------------------------- internals

    private emit(event: WorkspaceEvent): void {
        for (const listener of [...this.listeners]) {
            try {
                listener(event);
            } catch {
                /* a faulty listener must not stop locking */
            }
        }
    }

    private warn(code: WarningCode, detail?: StorageFailure | "rollback" | "forward"): void {
        if (!this.warningCodes.includes(code)) this.warningCodes.push(code);
        this.emit({ type: "warning", code, ...(detail ? { detail } : {}) });
    }

    private runClearHooks(): void {
        for (const hook of [...this.clearHooks]) {
            try {
                hook();
            } catch {
                /* hooks cannot be allowed to block a lock */
            }
        }
    }

    private randomId(): string {
        const crypto = this.env.crypto;
        if (crypto?.randomUUID) return crypto.randomUUID();
        const bytes = crypto ? crypto.getRandomValues(new Uint8Array(16)) : new Uint8Array(16).map(() => Math.floor(Math.random() * 256));
        return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    }

    private sameGeneration(generation: number): void {
        if (generation !== this.generation) fail("locked");
    }

    private cappedExpiry(purpose: Purpose, now: number, keyExpiry: number): number {
        let expires = Math.min(now + LIMITS[purpose], keyExpiry);
        if (purpose !== "pending_edits" && this.permissionAtWall !== null) expires = Math.min(expires, this.permissionAtWall);
        if (expires - now <= 0) fail("expired");
        return expires;
    }

    private slotOf(record: StoredRecord): SlotBinding {
        return {
            accountId: record.accountId,
            schemaEpoch: record.schemaEpoch,
            purpose: record.purpose,
            workId: record.workId,
            recordId: record.recordId,
            revision: record.revision,
            keyRef: record.keyRef,
            createdAtWall: record.createdAtWall,
            expiresAtWall: record.expiresAtWall,
        };
    }

    /** Recheck a shared session before a multi-session import writes anything.
     * Even a warm key needs current authority. The subsequent put reuses it. */
    async prepareSessionRosterKey(sessionId: string): Promise<void> {
        this.requireUnlocked();
        this.requireAccount();
        assertOpaque(sessionId);
        await this.requestKey("roster", sessionId, true);
    }

    /** Warm only the keys putRoster will need. An instructor stores a record
     * per class. The responsible supervisor stores one for the whole session. */
    async prepareRosterKeys(sessionId: string, classIds?: string[]): Promise<void> {
        const generation = this.requireUnlocked();
        assertOpaque(sessionId);
        if (!classIds) {
            await this.ensureKey("roster", sessionId, true);
            this.sameGeneration(generation);
            return;
        }
        // Even a single assignment needs the session ID. Until matching has
        // finished, the class is not yet registered in this workspace.
        for (const id of classIds) assertOpaque(id);
        await this.prepareRosterBatch(classIds, generation, sessionId);
    }

    private async prepareRosterBatch(workIds: string[], generation: number, sessionId?: string): Promise<Set<string>> {
        const denied = new Set<string>();
        const provider = this.provider;
        if (this.scope?.kind !== "account" || !provider?.rosterKeys) return denied;
        // Even a single roster needs a per-record decision. An account-wide
        // refusal must leave the encrypted record available for a later retry.
        const accountId = this.requireAccount();
        const keyring = this.keyring!;
        const pending = [...new Set(workIds)].filter(id => !keyring.get("roster", id));
        // The server caps live workspace keys at 100. Restoring older records may
        // encounter additional expired work. A new import must issue atomically.
        const limit = 100;
        if (sessionId && pending.length > limit) fail("invalid-argument");
        for (let start = 0; start < pending.length; start += limit) {
            this.sameGeneration(generation);
            if (!this.env.page.isOnline()) fail("offline");
            const ids = pending.slice(start, start + limit);
            const batch = await provider.rosterKeys({ accountId, schemaEpoch: this.epoch, workIds: ids, sessionId });
            try {
                this.sameGeneration(generation);
                if (batch.length !== ids.length) fail("offline");
                for (const [i, key] of batch.entries()) {
                    this.sameGeneration(generation);
                    if (key === null) {
                        if (sessionId) fail("key-denied");
                        denied.add(ids[i]);
                        continue;
                    }
                    try {
                        await keyring.adopt("roster", ids[i], key);
                    } catch (error) {
                        if (sessionId || !(error instanceof WorkspaceError) || error.code !== "key-expired") throw error;
                        denied.add(ids[i]);
                    }
                }
                this.sameGeneration(generation);
            } finally {
                // Covers lock/account changes between receiving the response and
                // importing its last key, including material not yet adopted.
                for (const key of batch) key?.material.fill(0);
            }
        }
        return denied;
    }

    private async ensureKey(purpose: Purpose, workId: string, create: boolean) {
        const existing = this.keyring!.get(purpose, workId);
        if (existing) return existing;
        if (create || purpose !== "roster" || this.scope?.kind !== "account") {
            return this.requestKey(purpose, workId, create);
        }
        // Several records written in a sibling tab may need the same release.
        // Share only an outstanding read in this unlocked workspace.
        const pending = this.rosterReleases.get(workId);
        if (pending) return pending;
        const release = this.requestKey(purpose, workId, false);
        this.rosterReleases.set(workId, release);
        try {
            return await release;
        } finally {
            if (this.rosterReleases.get(workId) === release) this.rosterReleases.delete(workId);
        }
    }

    private async requestKey(purpose: Purpose, workId: string, create: boolean) {
        const keyring = this.keyring!;
        const generation = this.generation;
        if (this.scope?.kind === "guest") return keyring.generateLocal(purpose, workId);
        const accountId = this.requireAccount();
        const request = { accountId, schemaEpoch: this.epoch, purpose, workId };
        const provider = this.provider ?? fail("invalid-argument");
        let released;
        try {
            if (!this.env.page.isOnline()) fail("offline");
            // Writes issue or retrieve the live key under current authority. The
            // server intentionally makes a missing key indistinguishable from a
            // denied release, so a 403 must never be treated as a missing key.
            released = create ? await provider.create(request) : await provider.release(request);
        } catch (error) {
            throw error instanceof WorkspaceError ? error : new WorkspaceError("offline");
        }
        if (generation !== this.generation) {
            released.material.fill(0);
            fail("locked");
        }
        const entry = await keyring.adopt(purpose, workId, released);
        this.sameGeneration(generation);
        return entry;
    }

    private async commitNew(
        purpose: Purpose,
        workId: string,
        recordId: string,
        revision: number,
        value: unknown,
        key: { key: CryptoKey; keyRef: string; expiresAtWall: number },
        requestedCreatedAtWall: number,
        requestedExpiresAtWall: number,
        generation: number,
        reuseHandleId?: string,
    ): Promise<RecordHandle> {
        const scopeVersion = this.scopeVersion;
        // Whatever the caller asked for, a record never outlives its purpose limit or its key, and never
        // starts in the future of this page's clock.
        const createdAtWall = Math.min(requestedCreatedAtWall, this.guard.wall());
        const expiresAtWall = Math.min(requestedExpiresAtWall, createdAtWall + LIMITS[purpose], key.expiresAtWall);
        const slot: SlotBinding = {
            accountId: this.accountId(),
            schemaEpoch: this.epoch,
            purpose,
            workId,
            recordId,
            revision,
            keyRef: key.keyRef,
            createdAtWall,
            expiresAtWall,
        };
        const sessionId = purpose === "roster" ? rosterSession(value) : undefined;
        const sealed = await this.sealer!.seal(key.key, slot, value);
        this.sameGeneration(generation);
        const record: StoredRecord = { format: FORMAT_VERSION, ...slot, iv: sealed.iv, ciphertext: sealed.ciphertext };
        const storageKey = storageKeyOf(record);
        // Last look before a write: an expired record is never written back.
        if (expiresAtWall - this.guard.wall() <= 0) {
            await this.retire([{ key: storageKey, purpose }], "expired");
            fail("expired");
        }
        await this.writeRecord(storageKey, record);
        if (scopeVersion !== this.scopeVersion && purpose !== "pending_edits") {
            // Signed out while this write was in flight: the roster must not survive the sign-out.
            await this.deleteFromStores([{ key: storageKey, reason: "sign-out", purpose }]);
            fail("locked");
        }
        this.sameGeneration(generation);
        this.track(storageKey, record, true);
        this.scheduleExpiry();
        const handle = this.adoptHandle(storageKey, record, reuseHandleId);
        if (sessionId) this.resolve(handle).rosterHint = { sessionId, iv: toBase64(record.iv) };
        this.plain.set(handle.id, value);
        void this.persistHighWater();
        return handle;
    }

    private async writeRecord(key: string, record: StoredRecord): Promise<void> {
        if (this.primary && !this.degraded && this.scope?.kind !== "guest") {
            try {
                await this.primary.put(key, record);
                return;
            } catch (error) {
                this.degraded = true;
                this.warn("storage-write-failed", error instanceof StoreError ? error.reason : "io");
                await this.primary.delete(key).catch(() => undefined);
            }
        }
        await this.memory.put(key, record);
    }

    private track(key: string, record: StoredRecord, authenticated: boolean): void {
        const previous = this.tracked.get(key);
        if (previous && previous.expiresAtWall === record.expiresAtWall) {
            // Keep the original countdown: it already includes the monotonic reading.
            previous.authenticated ||= authenticated;
            return;
        }
        this.tracked.set(key, {
            purpose: record.purpose,
            accountId: record.accountId,
            createdAtWall: record.createdAtWall,
            expiresAtWall: record.expiresAtWall,
            life: new Countdown(this.guard, record.expiresAtWall - this.guard.wall()),
            authenticated,
        });
    }

    /**
     * Stored timestamps are plaintext metadata. Before they are reused for a re-seal they must be proven
     * by an authenticated decrypt (they are part of the associated data). A failure purges the record.
     */
    private async authenticate(key: string, record: StoredRecord, keyEntry: { key: CryptoKey }): Promise<void> {
        const tracked = this.tracked.get(key);
        if (tracked?.authenticated) {
            // Proven earlier in this page: the stored plaintext copy must still agree with it.
            if (tracked.createdAtWall === record.createdAtWall && tracked.expiresAtWall === record.expiresAtWall) return;
            await this.retire([{ key, purpose: record.purpose }], "integrity-failure");
            fail("integrity-failure");
        }
        try {
            await this.sealer!.open(keyEntry.key, this.slotOf(record), record.iv, record.ciphertext);
        } catch (error) {
            if (error instanceof WorkspaceError && error.code === "integrity-failure") {
                await this.retire([{ key, purpose: record.purpose }], "integrity-failure");
            }
            throw error;
        }
        if (tracked && tracked.createdAtWall === record.createdAtWall && tracked.expiresAtWall === record.expiresAtWall) {
            tracked.authenticated = true;
        } else {
            this.tracked.delete(key);
            this.track(key, record, true);
        }
    }

    private remaining(key: string): number {
        const t = this.tracked.get(key);
        if (!t) return 0;
        let remaining = t.life.remaining();
        if (t.keyLife) remaining = Math.min(remaining, t.keyLife.remaining());
        if (t.purpose !== "pending_edits" && this.permission) remaining = Math.min(remaining, this.permission.remaining());
        return remaining;
    }

    private assertAlive(key: string): void {
        if (this.remaining(key) <= 0) {
            const t = this.tracked.get(key);
            void this.retire([{ key, purpose: t?.purpose ?? "roster" }], "expired");
            fail("expired");
        }
    }

    private adoptHandle(key: string, record: StoredRecord, reuseId?: string): RecordHandle {
        const id = reuseId ?? this.handleByKey.get(key) ?? this.randomId();
        const entry: HandleEntry = { key, purpose: record.purpose, workId: record.workId, recordId: record.recordId, revision: record.revision };
        const previous = this.handles.get(id);
        if (previous?.rosterHint && previous.key === key && previous.revision === record.revision &&
            previous.rosterHint.iv === toBase64(record.iv)) entry.rosterHint = previous.rosterHint;
        this.handles.set(id, entry);
        this.handleByKey.set(key, id);
        return Object.freeze({ id, purpose: record.purpose, workId: record.workId, revision: record.revision });
    }

    private resolve(handle: RecordHandle): HandleEntry {
        const entry = this.handles.get(handle?.id);
        if (!entry) fail("handle-revoked");
        return entry;
    }

    /** Merge both stores; memory (newest writes after a storage failure) wins. */
    private async readOwn(key: string): Promise<StoredRecord | null> {
        let raw: unknown = await this.memory.get(key);
        if (raw === undefined && this.primary) {
            try {
                raw = await this.primary.get(key);
            } catch {
                raw = undefined;
            }
        }
        if (raw === undefined) return null;
        const result = validateRecord(raw);
        if (result.kind === "ok" && storageKeyOf(result.record) !== key) {
            // A value moved to another slot: the slot binding is broken even if the bytes are intact.
            await this.retire([{ key, purpose: result.record.purpose }], "integrity-failure");
            fail("integrity-failure");
        }
        if (result.kind !== "ok" || result.record.schemaEpoch !== this.epoch || result.record.accountId !== this.accountId()) {
            await this.deleteFromStores([{ key, reason: result.kind === "ok" ? "foreign-scope" : result.kind === "corrupt" ? "corrupt" : "unknown-version", purpose: "unknown" }]);
            this.forgetKey(key);
            return null;
        }
        const record = result.record;
        if (record.expiresAtWall - record.createdAtWall > LIMITS[record.purpose]) {
            await this.retire([{ key, purpose: record.purpose }], "corrupt");
            fail("integrity-failure"); // a stretched expiry is tampering: never silently start a fresh record
        }
        if (!this.tracked.has(key)) {
            // Written by another tab: a valid record we have not seen yet is tracked, never treated as expired.
            if (record.expiresAtWall - this.guard.wall() <= 0) {
                await this.retire([{ key, purpose: record.purpose }], "expired");
                fail("expired");
            }
            this.track(key, record, false);
        }
        return record;
    }

    private async allEntries(): Promise<Array<[string, unknown]>> {
        const merged = new Map<string, unknown>();
        if (this.primary) {
            try {
                for (const [k, v] of await this.primary.entries()) merged.set(k, v);
            } catch {
                /* memory entries still count */
            }
        }
        for (const [k, v] of await this.memory.entries()) merged.set(k, v);
        return [...merged.entries()];
    }

    private async ownRecords(purpose: Purpose): Promise<Array<{ key: string; record: StoredRecord }>> {
        const account = this.accountId();
        const out: Array<{ key: string; record: StoredRecord }> = [];
        for (const [key, raw] of await this.allEntries()) {
            const result = validateRecord(raw);
            if (result.kind !== "ok") continue;
            const r = result.record;
            if (r.purpose !== purpose || r.accountId !== account || r.schemaEpoch !== this.epoch) continue;
            if (storageKeyOf(r) !== key) {
                void this.retire([{ key, purpose }], "integrity-failure"); // a value moved to another slot
                continue;
            }
            if (this.tracked.has(key) && this.remaining(key) <= 0) continue;
            if (!this.tracked.has(key)) {
                if (r.expiresAtWall - this.guard.wall() <= 0) continue;
                this.track(key, r, false);
            }
            out.push({ key, record: r });
        }
        return out;
    }

    private forgetKey(key: string): void {
        const id = this.handleByKey.get(key);
        if (id) {
            this.handles.delete(id);
            this.plain.delete(id);
            this.handleByKey.delete(key);
        }
        this.tracked.delete(key);
    }

    /** Revoke in memory at once, then remove the bytes. Used for every purge of a known record. */
    private retire(items: Array<{ key: string; purpose: Purpose }>, reason: PurgeReason): Promise<void> {
        const expiredWork = new Set<string>();
        for (const item of items) {
            if (reason === "expired" && item.purpose === "roster" && this.state === "unlocked") {
                const id = this.handleByKey.get(item.key);
                const handle = id && this.handles.get(id);
                if (handle) expiredWork.add(handle.workId);
            }
            this.forgetKey(item.key);
        }
        if (expiredWork.size) this.emit({ type: "roster-expired", workIds: [...expiredWork] });
        if (this.state === "unlocked" && reason === "expired" && items.some(i => i.purpose !== "pending_edits")) this.runClearHooks();
        return this.deleteFromStores(items.map((i) => ({ ...i, reason })));
    }

    private deleteFromStores(items: Array<{ key: string; reason: PurgeReason; purpose: Purpose | "unknown" }>): Promise<void> {
        if (items.length === 0) return Promise.resolve();
        const counts = new Map<string, { reason: PurgeReason; purpose: Purpose | "unknown"; count: number }>();
        for (const item of items) {
            const id = `${item.reason}|${item.purpose}`;
            const entry = counts.get(id) ?? { reason: item.reason, purpose: item.purpose, count: 0 };
            entry.count++;
            counts.set(id, entry);
        }
        const run = (async () => {
            let failed = false;
            for (const item of items) {
                try {
                    await this.memory.delete(item.key);
                    await this.primary?.delete(item.key);
                } catch {
                    failed = true;
                }
            }
            this.lastPurgeFailed = failed;
            if (failed) this.warn("purge-failed");
            for (const c of counts.values()) this.emit({ type: "purged", reason: c.reason, purpose: c.purpose, count: c.count });
        })();
        this.inflight.add(run);
        void run.finally(() => this.inflight.delete(run));
        return run;
    }

    private expireDue(): void {
        const due: Array<{ key: string; purpose: Purpose }> = [];
        for (const [key, t] of this.tracked) {
            if (this.remaining(key) <= 0) due.push({ key, purpose: t.purpose });
        }
        if (due.length > 0) void this.retire(due, "expired");
    }

    private scheduleExpiry(): void {
        this.cancelExpiryTimer();
        if (this.disposed || this.tracked.size === 0) return;
        let soonest = Number.POSITIVE_INFINITY;
        for (const key of this.tracked.keys()) soonest = Math.min(soonest, this.remaining(key));
        this.expiryTimer = this.env.clock.setTimeout(() => {
            this.expiryTimer = null;
            this.enforce();
        }, Math.max(0, soonest));
    }

    private cancelExpiryTimer(): void {
        if (this.expiryTimer !== null) this.env.clock.clearTimeout(this.expiryTimer);
        this.expiryTimer = null;
    }

    /** Keep the persisted wall-clock mark within about a minute of now, so a reload can detect a rollback. */
    private maybePersistHighWater(): void {
        const now = this.guard.mono();
        if (now - this.lastPersist < PERSIST_GAP_MS) return;
        this.lastPersist = now;
        void this.persistHighWater();
    }

    private async persistHighWater(): Promise<void> {
        if (!this.primary || this.degraded || this.scope?.kind === "guest") return;
        try {
            await this.primary.setMeta("highWater", this.guard.highWaterMark());
        } catch {
            /* best effort: the record timestamps are a second witness */
        }
    }
}

export function createPrivateWorkspace(options: WorkspaceOptions): PrivateWorkspace {
    return new PrivateWorkspace(options);
}
