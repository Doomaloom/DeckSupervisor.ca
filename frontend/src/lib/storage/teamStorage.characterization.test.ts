import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT team-selection storage behaviour with literal keys and values.
import { clearCurrentTeamId, getCurrentTeamId, onCurrentTeamChanged, setCurrentTeamId } from "./teamStorage";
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
    window.addEventListener("cob:current-team-changed", listener);
    return { seen, stop: () => window.removeEventListener("cob:current-team-changed", listener) };
}

describe("current team selection", () => {
    it("stores the id raw under cob:<scope>:currentTeamId in session storage and emits {id}", () => {
        const ev = events();
        setCurrentTeamId("team-1");
        ev.stop();
        expect(session.writes()).toEqual([{ op: "set", key: "cob:user-1:currentTeamId", value: "team-1" }]);
        expect(ev.seen).toEqual([{ id: "team-1" }]);
        expect(getCurrentTeamId()).toBe("team-1");
    });

    it("notifies again for the same id", () => {
        const handler = vi.fn();
        const stop = onCurrentTeamChanged(handler);
        setCurrentTeamId("team-1");
        setCurrentTeamId("team-1");
        stop();
        expect(handler.mock.calls).toEqual([["team-1"], ["team-1"]]);
        expect(session.writes()).toHaveLength(2);
    });

    it("clear removes the key and emits {id: \"\"}", () => {
        setCurrentTeamId("team-1");
        session.calls.length = 0;
        const ev = events();
        clearCurrentTeamId();
        ev.stop();
        expect(session.calls).toEqual([{ op: "remove", key: "cob:user-1:currentTeamId" }]);
        expect(ev.seen).toEqual([{ id: "" }]);
        expect(getCurrentTeamId()).toBe("");
    });

    it("unsubscribe stops delivery; resubscribing after a scope switch hears only later events", () => {
        const first = vi.fn();
        const stop = onCurrentTeamChanged(first);
        setCurrentTeamId("a");
        stop();
        setStorageScope("user-2");
        const second = vi.fn();
        const stop2 = onCurrentTeamChanged(second);
        setCurrentTeamId("b");
        stop2();
        expect(first.mock.calls).toEqual([["a"]]);
        expect(second.mock.calls).toEqual([["b"]]);
        expect(session.values.get("cob:user-2:currentTeamId")).toBe("b");
    });

    it("a detail-less event is delivered as an empty id", () => {
        const handler = vi.fn();
        const stop = onCurrentTeamChanged(handler);
        window.dispatchEvent(new CustomEvent("cob:current-team-changed"));
        stop();
        expect(handler).toHaveBeenCalledWith("");
    });

    it("does not hydrate another account's, guest or unscoped selection", () => {
        session.values.set("cob:guest:currentTeamId", "g");
        session.values.set("cob:user-1:currentTeamId", "u1");
        session.values.set("currentTeamId", "bare");
        setStorageScope("user-2");
        session.calls.length = 0;
        expect(getCurrentTeamId()).toBe("");
        expect(session.calls).toEqual([{ op: "get", key: "cob:user-2:currentTeamId" }]);
    });

    // characterization: current behaviour, see report
    it("blocked read throws; blocked or full write throws and emits nothing", () => {
        session.behaviour.get = securityError;
        expect(() => getCurrentTeamId()).toThrowError(expect.objectContaining({ name: "SecurityError" }));
        session.behaviour.set = quotaError;
        const ev = events();
        expect(() => setCurrentTeamId("t")).toThrowError(expect.objectContaining({ name: "QuotaExceededError" }));
        ev.stop();
        expect(ev.seen).toEqual([]);
    });
});
