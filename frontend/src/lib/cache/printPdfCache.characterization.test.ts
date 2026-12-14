// Characterization tests: pin CURRENT behaviour of the print PDF cache (IndexedDB decksupervisor-print-pdf-cache v3,
// store printPdfs): entry keys, stored value shape, read/write/evict timing, de-duplication and failure handling.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureCachedSchematicPdf, invalidateCachedSchematicPdfs } from "./printPdfCache";

// A small IndexedDB model that records every operation, so the tests can assert exactly what the cache does.
type Entry = { key: string; sessionId: string; day: string; requestHash: string; blob: Blob; generatedAt: number };
let ops: string[];
let store: Map<string, Entry>;
let failures: { open?: boolean; get?: boolean; put?: boolean; keys?: boolean };

function settle<T>(result: T, fail = false) {
    const req: { result?: T; error?: Error; onsuccess?: () => void; onerror?: () => void } = {};
    queueMicrotask(() => {
        if (fail) {
            req.error = new Error("idb failure");
            req.onerror?.();
        } else {
            req.result = result;
            req.onsuccess?.();
        }
    });
    return req;
}

function installIndexedDb() {
    const makeStore = () => ({
        get: (key: string) => { ops.push(`get ${key}`); return settle(store.get(key), failures.get); },
        put: (entry: Entry) => { ops.push(`put ${entry.key}`); store.set(entry.key, entry); return settle(entry.key, failures.put); },
        getAllKeys: (range: { lower: string; upper: string }) => {
            ops.push(`getAllKeys ${range.lower} .. ${range.upper}`);
            return settle([...store.keys()].filter((key) => key >= range.lower && key <= range.upper).sort(), failures.keys);
        },
        delete: (key: string) => { ops.push(`delete ${key}`); store.delete(key); },
    });
    const db = {
        objectStoreNames: { contains: () => true },
        createObjectStore: () => {},
        close: () => { ops.push("close"); },
        transaction: (name: string, mode: string) => {
            ops.push(`transaction ${name} ${mode}`);
            const tx: { oncomplete?: () => void; objectStore: (n: string) => ReturnType<typeof makeStore>; error?: Error } = {
                objectStore: (n: string) => { ops.push(`objectStore ${n}`); return makeStore(); },
            };
            queueMicrotask(() => queueMicrotask(() => queueMicrotask(() => tx.oncomplete?.())));
            return tx;
        },
    };
    const indexedDB = {
        open: (name: string, version: number) => {
            ops.push(`open ${name} v${version}`);
            const req: Record<string, any> = {};
            queueMicrotask(() => {
                if (failures.open) {
                    req.error = new Error("open failed");
                    req.onerror?.();
                    return;
                }
                req.result = db;
                req.onsuccess?.();
            });
            return req;
        },
    };
    vi.stubGlobal("indexedDB", indexedDB);
    Object.defineProperty(window, "indexedDB", { value: indexedDB, configurable: true });
    vi.stubGlobal("IDBKeyRange", { bound: (lower: string, upper: string) => ({ lower, upper }) });
}

// FNV-1a (32 bit) in base 36 of "<renderer version>::<request key>", written out here from the code's documented recipe.
function expectedHash(requestKey: string) {
    const text = `frontend-vector-v2-backend-parity::${requestKey}`;
    let hash = 0x811c9dc5;
    for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(36);
}
const pdf = (label = "pdf") => new Blob([label], { type: "application/pdf" });
let n = 0;
const session = () => `session-${n++}`;

beforeEach(() => {
    ops = [];
    store = new Map();
    failures = {};
    installIndexedDb();
    vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe("ensureCachedSchematicPdf", () => {
    it("a miss reads, generates once, writes {key, sessionId, day, requestHash, blob, generatedAt} and returns the generated blob", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date("2026-10-08T12:00:00.000Z"));
        const sid = session();
        const generate = vi.fn(async () => pdf("fresh"));
        const blob = await ensureCachedSchematicPdf(sid, "Mo", '{"orientation":"portrait"}', generate);
        const hash = expectedHash('{"orientation":"portrait"}');
        const key = `schematic::${sid}::Mo::${hash}`;
        expect(generate).toHaveBeenCalledTimes(1);
        expect(await blob.text()).toBe("fresh");
        expect([...store.keys()]).toEqual([key]);
        const entry = store.get(key)!;
        expect(Object.keys(entry).sort()).toEqual(["blob", "day", "generatedAt", "key", "requestHash", "sessionId"]);
        expect(entry).toMatchObject({ key, sessionId: sid, day: "Mo", requestHash: hash, generatedAt: Date.parse("2026-10-08T12:00:00.000Z") });
        expect(entry.blob).toBe(blob);
        // Database name, version, store, and transaction modes: one readonly get, then one readwrite put; each connection closed.
        expect(ops.filter((op) => op.startsWith("open") || op.startsWith("transaction") || op.startsWith("objectStore"))).toEqual([
            "open decksupervisor-print-pdf-cache v3", "transaction printPdfs readonly", "objectStore printPdfs",
            "open decksupervisor-print-pdf-cache v3", "transaction printPdfs readwrite", "objectStore printPdfs",
        ]);
        expect(ops.filter((op) => op === "close")).toHaveLength(2);
    });

    it("a hit returns the stored blob without generating or writing", async () => {
        const sid = session();
        await ensureCachedSchematicPdf(sid, "Mo", "k", async () => pdf("first"));
        ops.length = 0;
        const generate = vi.fn(async () => pdf("second"));
        const blob = await ensureCachedSchematicPdf(sid, "Mo", "k", generate);
        expect(await blob.text()).toBe("first");
        expect(generate).not.toHaveBeenCalled();
        expect(ops.some((op) => op.startsWith("put"))).toBe(false);
    });

    it("entries are keyed by session, day and request: another session, day or request misses", async () => {
        const sid = session();
        const generate = vi.fn(async () => pdf());
        await ensureCachedSchematicPdf(sid, "Mo", "k", generate);
        await ensureCachedSchematicPdf(sid, "Tu", "k", generate);
        await ensureCachedSchematicPdf(sid, "Mo", "other", generate);
        await ensureCachedSchematicPdf(session(), "Mo", "k", generate);
        expect(generate).toHaveBeenCalledTimes(4);
        expect(store.size).toBe(4);
    });

    it("force skips the read, regenerates and overwrites the same key", async () => {
        const sid = session();
        await ensureCachedSchematicPdf(sid, "Mo", "k", async () => pdf("old"));
        ops.length = 0;
        const blob = await ensureCachedSchematicPdf(sid, "Mo", "k", async () => pdf("new"), { force: true });
        expect(await blob.text()).toBe("new");
        expect(ops.some((op) => op.startsWith("get"))).toBe(false);
        expect(store.size).toBe(1);
        expect(await [...store.values()][0].blob.text()).toBe("new");
    });

    it("concurrent requests for one entry share a single generation (and one write)", async () => {
        const sid = session();
        let release!: (blob: Blob) => void;
        const generate = vi.fn(() => new Promise<Blob>((resolve) => { release = resolve; }));
        const first = ensureCachedSchematicPdf(sid, "Mo", "k", generate);
        await new Promise((resolve) => setTimeout(resolve, 0));
        const second = ensureCachedSchematicPdf(sid, "Mo", "k", generate);
        release(pdf("shared"));
        const [a, b] = await Promise.all([first, second]);
        expect(a).toBe(b);
        expect(generate).toHaveBeenCalledTimes(1);
        expect(ops.filter((op) => op.startsWith("put"))).toHaveLength(1);
    });

    it("missing session, day or request key throws 'Missing schematic PDF cache context.' before touching the database", async () => {
        for (const args of [["", "Mo", "k"], ["s", "", "k"], ["s", "Mo", ""]] as Array<[string, string, string]>) {
            await expect(ensureCachedSchematicPdf(...args, async () => pdf())).rejects.toThrow("Missing schematic PDF cache context.");
        }
        expect(ops).toEqual([]);
    });

    it("an unreadable cache is logged and treated as a miss; the PDF is generated, and a failed write then rejects the whole call", async () => {
        failures.get = true;
        const sid = session();
        const generate = vi.fn(async () => pdf());
        failures.put = true;
        await expect(ensureCachedSchematicPdf(sid, "Mo", "k", generate)).rejects.toThrow("idb failure");
        // characterization: current behaviour, see report
        expect(generate).toHaveBeenCalledTimes(1);
        expect(console.error).toHaveBeenCalledWith("Failed to read cached schematic PDF", expect.any(Error));
    });

    it("without IndexedDB the read is skipped (logged) but the write failure still rejects the print", async () => {
        Object.defineProperty(window, "indexedDB", { value: undefined, configurable: true });
        vi.stubGlobal("indexedDB", undefined);
        const generate = vi.fn(async () => pdf());
        // characterization: current behaviour, see report
        await expect(ensureCachedSchematicPdf(session(), "Mo", "k", generate)).rejects.toThrow("IndexedDB not available");
        expect(console.error).toHaveBeenCalledWith("Failed to read cached schematic PDF", expect.any(Error));
        expect(generate).toHaveBeenCalledTimes(1);
    });

    it("a generation failure writes nothing, rejects, and a later call generates again", async () => {
        const sid = session();
        await expect(ensureCachedSchematicPdf(sid, "Mo", "k", async () => { throw new Error("render failed"); })).rejects.toThrow("render failed");
        expect(store.size).toBe(0);
        const generate = vi.fn(async () => pdf());
        await ensureCachedSchematicPdf(sid, "Mo", "k", generate);
        expect(generate).toHaveBeenCalledTimes(1);
    });
});

describe("invalidateCachedSchematicPdfs", () => {
    it("reads the keys of exactly that session and day (range prefix .. prefix + U+FFFF) and deletes them in one readwrite transaction", async () => {
        const sid = session();
        await ensureCachedSchematicPdf(sid, "Mo", "a", async () => pdf());
        await ensureCachedSchematicPdf(sid, "Mo", "b", async () => pdf());
        await ensureCachedSchematicPdf(sid, "Tu", "a", async () => pdf());
        const otherSession = session();
        await ensureCachedSchematicPdf(otherSession, "Mo", "a", async () => pdf());
        const tuesday = [...store.keys()].filter((key) => key.includes("::Tu::"));
        ops.length = 0;
        await invalidateCachedSchematicPdfs(sid, "Mo");
        expect(ops.find((op) => op.startsWith("getAllKeys"))).toBe(`getAllKeys schematic::${sid}::Mo:: .. schematic::${sid}::Mo::￿`);
        expect(ops.filter((op) => op.startsWith("delete"))).toHaveLength(2);
        expect(ops).toContain("transaction printPdfs readwrite");
        expect(store.size).toBe(2);
        expect([...store.keys()]).toEqual(expect.arrayContaining([...tuesday]));
        expect([...store.keys()].some((key) => key.startsWith(`schematic::${otherSession}::Mo::`))).toBe(true);
    });

    it("does nothing at all for a missing session or day, and opens no write transaction when nothing is cached", async () => {
        await invalidateCachedSchematicPdfs("", "Mo");
        await invalidateCachedSchematicPdfs("s", "");
        expect(ops).toEqual([]);
        await invalidateCachedSchematicPdfs("nothing", "Mo");
        expect(ops.some((op) => op === "transaction printPdfs readwrite")).toBe(false);
    });

    it("also forgets an in-flight generation for the day, so the next request generates again", async () => {
        const sid = session();
        await ensureCachedSchematicPdf(sid, "Mo", "seed", async () => pdf());
        let release!: (blob: Blob) => void;
        const slow = vi.fn(() => new Promise<Blob>((resolve) => { release = resolve; }));
        const inFlight = ensureCachedSchematicPdf(sid, "Mo", "slow", slow);
        await new Promise((resolve) => setTimeout(resolve, 0));
        await invalidateCachedSchematicPdfs(sid, "Mo");
        const fresh = vi.fn(async () => pdf("fresh"));
        const second = await ensureCachedSchematicPdf(sid, "Mo", "slow", fresh);
        expect(fresh).toHaveBeenCalledTimes(1);
        release(pdf("late"));
        await inFlight;
        expect(await second.text()).toBe("fresh");
    });

    it("an unreadable key list is logged and treated as empty (nothing deleted, no error)", async () => {
        failures.keys = true;
        await expect(invalidateCachedSchematicPdfs("s", "Mo")).resolves.toBeUndefined();
        expect(console.error).toHaveBeenCalledWith("Failed to read cached schematic PDF keys", expect.any(Error));
    });
});
