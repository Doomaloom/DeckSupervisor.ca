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
    it("writes csvImportDatasetsBySession[sessionId] to scoped session storage, with no event", () => {
        const seen: string[] = [];
        const names = ["cob:user-1:csv-import-updated", "cob:user-1:csvImportDatasetsBySession"];
        const listeners = names.map((n) => {
            const l = () => seen.push(n);
            window.addEventListener(n, l);
            return l;
        });
        setCsvImportDatasetForSession("sess-1", dataset);
        names.forEach((n, i) => window.removeEventListener(n, listeners[i]));
        expect(session.writes()).toEqual([
            { op: "set", key: "cob:user-1:csvImportDatasetsBySession", value: JSON.stringify({ "sess-1": dataset }) },
        ]);
        expect(local.calls).toEqual([]);
        expect(seen).toEqual([]);
        expect(getCsvImportDatasetForSession("sess-1")).toEqual(dataset);
    });

    it("keeps sessions apart and replaces a session's dataset on rewrite", () => {
        setCsvImportDatasetForSession("a", dataset);
        setCsvImportDatasetForSession("b", { ...dataset, fileName: "second.csv" });
        setCsvImportDatasetForSession("a", { ...dataset, fileName: "third.csv" });
        expect(Object.keys(JSON.parse(session.values.get("cob:user-1:csvImportDatasetsBySession")!))).toEqual(["a", "b"]);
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
        expect(session.calls).toEqual([{ op: "get", key: "cob:user-1:csvImportDatasetsBySession" }]);
    });

    it("malformed JSON and blocked reads return null and log; a write then replaces the bad value", () => {
        session.values.set("cob:user-1:csvImportDatasetsBySession", "oops");
        expect(getCsvImportDatasetForSession("s")).toBeNull();
        expect(console.error).toHaveBeenCalledWith("Failed to parse csv import datasets by session", expect.any(SyntaxError));
        session.behaviour.get = securityError;
        expect(getCsvImportDatasetForSession("s")).toBeNull();
        session.behaviour.get = undefined;
        setCsvImportDatasetForSession("s", dataset);
        expect(session.values.get("cob:user-1:csvImportDatasetsBySession")).toBe(JSON.stringify({ s: dataset }));
    });

    // characterization: current behaviour, see report
    it("a stored JSON null makes the read throw a TypeError (not treated as malformed)", () => {
        session.values.set("cob:user-1:csvImportDatasetsBySession", "null");
        expect(() => getCsvImportDatasetForSession("s")).toThrow(TypeError);
    });

    it("blocked or full writes throw", () => {
        session.behaviour.set = quotaError;
        expect(() => setCsvImportDatasetForSession("s", dataset)).toThrowError(expect.objectContaining({ name: "QuotaExceededError" }));
        session.behaviour.set = securityError;
        expect(() => setCsvImportDatasetForSession("s", dataset)).toThrowError(expect.objectContaining({ name: "SecurityError" }));
    });
});
