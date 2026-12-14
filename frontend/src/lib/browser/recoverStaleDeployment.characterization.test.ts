import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT deployment-recovery marker (session storage, one marker per bundle URL).
import { registerStaleDeploymentRecovery } from "./recoverStaleDeployment";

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
let events: EventTarget;
let reload: ReturnType<typeof vi.fn>;
// import.meta.url of the production module (a bundle URL in production). Moving or renaming the module changes this expectation on purpose.
const KEY = "deployment-recovery:" + import.meta.url.replace(/[^/]*$/, "recoverStaleDeployment.ts");

beforeEach(() => {
    session = instrument("sessionStorage");
    local = instrument("localStorage");
    events = new EventTarget();
    reload = vi.fn();
    vi.stubGlobal("window", {
        addEventListener: events.addEventListener.bind(events),
        sessionStorage: window.sessionStorage,
        localStorage: window.localStorage,
        location: { reload },
    });
});
afterEach(() => {
    vi.unstubAllGlobals();
    session.restore();
    local.restore();
});
function preloadError() {
    const event = new Event("vite:preloadError", { cancelable: true });
    events.dispatchEvent(event);
    return event;
}

describe("deployment recovery marker", () => {
    it("the key is deployment-recovery:<bundle url>, value \"1\", in session storage only, written once before the reload", () => {
        expect(KEY.startsWith("deployment-recovery:file:///")).toBe(true);
        registerStaleDeploymentRecovery();
        expect(session.calls).toEqual([]);
        const event = preloadError();
        expect(session.calls).toEqual([
            { op: "get", key: KEY },
            { op: "set", key: KEY, value: "1" },
        ]);
        expect(local.calls).toEqual([]);
        expect(event.defaultPrevented).toBe(true);
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it("an existing marker (any value) stops a second reload, lets the event through, and writes nothing", () => {
        session.values.set(KEY, "anything");
        registerStaleDeploymentRecovery();
        expect(preloadError().defaultPrevented).toBe(false);
        expect(reload).not.toHaveBeenCalled();
        expect(session.writes()).toEqual([]);
    });

    it("a marker for a different bundle url does not count", () => {
        session.values.set("deployment-recovery:file:///other/bundle.js", "1");
        registerStaleDeploymentRecovery();
        expect(preloadError().defaultPrevented).toBe(true);
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it("the marker is never removed, so a second error in the same tab does not reload again", () => {
        registerStaleDeploymentRecovery();
        preloadError();
        const second = preloadError();
        expect(second.defaultPrevented).toBe(false);
        expect(reload).toHaveBeenCalledTimes(1);
        expect(session.calls.some((c) => c.op === "remove")).toBe(false);
    });

    it("blocked reads or full writes mean no reload and the normal error path", () => {
        session.behaviour.get = securityError;
        registerStaleDeploymentRecovery();
        expect(preloadError().defaultPrevented).toBe(false);
        session.behaviour.get = undefined;
        session.behaviour.set = quotaError;
        expect(preloadError().defaultPrevented).toBe(false);
        expect(reload).not.toHaveBeenCalled();
    });
});
