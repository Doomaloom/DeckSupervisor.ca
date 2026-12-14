import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT session-selection storage behaviour with literal keys and values.
import {
    clearCurrentSessionId,
    getCurrentSessionId,
    loadSessions,
    onCurrentSessionChanged,
    saveSessions,
    setCurrentSessionId,
} from "./sessionStorage";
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
    vi.spyOn(console, "error").mockImplementation(() => {});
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
    window.addEventListener("cob:current-session-changed", listener);
    return { seen, stop: () => window.removeEventListener("cob:current-session-changed", listener) };
}

describe("current session selection", () => {
    it("stores the id raw under cob:<scope>:currentSessionId in session storage and emits {id}", () => {
        const ev = events();
        setCurrentSessionId("sess-1");
        ev.stop();
        expect(session.writes()).toEqual([{ op: "set", key: "cob:user-1:currentSessionId", value: "sess-1" }]);
        expect(ev.seen).toEqual([{ id: "sess-1" }]);
        expect(getCurrentSessionId()).toBe("sess-1");
    });

    it("notifies again for the same id (one write and one event per call)", () => {
        const handler = vi.fn();
        const stop = onCurrentSessionChanged(handler);
        setCurrentSessionId("sess-1");
        setCurrentSessionId("sess-1");
        stop();
        expect(handler.mock.calls).toEqual([["sess-1"], ["sess-1"]]);
        expect(session.writes()).toHaveLength(2);
    });

    it("clear removes the key and emits {id: \"\"}", () => {
        setCurrentSessionId("sess-1");
        session.calls.length = 0;
        const ev = events();
        clearCurrentSessionId();
        ev.stop();
        expect(session.calls).toEqual([{ op: "remove", key: "cob:user-1:currentSessionId" }]);
        expect(ev.seen).toEqual([{ id: "" }]);
        expect(getCurrentSessionId()).toBe("");
    });

    it("clearing when nothing is stored still removes and emits", () => {
        const handler = vi.fn();
        const stop = onCurrentSessionChanged(handler);
        clearCurrentSessionId();
        stop();
        expect(session.calls).toEqual([{ op: "remove", key: "cob:user-1:currentSessionId" }]);
        expect(handler.mock.calls).toEqual([[""]]);
    });

    it("unsubscribe stops delivery and a later subscriber receives only later events", () => {
        const first = vi.fn();
        const stop = onCurrentSessionChanged(first);
        setCurrentSessionId("a");
        stop();
        setCurrentSessionId("b");
        const second = vi.fn();
        const stop2 = onCurrentSessionChanged(second);
        setCurrentSessionId("c");
        stop2();
        expect(first.mock.calls).toEqual([["a"]]);
        expect(second.mock.calls).toEqual([["c"]]);
    });

    it("the event name is not scoped: a listener survives a scope switch and sees the new scope's writes", () => {
        const handler = vi.fn();
        const stop = onCurrentSessionChanged(handler);
        setStorageScope("user-2");
        setCurrentSessionId("sess-9");
        stop();
        expect(handler.mock.calls).toEqual([["sess-9"]]);
        expect(session.values.get("cob:user-2:currentSessionId")).toBe("sess-9");
        expect(session.values.has("cob:user-1:currentSessionId")).toBe(false);
    });

    it("a detail-less event is delivered as an empty id", () => {
        const handler = vi.fn();
        const stop = onCurrentSessionChanged(handler);
        window.dispatchEvent(new CustomEvent("cob:current-session-changed"));
        stop();
        expect(handler).toHaveBeenCalledWith("");
    });

    it("does not hydrate a selection from another account, guest or an unscoped key", () => {
        session.values.set("cob:guest:currentSessionId", "guest-sess");
        session.values.set("cob:user-1:currentSessionId", "u1-sess");
        session.values.set("currentSessionId", "bare");
        setStorageScope("user-2");
        session.calls.length = 0;
        expect(getCurrentSessionId()).toBe("");
        expect(session.calls).toEqual([{ op: "get", key: "cob:user-2:currentSessionId" }]);
    });
});

describe("saved sessions list", () => {
    const entry = {
        id: "s1", sessionDay: "Tu", sessionSeason: "Fall", startDate: "2026-09-01",
        endDate: "2026-10-20", instructors: [{ name: "Fake Instructor" }],
    };
    it("is JSON under cob:<scope>:sessions with no event", () => {
        const ev = events();
        saveSessions([entry]);
        ev.stop();
        expect(session.writes()).toEqual([{ op: "set", key: "cob:user-1:sessions", value: JSON.stringify([entry]) }]);
        expect(ev.seen).toEqual([]);
        expect(loadSessions()).toEqual([entry]);
    });
    it("missing or malformed values read as an empty list", () => {
        expect(loadSessions()).toEqual([]);
        session.values.set("cob:user-1:sessions", "{oops");
        expect(loadSessions()).toEqual([]);
        expect(console.error).toHaveBeenCalledWith("Failed to parse stored sessions", expect.any(SyntaxError));
    });
    // characterization: current behaviour, see report
    it("blocked reads throw from loadSessions and getCurrentSessionId (not caught); blocked writes throw", () => {
        session.behaviour.get = securityError;
        expect(() => loadSessions()).toThrowError(expect.objectContaining({ name: "SecurityError" }));
        expect(() => getCurrentSessionId()).toThrowError(expect.objectContaining({ name: "SecurityError" }));
        session.behaviour.set = quotaError;
        const ev = events();
        expect(() => saveSessions([entry])).toThrowError(expect.objectContaining({ name: "QuotaExceededError" }));
        expect(() => setCurrentSessionId("x")).toThrowError(expect.objectContaining({ name: "QuotaExceededError" }));
        ev.stop();
        expect(ev.seen).toEqual([]);
    });
});
