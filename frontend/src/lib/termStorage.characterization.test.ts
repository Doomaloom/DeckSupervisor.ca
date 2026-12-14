import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT term-selection storage behaviour with literal keys and values.
import { clearCurrentTermKey, getCurrentTermKey, onCurrentTermChanged, setCurrentTermKey } from "./termStorage";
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
let session: ReturnType<typeof instrument>;
beforeEach(() => {
    session = instrument("sessionStorage");
    setStorageScope("user-1");
    session.calls.length = 0;
});
afterEach(() => {
    session.restore();
    vi.restoreAllMocks();
});
function events() {
    const seen: unknown[] = [];
    const listener = (e: Event) => seen.push((e as CustomEvent).detail);
    window.addEventListener("cob:current-term-changed", listener);
    return { seen, stop: () => window.removeEventListener("cob:current-term-changed", listener) };
}

describe("current term selection", () => {
    it("stores the key raw under cob:<scope>:currentTermKey in session storage and emits {key}", () => {
        const ev = events();
        setCurrentTermKey("fall-2026");
        ev.stop();
        expect(session.writes()).toEqual([{ op: "set", key: "cob:user-1:currentTermKey", value: "fall-2026" }]);
        expect(ev.seen).toEqual([{ key: "fall-2026" }]);
        expect(getCurrentTermKey()).toBe("fall-2026");
    });

    it("notifies again for the same key", () => {
        const handler = vi.fn();
        const stop = onCurrentTermChanged(handler);
        setCurrentTermKey("fall-2026");
        setCurrentTermKey("fall-2026");
        stop();
        expect(handler.mock.calls).toEqual([["fall-2026"], ["fall-2026"]]);
        expect(session.writes()).toHaveLength(2);
    });

    it("clear removes the key and emits {key: \"\"}", () => {
        setCurrentTermKey("fall-2026");
        session.calls.length = 0;
        const ev = events();
        clearCurrentTermKey();
        ev.stop();
        expect(session.calls).toEqual([{ op: "remove", key: "cob:user-1:currentTermKey" }]);
        expect(ev.seen).toEqual([{ key: "" }]);
        expect(getCurrentTermKey()).toBe("");
    });

    it("unsubscribe stops delivery; resubscribing after a scope switch hears only later events", () => {
        const first = vi.fn();
        const stop = onCurrentTermChanged(first);
        setCurrentTermKey("a");
        stop();
        setStorageScope("user-2");
        const second = vi.fn();
        const stop2 = onCurrentTermChanged(second);
        setCurrentTermKey("b");
        stop2();
        expect(first.mock.calls).toEqual([["a"]]);
        expect(second.mock.calls).toEqual([["b"]]);
        expect(session.values.get("cob:user-2:currentTermKey")).toBe("b");
    });

    it("a detail-less event is delivered as an empty key", () => {
        const handler = vi.fn();
        const stop = onCurrentTermChanged(handler);
        window.dispatchEvent(new CustomEvent("cob:current-term-changed"));
        stop();
        expect(handler).toHaveBeenCalledWith("");
    });

    it("does not hydrate another account's, guest or unscoped selection", () => {
        session.values.set("cob:guest:currentTermKey", "g");
        session.values.set("cob:user-1:currentTermKey", "u1");
        session.values.set("currentTermKey", "bare");
        setStorageScope("user-2");
        session.calls.length = 0;
        expect(getCurrentTermKey()).toBe("");
        expect(session.calls).toEqual([{ op: "get", key: "cob:user-2:currentTermKey" }]);
    });

    // characterization: current behaviour, see report
    it("blocked read throws; blocked or full write throws and emits nothing", () => {
        session.behaviour.get = securityError;
        expect(() => getCurrentTermKey()).toThrowError(expect.objectContaining({ name: "SecurityError" }));
        session.behaviour.set = quotaError;
        const ev = events();
        expect(() => setCurrentTermKey("t")).toThrowError(expect.objectContaining({ name: "QuotaExceededError" }));
        ev.stop();
        expect(ev.seen).toEqual([]);
    });
});
