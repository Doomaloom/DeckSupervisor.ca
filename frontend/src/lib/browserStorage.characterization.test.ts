import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT browserStorage adapter behaviour (session storage with memory fallback).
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
let session: ReturnType<typeof instrument>;
let local: ReturnType<typeof instrument>;
let mod: typeof import("./browserStorage");
beforeEach(async () => {
    session = instrument("sessionStorage");
    local = instrument("localStorage");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.resetModules();
    mod = await import("./browserStorage");
});
afterEach(() => {
    session.restore();
    local.restore();
    vi.restoreAllMocks();
});

describe("browserStorage adapter", () => {
    it("reads, writes and removes through session storage only, with unchanged keys and values", () => {
        expect(mod.getStoredItem("k")).toBeNull();
        mod.setStoredItem("k", "v");
        expect(mod.getStoredItem("k")).toBe("v");
        mod.removeStoredItem("k");
        expect(session.calls).toEqual([
            { op: "get", key: "k" },
            { op: "set", key: "k", value: "v" },
            { op: "get", key: "k" },
            { op: "remove", key: "k" },
        ]);
        expect(local.calls).toEqual([]);
    });

    it("the Supabase session adapter delegates to the same session-storage functions", () => {
        mod.supabaseSessionStorage.setItem("sb-fake-auth-token", "{}");
        expect(mod.supabaseSessionStorage.getItem("sb-fake-auth-token")).toBe("{}");
        mod.supabaseSessionStorage.removeItem("sb-fake-auth-token");
        expect(session.calls.map((c) => c.op)).toEqual(["set", "get", "remove"]);
        expect(session.values.size).toBe(0);
    });

    it("falls back to an in-memory map when reading window.sessionStorage throws, and logs once per access", () => {
        session.restore();
        Object.defineProperty(window, "sessionStorage", {
            configurable: true,
            get() {
                throw new DOMException("blocked", "SecurityError");
            },
        });
        mod.setStoredItem("k", "v");
        expect(mod.getStoredItem("k")).toBe("v");
        expect(mod.getStoredItem("other")).toBeNull();
        mod.removeStoredItem("k");
        expect(mod.getStoredItem("k")).toBeNull();
        expect(console.error).toHaveBeenCalledTimes(5);
        expect(console.error).toHaveBeenCalledWith("Session storage is unavailable", expect.objectContaining({ name: "SecurityError" }));
        expect(local.calls).toEqual([]);
    });

    it("the memory fallback outlives recovery of session storage but is no longer read", () => {
        session.restore();
        Object.defineProperty(window, "sessionStorage", {
            configurable: true,
            get() {
                throw new DOMException("blocked", "SecurityError");
            },
        });
        mod.setStoredItem("k", "memory-value");
        const recovered = instrument("sessionStorage");
        expect(mod.getStoredItem("k")).toBeNull();
        recovered.restore();
    });

    // characterization: current behaviour, see report
    it("when the Storage methods throw (rather than the getter), the adapter does not catch", () => {
        session.behaviour.get = securityError;
        expect(() => mod.getStoredItem("k")).toThrowError(expect.objectContaining({ name: "SecurityError" }));
        session.behaviour.set = quotaError;
        expect(() => mod.setStoredItem("k", "v")).toThrowError(expect.objectContaining({ name: "QuotaExceededError" }));
        expect(session.values.has("k")).toBe(false);
    });
});
