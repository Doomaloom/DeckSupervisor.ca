import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT CSV import dataset storage behaviour with literal keys and values.
import { getCsvImportDatasetForSession, setCsvImportDatasetForSession, type CsvImportDataset } from "./csvImportDatasetStorage";
import { setStorageScope } from "./storageScope";

type Call = { op: "get" | "set" | "remove"; key: string; value?: string };

function instrument(name: "sessionStorage" | "localStorage") {
    const values = new Map<string, string>();
    const calls: Call[] = [];
    const behaviour: { get?: () => never; set?: () => never } = {};
    const original = Object.getOwnPropertyDescriptor(window, name);
    Object.defineProperty(window, name, {
        configurable: true,
        value: {
            getItem(key: string) {
                calls.push({ op: "get", key });
                behaviour.get?.();
                return values.get(key) ?? null;
            },
            setItem(key: string, value: string) {
                calls.push({ op: "set", key, value });
                behaviour.set?.();
                values.set(key, value);
            },
            removeItem(key: string) {
                calls.push({ op: "remove", key });
                values.delete(key);
            },
        },
    });
    return {
        values,
        calls,
        behaviour,
        writes: () => calls.filter((c) => c.op === "set"),
        restore: () => {
            if (original) Object.defineProperty(window, name, original);
        },
    };
}

const securityError = () => {
    throw new DOMException("blocked", "SecurityError");
};
const quotaError = () => {
    throw new DOMException("full", "QuotaExceededError");
};
const dataset: CsvImportDataset = {
    fileName: "fake-roster.csv",
    importedAt: "2026-09-01T12:00:00.000Z",
    candidates: [],
    classesBySession: {},
    rostersByCandidate: {},
};
let session: ReturnType<typeof instrument>;
let local: ReturnType<typeof instrument>;
beforeEach(() => {
    session = instrument("sessionStorage");
    local = instrument("localStorage");
    vi.spyOn(console, "error").mockImplementation(() => {});
    setStorageScope("user-1");
    session.calls.length = 0;
});
afterEach(() => {
    session.restore();
    local.restore();
    vi.restoreAllMocks();
});

describe("CSV import dataset per session", () => {
    it("writes csvImportDatasetsBySession[sessionId] to scoped memory, with no event", () => {
        const seen: string[] = [];
        const names = ["cob:user-1:csv-import-updated", "cob:user-1:csvImportDatasetsBySession"];
        const listeners = names.map((n) => {
            const l = () => seen.push(n);
            window.addEventListener(n, l);
            return l;
        });
        setCsvImportDatasetForSession("sess-1", dataset);
        names.forEach((n, i) => window.removeEventListener(n, listeners[i]));
        expect(session.calls).toEqual([]);
        expect(local.calls).toEqual([]);
        expect(seen).toEqual([]);
        expect(getCsvImportDatasetForSession("sess-1")).toEqual(dataset);
    });

    it("keeps sessions apart and replaces a session's dataset on rewrite", () => {
        setCsvImportDatasetForSession("a", dataset);
        setCsvImportDatasetForSession("b", { ...dataset, fileName: "second.csv" });
        setCsvImportDatasetForSession("a", { ...dataset, fileName: "third.csv" });
        expect(session.calls).toEqual([]);
        expect(getCsvImportDatasetForSession("a")?.fileName).toBe("third.csv");
        expect(getCsvImportDatasetForSession("b")?.fileName).toBe("second.csv");
        expect(getCsvImportDatasetForSession("c")).toBeNull();
    });

    it("has no removal operation: an empty session id is ignored for both read and write", () => {
        setCsvImportDatasetForSession("", dataset);
        expect(session.calls).toEqual([]);
        expect(getCsvImportDatasetForSession("")).toBeNull();
        expect(session.calls).toEqual([]);
    });

    it("does not hydrate another scope's or unscoped datasets", () => {
        session.values.set("cob:guest:csvImportDatasetsBySession", JSON.stringify({ s: dataset }));
        session.values.set("csvImportDatasetsBySession", JSON.stringify({ s: dataset }));
        session.calls.length = 0;
        expect(getCsvImportDatasetForSession("s")).toBeNull();
        expect(session.calls).toEqual([]);
    });

    it.each(["oops","null",JSON.stringify({s:dataset})])("leaves previous browser values intact", (old) => {
        const key = "cob:user-1:csvImportDatasetsBySession";
        session.values.set(key,old);
        expect(getCsvImportDatasetForSession("s")).toBeNull();
        setCsvImportDatasetForSession("s",dataset);
        expect(session.values.get(key)).toBe(old);
        expect(session.calls).toEqual([]);
    });

    it("keeps uploads in memory when storage is blocked or full and clears them on account changes", () => {
        session.behaviour.get = securityError;
        session.behaviour.set = quotaError;
        setCsvImportDatasetForSession("s", dataset);
        expect(getCsvImportDatasetForSession("s")).toEqual(dataset);
        session.behaviour.set = undefined;
        setStorageScope("user-2");
        setStorageScope("user-1");
        expect(getCsvImportDatasetForSession("s")).toBeNull();
    });
});
