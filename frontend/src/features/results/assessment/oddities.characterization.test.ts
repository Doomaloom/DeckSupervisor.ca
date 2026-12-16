import { clearParticipantStorage, getParticipantItem, setParticipantItem } from "../../../lib/storage/participantStorage";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT ignored-oddity storage (caller-supplied key, memory, JSON array of ids).
import { loadIgnoredOddities, saveIgnoredOddities } from "./oddities";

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
});
afterEach(() => {
    session.restore();
    local.restore();
    vi.restoreAllMocks();
});

// The page builds this key as getScopedKey("results-oddities-ignored:<sessionId>").
const KEY = "cob:user-1:results-oddities-ignored:sess-1";

describe("ignored oddities storage", () => {
    it("writes a JSON array of ids in insertion order in memory under the supplied key", () => {
        saveIgnoredOddities(KEY, new Set(["b", "a"]));
        expect(local.calls).toEqual([]);
        expect(session.calls).toEqual([]);
        expect([...loadIgnoredOddities(KEY)]).toEqual(["b", "a"]);
    });

    it("an empty set is stored as [] (not removed)", () => {
        saveIgnoredOddities(KEY, new Set());
        expect(getParticipantItem(KEY)).toBe("[]");
        expect(local.calls.some((c) => c.op === "remove")).toBe(false);
    });

    it("reads nothing for another key, and keeps only string entries", () => {
        setParticipantItem(KEY, JSON.stringify(["a", 1, null, "b", {}]));
        expect([...loadIgnoredOddities(KEY)]).toEqual(["a", "b"]);
        expect(loadIgnoredOddities("cob:user-2:results-oddities-ignored:sess-1").size).toBe(0);
    });

    it("malformed JSON, non-array JSON and blocked reads read as nothing ignored", () => {
        local.values.set(KEY, "{bad");
        expect(loadIgnoredOddities(KEY).size).toBe(0);
        local.values.set(KEY, '{"a":1}');
        expect(loadIgnoredOddities(KEY).size).toBe(0);
        local.behaviour.get = securityError;
        expect(loadIgnoredOddities(KEY).size).toBe(0);
    });

    it("drops ignored findings on clear without reading or removing old local entries", () => {
        local.values.set(KEY, '["old"]');
        saveIgnoredOddities(KEY, new Set(["new"]));
        clearParticipantStorage();
        expect(loadIgnoredOddities(KEY).size).toBe(0);
        expect(local.values.get(KEY)).toBe('["old"]');
        expect(local.calls).toEqual([]);
    });

    it("works with blocked and full storage", () => {
        local.behaviour.set = securityError;
        expect(() => saveIgnoredOddities(KEY, new Set(["a"]))).not.toThrow();
        local.behaviour.set = quotaError;
        expect(() => saveIgnoredOddities(KEY, new Set(["a"]))).not.toThrow();
        expect(local.values.size).toBe(0);
    });
});
