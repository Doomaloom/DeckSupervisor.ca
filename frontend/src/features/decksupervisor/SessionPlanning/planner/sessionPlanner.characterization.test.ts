import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT planner dataset storage (sessionPlannerDataset). Parsing is not covered here.
import { loadPlannerDataset, savePlannerDataset } from "./index";
import { setStorageScope } from "../../../../lib/storage/storageScope";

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
const dataset = {
    sourceFileName: "fake-planner.csv",
    importedAt: "2026-09-01T12:00:00.000Z",
    sessions: [],
    classes: [],
    participants: [],
    callRecords: {},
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

describe("planner dataset storage", () => {
    it("writes the normalized dataset as JSON under cob:<scope>:sessionPlannerDataset in memory, with no event", () => {
        const seen: string[] = [];
        const listener = (e: Event) => seen.push(e.type);
        window.addEventListener("cob:user-1:students-updated", listener);
        savePlannerDataset(dataset as never);
        window.removeEventListener("cob:user-1:students-updated", listener);
        expect(session.writes()).toEqual([]);
        expect(local.calls).toEqual([]);
        expect(seen).toEqual([]);
        expect(loadPlannerDataset()).toEqual(dataset);
    });

    it("is null when nothing is stored, and is not hydrated from another scope or an unscoped key", () => {
        session.values.set("cob:guest:sessionPlannerDataset", JSON.stringify(dataset));
        session.values.set("sessionPlannerDataset", JSON.stringify(dataset));
        session.calls.length = 0;
        expect(loadPlannerDataset()).toBeNull();
        expect(session.calls).toEqual([]);
    });

    it("malformed browser JSON is ignored; the bad value is left in place", () => {
        session.values.set("cob:user-1:sessionPlannerDataset", "{bad");
        expect(loadPlannerDataset()).toBeNull();
        expect(console.error).not.toHaveBeenCalled();
        expect(session.values.get("cob:user-1:sessionPlannerDataset")).toBe("{bad");
    });

    it("works when web storage is blocked and clears on identity changes", () => {
        session.behaviour.get = securityError;
        session.behaviour.set = quotaError;
        savePlannerDataset(dataset as never);
        expect(loadPlannerDataset()).toEqual(dataset);
        session.behaviour.set = undefined;
        setStorageScope("user-2");
        setStorageScope("user-1");
        expect(loadPlannerDataset()).toBeNull();
    });
});
