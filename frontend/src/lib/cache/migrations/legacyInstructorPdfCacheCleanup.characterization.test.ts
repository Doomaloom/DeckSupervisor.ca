import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT legacy attendance PDF cache cleanup.
// fake-indexeddb is not a dependency, so indexedDB is a stub and the calls made on it are asserted.
import { cleanupLegacyInstructorPdfCache } from "./legacyInstructorPdfCacheCleanup";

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
const FLAG = "decksupervisor:legacy-attendance-pdf-cache-cleaned-v1";
let local: ReturnType<typeof instrument>;
let session: ReturnType<typeof instrument>;
let request: Record<string, unknown> & { onsuccess?: () => void; onerror?: () => void; onblocked?: () => void };
let indexedDB: { deleteDatabase: ReturnType<typeof vi.fn>; open: ReturnType<typeof vi.fn> };
const originalIndexedDb = Object.getOwnPropertyDescriptor(window, "indexedDB");

beforeEach(() => {
    local = instrument("localStorage");
    session = instrument("sessionStorage");
    request = {};
    indexedDB = { deleteDatabase: vi.fn(() => request), open: vi.fn() };
    Object.defineProperty(window, "indexedDB", { configurable: true, value: indexedDB });
    vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
    local.restore();
    session.restore();
    if (originalIndexedDb) Object.defineProperty(window, "indexedDB", originalIndexedDb);
    else Reflect.deleteProperty(window, "indexedDB");
    vi.restoreAllMocks();
});

describe("legacy attendance PDF cache cleanup", () => {
    it("deletes exactly decksupervisor-pdf-cache, once, and never touches decksupervisor-print-pdf-cache", () => {
        cleanupLegacyInstructorPdfCache();
        expect(indexedDB.deleteDatabase.mock.calls).toEqual([["decksupervisor-pdf-cache"]]);
        expect(indexedDB.deleteDatabase).not.toHaveBeenCalledWith("decksupervisor-print-pdf-cache");
        expect(indexedDB.open).not.toHaveBeenCalled();
    });

    it("reads the flag from LOCAL storage and writes nothing until the request settles", () => {
        cleanupLegacyInstructorPdfCache();
        expect(local.calls).toEqual([{ op: "get", key: FLAG }]);
        expect(session.calls).toEqual([]);
    });

    it("onsuccess writes the flag \"1\" once, then later calls do nothing", () => {
        cleanupLegacyInstructorPdfCache();
        request.onsuccess?.();
        expect(local.writes()).toEqual([{ op: "set", key: FLAG, value: "1" }]);
        cleanupLegacyInstructorPdfCache();
        expect(indexedDB.deleteDatabase).toHaveBeenCalledTimes(1);
    });

    it("onerror warns and still marks the cleanup complete", () => {
        cleanupLegacyInstructorPdfCache();
        request.error = new Error("fake failure");
        request.onerror?.();
        expect(console.warn).toHaveBeenCalledWith("Could not delete the obsolete attendance PDF cache database.", request.error);
        expect(local.values.get(FLAG)).toBe("1");
    });

    it("onblocked warns and still marks the cleanup complete", () => {
        cleanupLegacyInstructorPdfCache();
        request.onblocked?.();
        expect(console.warn).toHaveBeenCalledWith("Attendance PDF cache cleanup was blocked by another open tab.");
        expect(local.values.get(FLAG)).toBe("1");
    });

    it("a synchronous deleteDatabase failure warns and marks complete", () => {
        const failure = new Error("sync failure");
        indexedDB.deleteDatabase.mockImplementation(() => {
            throw failure;
        });
        expect(() => cleanupLegacyInstructorPdfCache()).not.toThrow();
        expect(console.warn).toHaveBeenCalledWith("Could not start obsolete attendance PDF cache cleanup.", failure);
        expect(local.values.get(FLAG)).toBe("1");
    });

    it("skips deletion only when the flag is exactly \"1\"", () => {
        local.values.set(FLAG, "true");
        cleanupLegacyInstructorPdfCache();
        expect(indexedDB.deleteDatabase).toHaveBeenCalledTimes(1);
        indexedDB.deleteDatabase.mockClear();
        local.values.set(FLAG, "1");
        cleanupLegacyInstructorPdfCache();
        expect(indexedDB.deleteDatabase).not.toHaveBeenCalled();
    });

    it("does not clear the flag or any other key", () => {
        local.values.set("decksupervisor.reportCardAlign", "{}");
        local.values.set(FLAG, "1");
        cleanupLegacyInstructorPdfCache();
        expect(local.calls.some((c) => c.op === "remove")).toBe(false);
        expect(local.values.get("decksupervisor.reportCardAlign")).toBe("{}");
    });

    it("blocked flag reads still delete; blocked flag writes never throw", () => {
        local.behaviour.get = securityError;
        local.behaviour.set = quotaError;
        expect(() => {
            cleanupLegacyInstructorPdfCache();
            request.onsuccess?.();
        }).not.toThrow();
        expect(indexedDB.deleteDatabase.mock.calls).toEqual([["decksupervisor-pdf-cache"]]);
        expect(local.values.size).toBe(0);
    });

    it("does nothing at all when indexedDB is unavailable", () => {
        Object.defineProperty(window, "indexedDB", { configurable: true, value: undefined });
        cleanupLegacyInstructorPdfCache();
        expect(local.calls).toEqual([]);
    });
});
