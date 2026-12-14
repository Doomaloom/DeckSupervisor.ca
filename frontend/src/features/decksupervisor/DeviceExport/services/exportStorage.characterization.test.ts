import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT export-ID registry storage (rec-tablet-export:<sessionId>, local storage).
import { setStorageScope } from "../../../../lib/storage/storageScope";
import { loadRegistry, restoreRegistry, saveRegistry } from "./exportStorage";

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
const fp1 = "a".repeat(64);
const fp2 = "b".repeat(64);
const registry = (extra: Record<string, unknown> = {}) => ({
    schemaVersion: 1 as const,
    kind: "rec-tablet-export-ids" as const,
    sessionId: "sess-1",
    datasetId: "dataset-1",
    people: { [fp1]: { sourceId: "p1", courseId: "c1", name: "Testy McFake" } },
    ...extra,
});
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

describe("export registry storage", () => {
    it("persists JSON under cob:<scope>:rec-tablet-export:<sessionId> in LOCAL storage", () => {
        saveRegistry(registry());
        expect(local.writes()).toEqual([
            { op: "set", key: "cob:user-1:rec-tablet-export:sess-1", value: JSON.stringify(registry()) },
        ]);
        expect(session.calls).toEqual([]);
        expect(loadRegistry("sess-1")).toEqual(registry());
    });

    it("reads nothing for another session or another account", () => {
        saveRegistry(registry());
        expect(loadRegistry("sess-2")).toBeNull();
        setStorageScope("user-2");
        expect(loadRegistry("sess-1")).toBeNull();
        expect(local.values.has("cob:user-1:rec-tablet-export:sess-1")).toBe(true);
    });

    it("re-saving an unchanged registry rewrites it; extra people are added; one write each", () => {
        saveRegistry(registry());
        saveRegistry(registry());
        const more = registry({ people: { ...registry().people, [fp2]: { sourceId: "p2", courseId: "c1", name: "Sample Person" } } });
        saveRegistry(more);
        expect(local.writes()).toHaveLength(3);
        expect(local.values.get("cob:user-1:rec-tablet-export:sess-1")).toBe(JSON.stringify(more));
    });

    it("refuses a different dataset id, or changed/removed people, without writing", () => {
        saveRegistry(registry());
        local.calls.length = 0;
        expect(() => saveRegistry(registry({ datasetId: "dataset-2" }))).toThrow(
            "This browser already has different export IDs for the session. Use its existing ID backup.",
        );
        expect(() => saveRegistry(registry({ people: {} }))).toThrow(
            "Export IDs changed in another tab. Reload the page before exporting.",
        );
        expect(() => saveRegistry(registry({ people: { [fp1]: { sourceId: "p1", courseId: "c1", name: "Renamed Fake" } } }))).toThrow(
            "Export IDs changed in another tab. Reload the page before exporting.",
        );
        expect(local.writes()).toEqual([]);
    });

    it("restoreRegistry merges backup people with existing ones and writes once", () => {
        saveRegistry(registry());
        local.calls.length = 0;
        const backup = registry({ people: { [fp2]: { sourceId: "p2", courseId: "c1", name: "Sample Person" } } });
        restoreRegistry(JSON.stringify(backup), "sess-1");
        expect(local.writes()).toHaveLength(1);
        expect(JSON.parse(local.writes()[0].value!).people).toEqual({
            [fp1]: { sourceId: "p1", courseId: "c1", name: "Testy McFake" },
            [fp2]: { sourceId: "p2", courseId: "c1", name: "Sample Person" },
        });
    });

    it("has no removal operation and emits no event", () => {
        const seen: string[] = [];
        const listener = (e: Event) => seen.push(e.type);
        window.addEventListener("cob:user-1:students-updated", listener);
        saveRegistry(registry());
        window.removeEventListener("cob:user-1:students-updated", listener);
        expect(local.calls.some((c) => c.op === "remove")).toBe(false);
        expect(seen).toEqual([]);
    });
});

describe("failure modes", () => {
    it("blocked reads and quota failures throw (nothing is swallowed) so an export can never run with unsaved IDs", () => {
        local.behaviour.get = securityError;
        expect(() => loadRegistry("sess-1")).toThrowError(expect.objectContaining({ name: "SecurityError" }));
        local.behaviour.get = undefined;
        local.behaviour.set = quotaError;
        expect(() => saveRegistry(registry())).toThrowError(expect.objectContaining({ name: "QuotaExceededError" }));
        expect(local.values.size).toBe(0);
    });

    it("a missing localStorage object throws the explanatory error", () => {
        Object.defineProperty(window, "localStorage", { configurable: true, value: undefined });
        expect(() => loadRegistry("sess-1")).toThrow(
            "This browser cannot save export IDs. Enable local storage before exporting.",
        );
    });

    it("malformed stored JSON throws a SyntaxError from the read; invalid shapes throw the backup error", () => {
        local.values.set("cob:user-1:rec-tablet-export:sess-1", "{bad");
        expect(() => loadRegistry("sess-1")).toThrow(SyntaxError);
        local.values.set("cob:user-1:rec-tablet-export:sess-1", JSON.stringify({ ...registry(), sessionId: "other" }));
        expect(() => loadRegistry("sess-1")).toThrow("Choose an export ID backup for this selected session.");
    });
});
