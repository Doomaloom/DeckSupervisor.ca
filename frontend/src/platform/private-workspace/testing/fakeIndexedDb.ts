/**
 * Small in-memory IndexedDB. Several "tabs" share one `FakeIndexedDbBackend`, as tabs of one browser
 * share one database. Values are structured-cloned on the way in and out. Faults can be injected.
 */
type Fault = "open-error" | "blocked" | "blocked-then-open" | "quota" | "private-mode" | null;

class FakeRequest<T> {
    result!: T;
    error: { name: string } | null = null;
    onsuccess: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onupgradeneeded: (() => void) | null = null;
    onblocked: (() => void) | null = null;
}

export class FakeIndexedDbBackend {
    readonly databases = new Map<string, { version: number; stores: Map<string, Map<string, unknown>> }>();
    openFault: Fault = null;
    putFault: Fault = null;
    deleteFault: boolean = false;
    metaPutFault = false;
    /** When set, writes to the records store wait for it: holds a write "in flight". */
    putGate: Promise<void> | null = null;
    /** Record writes currently held by `putGate`. */
    putsWaiting = 0;
    /** Connections opened and not closed: a leak shows up here. */
    liveConnections = 0;
    private readonly handles: Array<{ onversionchange?: (() => void) | null; onclose?: (() => void) | null }> = [];

    /** Another tab upgrading the database: every open connection receives versionchange. */
    fireVersionChange(): void {
        for (const h of [...this.handles]) h.onversionchange?.();
    }
    fireClose(): void {
        for (const h of [...this.handles]) h.onclose?.();
    }
    track(handle: { onversionchange?: (() => void) | null; onclose?: (() => void) | null }): void {
        this.handles.push(handle);
        this.liveConnections++;
    }
    untrack(handle: object): void {
        const i = this.handles.indexOf(handle);
        if (i >= 0) {
            this.handles.splice(i, 1);
            this.liveConnections--;
        }
    }
    openCount = 0;
    puts = 0;
    deletes = 0;
    /** When set, open() waits for it: lets a test observe the service while prepare() is pending. */
    openGate: Promise<void> | null = null;

    factory(): IDBFactory {
        return new FakeFactory(this) as unknown as IDBFactory;
    }

    /** Every stored byte as searchable text: raw latin1, base64 and JSON, so a plaintext marker cannot hide. */
    dumpText(): string {
        const parts: string[] = [];
        const visit = (value: unknown): void => {
            if (value instanceof Uint8Array) {
                let latin = "";
                for (const b of value) latin += String.fromCharCode(b);
                parts.push(latin, btoa(latin));
            } else if (Array.isArray(value)) {
                value.forEach(visit);
            } else if (value && typeof value === "object") {
                for (const [k, v] of Object.entries(value)) {
                    parts.push(k);
                    visit(v);
                }
            } else {
                parts.push(String(value));
            }
        };
        for (const [name, db] of this.databases) {
            parts.push(name);
            for (const [store, rows] of db.stores) {
                parts.push(store);
                for (const [key, value] of rows) {
                    parts.push(key);
                    visit(value);
                }
            }
        }
        return parts.join("\n");
    }

    rows(store = "records"): Array<[string, unknown]> {
        const db = [...this.databases.values()][0];
        return db ? [...(db.stores.get(store) ?? new Map()).entries()] : [];
    }

    /** Direct tampering helpers for tests. */
    setRaw(key: string, value: unknown, store = "records"): void {
        const db = [...this.databases.values()][0]!;
        db.stores.get(store)!.set(key, structuredClone(value));
    }
}

class FakeFactory {
    constructor(private readonly backend: FakeIndexedDbBackend) {}

    open(name: string, version = 1) {
        const request = new FakeRequest<unknown>();
        void (this.backend.openGate ?? Promise.resolve()).then(() => {
            this.backend.openCount++;
            const fault = this.backend.openFault;
            if (fault === "blocked") {
                request.onblocked?.();
                return;
            }
            if (fault === "blocked-then-open") request.onblocked?.();
            else if (fault) {
                request.error = { name: fault === "private-mode" ? "SecurityError" : "UnknownError" };
                request.onerror?.();
                return;
            }
            let db = this.backend.databases.get(name);
            const created = !db;
            if (!db) {
                db = { version, stores: new Map() };
                this.backend.databases.set(name, db);
            }
            const state = db;
            const backend = this.backend;
            const handle: { onversionchange: (() => void) | null; onclose: (() => void) | null; [k: string]: unknown } = {
                onversionchange: null,
                onclose: null,
                objectStoreNames: { contains: (n: string) => state.stores.has(n) },
                createObjectStore: (n: string) => {
                    state.stores.set(n, new Map());
                },
                transaction: (names: string[], mode: string) => new FakeTransaction(this.backend, state, names, mode),
                close: () => backend.untrack(handle),
            };
            backend.track(handle);
            request.result = handle;
            if (created) request.onupgradeneeded?.();
            request.onsuccess?.();
        });
        return request;
    }
}

class FakeTransaction {
    oncomplete: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onabort: (() => void) | null = null;
    error: { name: string } | null = null;
    private pending = 0;
    private failed = false;

    constructor(
        private readonly backend: FakeIndexedDbBackend,
        private readonly db: { stores: Map<string, Map<string, unknown>> },
        _names: string[],
        private readonly mode: string,
    ) {}

    objectStore(name: string) {
        const rows = this.db.stores.get(name);
        if (!rows) throw Object.assign(new Error("NotFoundError"), { name: "NotFoundError" });
        const run = <T>(work: () => T, write: boolean): FakeRequest<T> => {
            const request = new FakeRequest<T>();
            this.pending++;
            const gate = write && name === "records" && this.backend.putGate ? this.backend.putGate : Promise.resolve();
            const held = write && name === "records" && this.backend.putGate;
            if (held) this.backend.putsWaiting++;
            void gate.then(() => {
                if (held) this.backend.putsWaiting--;
                if (write && this.mode !== "readwrite") {
                    request.error = { name: "ReadOnlyError" };
                    this.fail(request.error, request);
                    return;
                }
                if (write && this.backend.metaPutFault && (name === "meta")) {
                    request.error = { name: "UnknownError" };
                    this.fail(request.error, request);
                    return;
                }
                if (write && this.backend.putFault && !(name === "meta")) {
                    const fault = this.backend.putFault;
                    request.error = { name: fault === "quota" ? "QuotaExceededError" : "UnknownError" };
                    this.fail(request.error, request);
                    return;
                }
                try {
                    request.result = work();
                } catch (error) {
                    request.error = { name: (error as { name?: string }).name ?? "UnknownError" };
                    this.fail(request.error, request);
                    return;
                }
                request.onsuccess?.();
                this.settle();
            });
            return request;
        };
        return {
            get: (key: string) => run(() => structuredClone(rows.get(key)), false),
            getAll: () => run(() => [...rows.values()].map((v) => structuredClone(v)), false),
            getAllKeys: () => run(() => [...rows.keys()], false),
            put: (value: unknown, key: string) => {
                const copy = structuredClone(value);
                return run(() => {
                    if (name === "records") this.backend.puts++;
                    rows.set(key, copy);
                }, true);
            },
            delete: (key: string) =>
                run(() => {
                    if (this.backend.deleteFault) throw Object.assign(new Error("fail"), { name: "UnknownError" });
                    this.backend.deletes++;
                    rows.delete(key);
                }, true),
            clear: () => run(() => rows.clear(), true),
        };
    }

    private fail(error: { name: string }, request: FakeRequest<unknown>): void {
        this.failed = true;
        this.error = error;
        request.onerror?.();
        this.onerror?.();
        this.onabort?.();
    }

    private settle(): void {
        this.pending--;
        if (this.pending === 0 && !this.failed) queueMicrotask(() => this.oncomplete?.());
    }
}
