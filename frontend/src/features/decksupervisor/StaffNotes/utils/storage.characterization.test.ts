import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT staff notes (guest notes) storage: local storage, scoped keys.
import { setStorageScope } from "../../../../lib/storage/storageScope";
import { buildStorageKey, loadJson, saveJson } from "./storage";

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
    vi.spyOn(console, "error").mockImplementation(() => {});
    setStorageScope("guest");
    session.calls.length = 0;
});
afterEach(() => {
    session.restore();
    local.restore();
    vi.restoreAllMocks();
});

describe("staff notes storage", () => {
    it("keys are cob:<scope>:notes::<sessionId>::<tab>, including for the guest scope", () => {
        expect(buildStorageKey("sess-1", "general")).toBe("cob:guest:notes::sess-1::general");
        expect(buildStorageKey("sess-1", "todo")).toBe("cob:guest:notes::sess-1::todo");
        expect(buildStorageKey("sess-1", "report")).toBe("cob:guest:notes::sess-1::report");
        setStorageScope("user-1");
        expect(buildStorageKey("sess-1", "coaching")).toBe("cob:user-1:notes::sess-1::coaching");
        expect(buildStorageKey("", "feedback")).toBe("cob:user-1:notes::::feedback");
    });

    it("writes JSON to LOCAL storage (not session storage), one write, no event", () => {
        const events: string[] = [];
        const listener = (e: Event) => events.push(e.type);
        window.addEventListener("cob:guest:notes", listener);
        const notes = [{ id: "n1", createdAt: "2026-09-01T00:00:00.000Z", text: "Fake note" }];
        saveJson("cob:guest:notes::s::general", notes);
        window.removeEventListener("cob:guest:notes", listener);
        expect(local.writes()).toEqual([
            { op: "set", key: "cob:guest:notes::s::general", value: JSON.stringify(notes) },
        ]);
        expect(session.calls).toEqual([]);
        expect(events).toEqual([]);
        expect(loadJson("cob:guest:notes::s::general", [])).toEqual(notes);
    });

    it("missing, empty-string and malformed values return the fallback; only malformed logs", () => {
        expect(loadJson("k", ["fallback"])).toEqual(["fallback"]);
        local.values.set("k", "");
        expect(loadJson("k", ["fallback"])).toEqual(["fallback"]);
        expect(console.error).not.toHaveBeenCalled();
        local.values.set("k", "{bad");
        expect(loadJson("k", ["fallback"])).toEqual(["fallback"]);
        expect(console.error).toHaveBeenCalledWith("Failed to parse k from localStorage", expect.any(SyntaxError));
        expect(local.values.get("k")).toBe("{bad");
    });

    it("blocked reads fall back and log; blocked or full writes throw", () => {
        local.behaviour.get = securityError;
        expect(loadJson("k", 7)).toBe(7);
        expect(console.error).toHaveBeenCalledWith("Failed to parse k from localStorage", expect.objectContaining({ name: "SecurityError" }));
        local.behaviour.set = quotaError;
        expect(() => saveJson("k", [1])).toThrowError(expect.objectContaining({ name: "QuotaExceededError" }));
        local.behaviour.set = securityError;
        expect(() => saveJson("k", [1])).toThrowError(expect.objectContaining({ name: "SecurityError" }));
    });

    // characterization: current behaviour, see report
    it("notes written under the guest scope are not visible after switching accounts (key changes with scope)", () => {
        saveJson(buildStorageKey("s", "general"), [{ id: "a" }]);
        setStorageScope("user-2");
        expect(loadJson(buildStorageKey("s", "general"), [])).toEqual([]);
        expect(local.values.has("cob:guest:notes::s::general")).toBe(true);
    });
});
