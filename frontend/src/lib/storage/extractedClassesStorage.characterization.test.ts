import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT extracted-classes storage behaviour with literal keys and values.
import type { ExtractedClass } from "../../types/app";
import {
    getExtractedClassesByScope,
    getExtractedClassesBySession,
    getExtractedClassesForScope,
    getExtractedClassesForSession,
    onExtractedClassesBySessionUpdated,
    onExtractedClassesUpdated,
    setExtractedClassesForScope,
    setExtractedClassesForSession,
} from "./extractedClassesStorage";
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
const cls: ExtractedClass = {
    sessionKey: "k", dayOfWeek: "Tu", sessionSeason: "Fall", sessionYear: 2026, courseCode: "111",
    serviceName: "Splash 1", location: "Pool", startTime24: "09:00", endTime24: "09:30",
    durationMinutes: 30, studentCount: 1, waitlistCount: 0,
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
function events(name: string) {
    const seen: unknown[] = [];
    const listener = (e: Event) => seen.push((e as CustomEvent).detail);
    window.addEventListener(name, listener);
    return { seen, stop: () => window.removeEventListener(name, listener) };
}

describe("extracted classes by team/term scope", () => {
    it("writes extractedClassesByScope[<team>::<term>] to session storage and emits {scopeKey}", () => {
        const ev = events("cob:user-1:extracted-classes-updated");
        setExtractedClassesForScope("team-1", "fall-2026", [cls]);
        ev.stop();
        expect(session.writes()).toEqual([
            { op: "set", key: "cob:user-1:extractedClassesByScope", value: JSON.stringify({ "team-1::fall-2026": [cls] }) },
        ]);
        expect(local.calls).toEqual([]);
        expect(ev.seen).toEqual([{ scopeKey: "team-1::fall-2026" }]);
        expect(getExtractedClassesForScope("team-1", "fall-2026")).toEqual([cls]);
        expect(getExtractedClassesByScope()).toEqual({ "team-1::fall-2026": [cls] });
    });

    it("an empty team or term writes nothing, emits nothing and reads as empty", () => {
        const ev = events("cob:user-1:extracted-classes-updated");
        setExtractedClassesForScope("", "t", [cls]);
        setExtractedClassesForScope("t", "", [cls]);
        ev.stop();
        expect(session.calls).toEqual([]);
        expect(ev.seen).toEqual([]);
        expect(getExtractedClassesForScope("", "t")).toEqual([]);
    });

    it("replacing with the same classes still writes and emits each time", () => {
        const handler = vi.fn();
        const stop = onExtractedClassesUpdated(handler);
        setExtractedClassesForScope("a", "b", [cls]);
        setExtractedClassesForScope("a", "b", [cls]);
        stop();
        expect(handler.mock.calls).toEqual([["a::b"], ["a::b"]]);
        expect(session.writes()).toHaveLength(2);
    });

    it("writing an empty list keeps the entry as [] (no removal)", () => {
        setExtractedClassesForScope("a", "b", [cls]);
        setExtractedClassesForScope("a", "b", []);
        expect(session.values.get("cob:user-1:extractedClassesByScope")).toBe('{"a::b":[]}');
    });

    it("the event name is scoped, so a listener from before a scope switch hears nothing afterwards", () => {
        const old = vi.fn();
        const stopOld = onExtractedClassesUpdated(old);
        setStorageScope("user-2");
        const fresh = vi.fn();
        const stopNew = onExtractedClassesUpdated(fresh);
        setExtractedClassesForScope("a", "b", [cls]);
        stopOld();
        stopNew();
        expect(old).not.toHaveBeenCalled();
        expect(fresh.mock.calls).toEqual([["a::b"]]);
    });

    it("unsubscribe stops delivery; a detail-less event is delivered as an empty key", () => {
        const handler = vi.fn();
        const stop = onExtractedClassesUpdated(handler);
        window.dispatchEvent(new CustomEvent("cob:user-1:extracted-classes-updated"));
        stop();
        setExtractedClassesForScope("a", "b", [cls]);
        expect(handler.mock.calls).toEqual([[""]]);
    });
});

describe("extracted classes by session", () => {
    it("writes extractedClassesBySession[sessionId] to session storage and emits {sessionId}", () => {
        const ev = events("cob:user-1:extracted-classes-by-session-updated");
        setExtractedClassesForSession("sess-1", [cls]);
        ev.stop();
        expect(session.writes()).toEqual([
            { op: "set", key: "cob:user-1:extractedClassesBySession", value: JSON.stringify({ "sess-1": [cls] }) },
        ]);
        expect(ev.seen).toEqual([{ sessionId: "sess-1" }]);
        expect(getExtractedClassesForSession("sess-1")).toEqual([cls]);
        expect(getExtractedClassesBySession()).toEqual({ "sess-1": [cls] });
    });

    it("an empty session id writes nothing and reads as empty", () => {
        const ev = events("cob:user-1:extracted-classes-by-session-updated");
        setExtractedClassesForSession("", [cls]);
        ev.stop();
        expect(session.calls).toEqual([]);
        expect(ev.seen).toEqual([]);
        expect(getExtractedClassesForSession("")).toEqual([]);
    });

    it("keeps sessions apart, notifies on same-id writes, and supports unsubscribe and resubscribe", () => {
        const first = vi.fn();
        const stop = onExtractedClassesBySessionUpdated(first);
        setExtractedClassesForSession("a", [cls]);
        setExtractedClassesForSession("a", [cls]);
        setExtractedClassesForSession("b", []);
        stop();
        setExtractedClassesForSession("c", []);
        const second = vi.fn();
        const stop2 = onExtractedClassesBySessionUpdated(second);
        setExtractedClassesForSession("d", []);
        stop2();
        expect(first.mock.calls).toEqual([["a"], ["a"], ["b"]]);
        expect(second.mock.calls).toEqual([["d"]]);
        expect(Object.keys(getExtractedClassesBySession())).toEqual(["a", "b", "c", "d"]);
    });

    it("does not hydrate another scope's or unscoped data", () => {
        session.values.set("cob:guest:extractedClassesBySession", JSON.stringify({ s: [cls] }));
        session.values.set("extractedClassesBySession", JSON.stringify({ s: [cls] }));
        session.calls.length = 0;
        expect(getExtractedClassesForSession("s")).toEqual([]);
        expect(session.calls).toEqual([{ op: "get", key: "cob:user-1:extractedClassesBySession" }]);
    });
});

describe("failure modes", () => {
    it("malformed JSON reads as empty, logs, and the next write replaces it", () => {
        session.values.set("cob:user-1:extractedClassesBySession", "[[[");
        expect(getExtractedClassesForSession("s")).toEqual([]);
        expect(console.error).toHaveBeenCalledWith(
            "Failed to parse cob:user-1:extractedClassesBySession from session storage",
            expect.any(SyntaxError),
        );
        setExtractedClassesForSession("s", [cls]);
        expect(session.values.get("cob:user-1:extractedClassesBySession")).toBe(JSON.stringify({ s: [cls] }));
    });

    it("blocked reads fall back to empty; blocked or full writes throw and emit nothing", () => {
        session.behaviour.get = securityError;
        expect(getExtractedClassesForSession("s")).toEqual([]);
        expect(getExtractedClassesForScope("a", "b")).toEqual([]);
        session.behaviour.get = undefined;
        session.behaviour.set = quotaError;
        const a = events("cob:user-1:extracted-classes-updated");
        const b = events("cob:user-1:extracted-classes-by-session-updated");
        expect(() => setExtractedClassesForSession("s", [cls])).toThrowError(expect.objectContaining({ name: "QuotaExceededError" }));
        session.behaviour.set = securityError;
        expect(() => setExtractedClassesForScope("a", "b", [cls])).toThrowError(expect.objectContaining({ name: "SecurityError" }));
        a.stop();
        b.stop();
        expect(a.seen).toEqual([]);
        expect(b.seen).toEqual([]);
    });
});
