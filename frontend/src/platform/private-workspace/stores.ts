import { type Bytes, FORMAT_VERSION } from "./sealing";
import type { Purpose, StorageFailure, StorageKind } from "./types";

/**
 * Stored form of a record: ciphertext plus plaintext METADATA that is opaque by construction
 * (identifiers, revision, timestamps). No field here ever holds a name or other private value.
 */
export interface StoredRecord {
    readonly format: number;
    readonly schemaEpoch: string;
    readonly accountId: string;
    readonly purpose: Purpose;
    readonly workId: string;
    readonly recordId: string;
    readonly revision: number;
    readonly keyRef: string;
    readonly createdAtWall: number;
    readonly expiresAtWall: number;
    readonly iv: Bytes;
    readonly ciphertext: Bytes;
}

export const storageKeyOf = (r: Pick<StoredRecord, "accountId" | "purpose" | "workId" | "recordId">): string =>
    JSON.stringify([r.accountId, r.purpose, r.workId, r.recordId]);

export type Validation =
    | { readonly kind: "ok"; readonly record: StoredRecord }
    | { readonly kind: "corrupt" }
    | { readonly kind: "unknown-version" };

const PURPOSES: readonly string[] = ["roster", "pending_edits", "handoff"];
const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 200;
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
// Duck-typed on purpose: a structured clone may come from another realm (iframe, jsdom) where instanceof fails.
const isBytes = (v: unknown): v is Bytes =>
    ArrayBuffer.isView(v) && Object.prototype.toString.call(v) === "[object Uint8Array]" && v.byteLength > 0;

/** Structural check only: authenticity is proven at open time by the authentication tag. */
export function validateRecord(raw: unknown): Validation {
    if (typeof raw !== "object" || raw === null) return { kind: "corrupt" };
    const r = raw as Record<string, unknown>;
    if (typeof r.format !== "number") return { kind: "corrupt" };
    if (r.format !== FORMAT_VERSION) return { kind: "unknown-version" };
    if (
        !isText(r.schemaEpoch) ||
        !isText(r.accountId) ||
        typeof r.purpose !== "string" ||
        !PURPOSES.includes(r.purpose) ||
        !isText(r.workId) ||
        !isText(r.recordId) ||
        typeof r.revision !== "number" ||
        !Number.isInteger(r.revision) ||
        !isText(r.keyRef) ||
        !isTime(r.createdAtWall) ||
        !isTime(r.expiresAtWall) ||
        !isBytes(r.iv) ||
        r.iv.byteLength !== 12 ||
        !isBytes(r.ciphertext)
    ) {
        return { kind: "corrupt" };
    }
    return { kind: "ok", record: r as unknown as StoredRecord };
}

export class StoreError extends Error {
    readonly reason: StorageFailure;
    constructor(reason: StorageFailure) {
        super(reason);
        this.name = "StoreError";
        this.reason = reason;
    }
}

export interface RecordStore {
    readonly kind: Exclude<StorageKind, "none">;
    put(key: string, value: StoredRecord): Promise<void>;
    get(key: string): Promise<unknown>;
    delete(key: string): Promise<void>;
    entries(): Promise<Array<[string, unknown]>>;
    getMeta(name: string): Promise<unknown>;
    setMeta(name: string, value: number | null): Promise<void>;
    clear(): Promise<void>;
    close(): void;
}

/** Memory store: holds sealed records only, so even in memory the data is ciphertext without a live key. */
export class MemoryStore implements RecordStore {
    readonly kind = "memory" as const;
    private readonly records = new Map<string, StoredRecord>();
    private readonly meta = new Map<string, number>();

    async put(key: string, value: StoredRecord): Promise<void> {
        this.records.set(key, value);
    }
    async get(key: string): Promise<unknown> {
        return this.records.get(key);
    }
    async delete(key: string): Promise<void> {
        this.records.delete(key);
    }
    async entries(): Promise<Array<[string, unknown]>> {
        return [...this.records.entries()];
    }
    async getMeta(name: string): Promise<unknown> {
        return this.meta.get(name);
    }
    async setMeta(name: string, value: number | null): Promise<void> {
        if (value === null) this.meta.delete(name);
        else this.meta.set(name, value);
    }
    async clear(): Promise<void> {
        this.records.clear();
        this.meta.clear();
    }
    close(): void {}
}

export const DATABASE_NAME = "cob-private-workspace";
const RECORDS = "records";
const META = "meta";

function classify(error: unknown, fallback: StorageFailure): StoreError {
    const name = (error as { name?: string } | null)?.name ?? "";
    if (name === "QuotaExceededError") return new StoreError("quota");
    if (name === "SecurityError" || name === "InvalidStateError") return new StoreError("private-mode");
    return new StoreError(fallback);
}

function wrap<T>(request: IDBRequest<T>, fallback: StorageFailure): Promise<T> {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(classify(request.error, fallback));
    });
}

function done(tx: IDBTransaction): Promise<void> {
    return new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(classify(tx.error, "io"));
        tx.onabort = () => reject(classify(tx.error, "io"));
    });
}

export class IndexedDbStore implements RecordStore {
    readonly kind = "indexeddb" as const;

    /** Called when the connection is lost (version change by another tab, or closed by the browser). */
    onLost: (() => void) | null = null;

    private constructor(private readonly db: IDBDatabase) {
        db.onversionchange = () => {
            this.close();
            this.onLost?.();
        };
        db.onclose = () => this.onLost?.();
    }

    static open(factory: IDBFactory): Promise<IndexedDbStore> {
        return new Promise((resolve, reject) => {
            let settled = false;
            let request: IDBOpenDBRequest;
            try {
                request = factory.open(DATABASE_NAME, 1);
            } catch (error) {
                reject(classify(error, "open-error"));
                return;
            }
            request.onupgradeneeded = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains(RECORDS)) db.createObjectStore(RECORDS);
                if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
            };
            request.onblocked = () => {
                settled = true;
                reject(new StoreError("blocked"));
            };
            request.onerror = () => {
                settled = true;
                reject(classify(request.error, "open-error"));
            };
            request.onsuccess = () => {
                if (settled) {
                    // The open was reported as blocked but completed later: do not leak the connection.
                    request.result.close();
                    return;
                }
                settled = true;
                resolve(new IndexedDbStore(request.result));
            };
        });
    }

    private tx(mode: IDBTransactionMode, ...names: string[]): IDBTransaction {
        try {
            return this.db.transaction(names, mode);
        } catch (error) {
            throw classify(error, "io");
        }
    }

    async put(key: string, value: StoredRecord): Promise<void> {
        const tx = this.tx("readwrite", RECORDS);
        const finished = done(tx);
        tx.objectStore(RECORDS).put(value, key);
        await finished;
    }
    async get(key: string): Promise<unknown> {
        return wrap(this.tx("readonly", RECORDS).objectStore(RECORDS).get(key), "io");
    }
    async delete(key: string): Promise<void> {
        const tx = this.tx("readwrite", RECORDS);
        const finished = done(tx);
        tx.objectStore(RECORDS).delete(key);
        await finished;
    }
    async entries(): Promise<Array<[string, unknown]>> {
        const store = this.tx("readonly", RECORDS).objectStore(RECORDS);
        const [keys, values] = await Promise.all([wrap(store.getAllKeys(), "io"), wrap(store.getAll(), "io")]);
        return keys.map((key, index) => [String(key), values[index]] as [string, unknown]);
    }
    async getMeta(name: string): Promise<unknown> {
        return wrap(this.tx("readonly", META).objectStore(META).get(name), "io");
    }
    async setMeta(name: string, value: number | null): Promise<void> {
        const tx = this.tx("readwrite", META);
        const finished = done(tx);
        if (value === null) tx.objectStore(META).delete(name);
        else tx.objectStore(META).put(value, name);
        await finished;
    }
    async clear(): Promise<void> {
        const tx = this.tx("readwrite", RECORDS, META);
        const finished = done(tx);
        tx.objectStore(RECORDS).clear();
        tx.objectStore(META).clear();
        await finished;
    }
    close(): void {
        try {
            this.db.close();
        } catch {
            /* already closed */
        }
    }
}
