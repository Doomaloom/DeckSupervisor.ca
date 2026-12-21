import type { CryptoLike } from "./env";
import { WorkspaceError } from "./errors";
import { type Countdown, type ClockGuard, Countdown as CountdownImpl } from "./clock";
import { type Bytes, generateLocalKey, importNonExtractable } from "./sealing";
import type { Purpose } from "./types";
import { LIMITS } from "./types";

/**
 * Where keys come from.
 *
 * Account scope: the SERVER releases raw key material for (account, schema epoch, purpose, work) after
 * it has checked identity, current permission and expiry (privacy chapter: "Have the service enforce
 * expiry when releasing keys"; keys are kept apart from the stored ciphertext). The library imports the
 * material as a non-extractable CryptoKey, zeroes the buffer, keeps the key in memory only and drops it
 * on lock, sign-out, expiry and account switch. Keys are never written to IndexedDB, localStorage,
 * sessionStorage or cookies, so ciphertext left in the browser is useless without a fresh release.
 *
 * Guest scope: an ephemeral non-extractable key is generated locally per purpose and never leaves memory.
 */
export interface KeyRequest {
    readonly accountId: string;
    readonly schemaEpoch: string;
    readonly purpose: Purpose;
    /** Opaque work identifier; for handoffs, the handoff ID. */
    readonly workId: string;
}

export interface ReleasedKey {
    /** Opaque reference to the server-side key record; bound into the associated data. */
    readonly keyRef: string;
    /** 32 raw bytes. The library zeroes this buffer after import. */
    readonly material: Bytes;
    /** Wall-clock instant after which the server will refuse to release this key again. */
    readonly expiresAtWall: number;
}

export interface KeyProvider {
    /** Issue a new key. Rejects with WorkspaceError("offline" | "key-denied"). */
    create(request: KeyRequest): Promise<ReleasedKey>;
    /** Release an existing key. Rejects "key-missing" | "key-expired" | "key-denied" | "offline". */
    release(request: KeyRequest): Promise<ReleasedKey>;
    /** Issue for one session, or release for restore. Only an explicit per-work denial
     * may return null. Any request-wide failure rejects without retiring records. */
    rosterKeys?(request: {
        accountId: string;
        schemaEpoch: string;
        workIds: string[];
        sessionId?: string;
    }): Promise<(ReleasedKey | null)[]>;
    /** Online session and account access check performed before the workspace unlocks. Rejects "key-denied" | "offline". */
    assertAccess?(accountId: string): Promise<void>;
}

interface KeyEntry {
    readonly key: CryptoKey;
    readonly keyRef: string;
    readonly expiresAtWall: number;
    readonly life: Countdown;
}

const slotOf = (purpose: Purpose, workId: string) => `${purpose}\u0000${workId}`;

/** In-memory holder of live keys. Clearing it is the "keys dropped" half of a lock. */
export class Keyring {
    private readonly entries = new Map<string, KeyEntry>();
    private generation = 0;

    constructor(
        private readonly guard: ClockGuard,
        private readonly crypto: CryptoLike,
    ) {}

    get(purpose: Purpose, workId: string): KeyEntry | undefined {
        const entry = this.entries.get(slotOf(purpose, workId));
        if (entry && entry.life.remaining() <= 0) {
            this.entries.delete(slotOf(purpose, workId));
            return undefined;
        }
        return entry;
    }

    async adopt(purpose: Purpose, workId: string, released: ReleasedKey): Promise<KeyEntry> {
        const remaining = released.expiresAtWall - this.guard.wall();
        if (remaining <= 0) {
            released.material.fill(0);
            throw new WorkspaceError("key-expired");
        }
        const generation = this.generation;
        const life = new CountdownImpl(this.guard, remaining);
        const key = await importNonExtractable(this.crypto, released.material);
        if (generation !== this.generation) throw new WorkspaceError("locked");
        if (life.remaining() <= 0) throw new WorkspaceError("key-expired");
        const entry: KeyEntry = {
            key,
            keyRef: released.keyRef,
            expiresAtWall: released.expiresAtWall,
            life,
        };
        this.entries.set(slotOf(purpose, workId), entry);
        return entry;
    }

    async generateLocal(purpose: Purpose, workId: string): Promise<KeyEntry> {
        const generation = this.generation;
        const key = await generateLocalKey(this.crypto);
        if (generation !== this.generation) throw new WorkspaceError("locked");
        const entry: KeyEntry = {
            key,
            keyRef: "local",
            expiresAtWall: this.guard.wall() + LIMITS[purpose],
            life: new CountdownImpl(this.guard, LIMITS[purpose]),
        };
        this.entries.set(slotOf(purpose, workId), entry);
        return entry;
    }

    drop(purpose: Purpose, workId: string): void {
        this.entries.delete(slotOf(purpose, workId));
    }

    prune(): void {
        for (const [slot, entry] of this.entries) {
            if (entry.life.remaining() <= 0) this.entries.delete(slot);
        }
    }

    clear(): void {
        this.generation++;
        this.entries.clear();
    }

    get size(): number {
        return this.entries.size;
    }
}

/**
 * In-memory provider that behaves like the server will: per-account ownership, per-purpose expiry
 * measured from key creation, revocation and an offline switch. For tests and local development only.
 */
export class MemoryKeyProvider implements KeyProvider {
    private readonly keys = new Map<string, { material: Bytes; keyRef: string; expiresAtWall: number; accountId: string }>();
    private counter = 0;
    private offline = false;
    private readonly deniedAccounts = new Set<string>();
    private readonly handoffRecipients = new Map<string, { accountId: string; claimed: boolean }>();
    readonly calls = { create: 0, release: 0, assertAccess: 0 };

    constructor(
        private readonly now: () => number,
        private readonly random: (bytes: Bytes) => Bytes,
        private readonly ttl: Record<Purpose, number> = LIMITS,
    ) {}

    setOffline(value: boolean): void {
        this.offline = value;
    }

    denyAccount(accountId: string): void {
        this.deniedAccounts.add(accountId);
    }

    /** Name the one account that may claim a handoff key, once (D31). */
    allowHandoffRecipient(handoffId: string, accountId: string): void {
        this.handoffRecipients.set(handoffId, { accountId, claimed: false });
    }

    revokeAll(): void {
        this.keys.clear();
    }

    /** Roster and pending-edit keys belong to one account; a handoff key is shared by sender and claiming recipient. */
    private id(request: KeyRequest): string {
        return request.purpose === "handoff"
            ? JSON.stringify([request.schemaEpoch, request.purpose, request.workId])
            : JSON.stringify([request.schemaEpoch, request.purpose, request.workId, request.accountId]);
    }

    private guard(accountId: string): void {
        if (this.offline) throw new WorkspaceError("offline");
        if (this.deniedAccounts.has(accountId)) throw new WorkspaceError("key-denied");
    }

    private copy(entry: { material: Bytes; keyRef: string; expiresAtWall: number }): ReleasedKey {
        return { keyRef: entry.keyRef, material: entry.material.slice(), expiresAtWall: entry.expiresAtWall };
    }

    async create(request: KeyRequest): Promise<ReleasedKey> {
        this.calls.create++;
        this.guard(request.accountId);
        const id = this.id(request);
        const existing = this.keys.get(id);
        if (existing && existing.expiresAtWall > this.now()) {
            if (existing.accountId !== request.accountId) throw new WorkspaceError("key-denied");
            return this.copy(existing);
        }
        const entry = {
            material: this.random(new Uint8Array(32)),
            keyRef: `key-${(++this.counter).toString(16).padStart(8, "0")}`,
            expiresAtWall: this.now() + this.ttl[request.purpose],
            accountId: request.accountId,
        };
        this.keys.set(id, entry);
        return this.copy(entry);
    }

    async release(request: KeyRequest): Promise<ReleasedKey> {
        this.calls.release++;
        this.guard(request.accountId);
        const entry = this.keys.get(this.id(request));
        if (!entry) throw new WorkspaceError("key-missing");
        if (entry.accountId !== request.accountId) {
            const grant = request.purpose === "handoff" ? this.handoffRecipients.get(request.workId) : undefined;
            if (!grant || grant.accountId !== request.accountId || grant.claimed) throw new WorkspaceError("key-denied");
            if (entry.expiresAtWall <= this.now()) throw new WorkspaceError("key-expired");
            grant.claimed = true;
            return this.copy(entry);
        }
        if (entry.expiresAtWall <= this.now()) {
            this.keys.delete(this.id(request));
            throw new WorkspaceError("key-expired");
        }
        return this.copy(entry);
    }

    async assertAccess(accountId: string): Promise<void> {
        this.calls.assertAccess++;
        this.guard(accountId);
    }
}
