// Characterization tests: pin CURRENT storage-scope behaviour. Expected keys and
// values are written as literals on purpose; do not import production constants.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

describe("storage scope", () => {
    let session: ReturnType<typeof instrument>;
    let scope: typeof import("./storageScope");

    beforeEach(async () => {
        session = instrument("sessionStorage");
        vi.resetModules();
        scope = await import("./storageScope");
    });
    afterEach(() => {
        session.restore();
        vi.restoreAllMocks();
    });

    it("falls back to the guest scope and prefixes keys with cob:<scope>:", () => {
        expect(scope.getStorageScope()).toBe("guest");
        expect(scope.getScopedKey("selectedDay")).toBe("cob:guest:selectedDay");
        // Only the stored scope key is consulted, in session storage.
        expect(session.calls).toEqual([{ op: "get", key: "cob:storageScope" }]);
    });

    it("hydrates the scope once from cob:storageScope and then caches it", () => {
        session.values.set("cob:storageScope", "user-abc");
        expect(scope.getStorageScope()).toBe("user-abc");
        expect(scope.getScopedKey("x")).toBe("cob:user-abc:x");
        session.values.set("cob:storageScope", "someone-else");
        expect(scope.getStorageScope()).toBe("user-abc");
        expect(session.calls.filter((c) => c.op === "get")).toHaveLength(1);
    });

    it("an empty stored scope reads as guest", () => {
        session.values.set("cob:storageScope", "");
        expect(scope.getStorageScope()).toBe("guest");
    });

    it("setStorageScope writes cob:storageScope in session storage and emits {scope}", () => {
        const seen: unknown[] = [];
        const listener = (e: Event) => seen.push((e as CustomEvent).detail);
        window.addEventListener("cob:storage-scope-changed", listener);
        scope.setStorageScope("user-1");
        window.removeEventListener("cob:storage-scope-changed", listener);

        expect(session.writes()).toEqual([
            { op: "set", key: "cob:storageScope", value: "user-1" },
        ]);
        expect(seen).toEqual([{ scope: "user-1" }]);
        expect(scope.getScopedKey("k")).toBe("cob:user-1:k");
    });

    it("emits and writes again when called with the same scope (audit claim verified)", () => {
        const handler = vi.fn();
        const stop = scope.onStorageScopeChanged(handler);
        scope.setStorageScope("user-1");
        scope.setStorageScope("user-1");
        stop();
        expect(handler.mock.calls).toEqual([["user-1"], ["user-1"]]);
        expect(session.writes()).toHaveLength(2);
    });

    it("an empty scope string becomes guest in the write, the cache and the event", () => {
        const handler = vi.fn();
        scope.onStorageScopeChanged(handler);
        scope.setStorageScope("");
        expect(session.writes()).toEqual([
            { op: "set", key: "cob:storageScope", value: "guest" },
        ]);
        expect(handler).toHaveBeenCalledWith("guest");
    });

    it("unsubscribe stops delivery; resubscribing receives only later scopes", () => {
        const first = vi.fn();
        const stop = scope.onStorageScopeChanged(first);
        scope.setStorageScope("user-1");
        stop();
        scope.setStorageScope("user-2");
        expect(first.mock.calls).toEqual([["user-1"]]);

        const second = vi.fn();
        const stop2 = scope.onStorageScopeChanged(second);
        scope.setStorageScope("user-3");
        stop2();
        expect(second.mock.calls).toEqual([["user-3"]]);
    });

    it("a scope event without detail is delivered as guest", () => {
        const handler = vi.fn();
        const stop = scope.onStorageScopeChanged(handler);
        window.dispatchEvent(new CustomEvent("cob:storage-scope-changed"));
        stop();
        expect(handler).toHaveBeenCalledWith("guest");
    });

    // characterization: current behaviour, see report
    it("quota failure on setItem still switches the cached scope but emits nothing and throws", () => {
        const handler = vi.fn();
        const stop = scope.onStorageScopeChanged(handler);
        session.behaviour.set = quotaError;
        expect(() => scope.setStorageScope("user-9")).toThrowError(
            expect.objectContaining({ name: "QuotaExceededError" }),
        );
        stop();
        expect(handler).not.toHaveBeenCalled();
        expect(scope.getScopedKey("k")).toBe("cob:user-9:k");
    });

    // characterization: current behaviour, see report
    it("blocked storage on the first read throws SecurityError out of getStorageScope", () => {
        session.behaviour.get = securityError;
        expect(() => scope.getStorageScope()).toThrowError(
            expect.objectContaining({ name: "SecurityError" }),
        );
    });
});
