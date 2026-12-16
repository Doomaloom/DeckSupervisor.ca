import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT report-card alignment storage (decksupervisor.reportCardAlign, local storage, unscoped).
import { loadCardAlign, noCardAlign, saveCardAlign } from "./cardAlign";
import { setStorageScope } from "../../../lib/storage/storageScope";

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
beforeEach(() => {
    session = instrument("sessionStorage");
    local = instrument("localStorage");
    setStorageScope("user-1");
    session.calls.length = 0;
});
afterEach(() => {
    session.restore();
    local.restore();
    vi.restoreAllMocks();
});

describe("report card alignment storage", () => {
    it("defaults to no adjustment when nothing is stored", () => {
        expect(loadCardAlign()).toEqual({ frontX: 0, frontY: 0, insideX: 0, insideY: 0, stretch: 100 });
        expect(noCardAlign).toEqual({ frontX: 0, frontY: 0, insideX: 0, insideY: 0, stretch: 100 });
        expect(local.calls).toEqual([{ op: "get", key: "decksupervisor.reportCardAlign" }]);
    });

    it("writes clamped JSON to the unscoped key in LOCAL storage, once, with no event", () => {
        const seen: string[] = [];
        const listener = (e: Event) => seen.push(e.type);
        window.addEventListener("decksupervisor.reportCardAlign", listener);
        saveCardAlign({ frontX: 99, frontY: -99, insideX: 1.5, insideY: 0, stretch: 200 });
        window.removeEventListener("decksupervisor.reportCardAlign", listener);
        expect(local.writes()).toEqual([
            {
                op: "set",
                key: "decksupervisor.reportCardAlign",
                value: '{"frontX":15,"frontY":-15,"insideX":1.5,"insideY":0,"stretch":105}',
            },
        ]);
        expect(session.calls).toEqual([]);
        expect(seen).toEqual([]);
        expect(loadCardAlign()).toEqual({ frontX: 15, frontY: -15, insideX: 1.5, insideY: 0, stretch: 105 });
    });

    it("clamps and defaults stored values on read, including a low stretch and non-numbers", () => {
        local.values.set(
            "decksupervisor.reportCardAlign",
            JSON.stringify({ frontX: "3", frontY: 2, insideX: null, insideY: -20, stretch: 50 }),
        );
        expect(loadCardAlign()).toEqual({ frontX: 0, frontY: 2, insideX: 0, insideY: -15, stretch: 95 });
    });

    it("is not account scoped: the same value is read after a scope switch", () => {
        saveCardAlign({ ...noCardAlign, frontX: 4 });
        setStorageScope("user-2");
        expect(loadCardAlign().frontX).toBe(4);
    });

    it("malformed JSON, blocked reads and non-object JSON read as no adjustment without throwing", () => {
        local.values.set("decksupervisor.reportCardAlign", "{bad");
        expect(loadCardAlign()).toBe(noCardAlign);
        local.values.set("decksupervisor.reportCardAlign", "5");
        expect(loadCardAlign()).toEqual(noCardAlign);
        local.behaviour.get = securityError;
        expect(loadCardAlign()).toBe(noCardAlign);
    });

    it("blocked and full writes are swallowed (the adjustment lasts for the popup only)", () => {
        local.behaviour.set = securityError;
        expect(() => saveCardAlign({ ...noCardAlign, frontX: 4 })).not.toThrow();
        local.behaviour.set = quotaError;
        expect(() => saveCardAlign({ ...noCardAlign, frontX: 4 })).not.toThrow();
        expect(local.values.size).toBe(0);
    });
});
