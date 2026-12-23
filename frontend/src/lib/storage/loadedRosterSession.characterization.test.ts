import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getLoadedRosterSession, setLoadedRosterSession } from "./loadedRosterSession";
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

describe("loadedRosterSession:<day>", () => {
    it("is a raw string under cob:<scope>:loadedRosterSession:<day> in session storage, one write, no event", () => {
        const seen: unknown[] = [];
        const listener = (e: Event) => seen.push(e.type);
        window.addEventListener("cob:user-1:loadedRosterSession:Tu", listener);
        window.addEventListener("cob:user-1:students-updated", listener);
        setLoadedRosterSession("Tu", "sess-1");
        window.removeEventListener("cob:user-1:loadedRosterSession:Tu", listener);
        window.removeEventListener("cob:user-1:students-updated", listener);
        expect(session.writes()).toEqual([{ op: "set", key: "cob:user-1:loadedRosterSession:Tu", value: "sess-1" }]);
        expect(local.calls).toEqual([]);
        expect(seen).toEqual([]);
        expect(getLoadedRosterSession("Tu")).toBe("sess-1");
        expect(getLoadedRosterSession("We")).toBe("");
    });

    it("is per day and per scope; an empty session id is stored as an empty string, not removed", () => {
        setLoadedRosterSession("Tu", "a");
        setLoadedRosterSession("We", "b");
        setLoadedRosterSession("Tu", "");
        expect(session.values.get("cob:user-1:loadedRosterSession:Tu")).toBe("");
        expect(session.values.get("cob:user-1:loadedRosterSession:We")).toBe("b");
        setStorageScope("user-2");
        expect(getLoadedRosterSession("We")).toBe("");
    });

    // characterization: current behaviour, see report
    it("blocked reads and full writes throw", () => {
        session.behaviour.get = securityError;
        expect(() => getLoadedRosterSession("Tu")).toThrowError(expect.objectContaining({ name: "SecurityError" }));
        session.behaviour.set = quotaError;
        expect(() => setLoadedRosterSession("Tu", "a")).toThrowError(expect.objectContaining({ name: "QuotaExceededError" }));
    });
});
