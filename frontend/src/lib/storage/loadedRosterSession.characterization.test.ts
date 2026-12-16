import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT roster-provenance storage (loadedRosterSession:<day>) and the
// print-update roster snapshot key (print-update-rosters:<sessionId>): key shape and backend only.
import { getLoadedRosterSession, setLoadedRosterSession } from "./loadedRosterSession";
import { loadUploadedPrintRosters, trackUploadedRosters } from "../api/rosters/rosterPrintUpdates";
import { setStorageScope } from "./storageScope";

const sync = vi.hoisted(() => vi.fn());
vi.mock("../serverApi", () => ({ syncRosterClassHashes: sync }));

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
    sync.mockReset();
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

describe("print-update-rosters:<sessionId>", () => {
    const roster = {
        code: "111", day: "Tu", serviceName: "Splash 1", time: "09:00", location: "Pool",
        schedule: "Fall", instructor: "Fake Instructor",
        students: [{ name: "Testy McFake", phone: "", level: "Splash 1", instructor: "Fake Instructor" }],
    };

    it("stores one JSON snapshot map per session, in memory, under the scoped key", async () => {
        sync.mockResolvedValue({
            classes: [{ code: "111", roster_hash: "h1", class_details: { ...roster, students: undefined } }],
        });
        await trackUploadedRosters("sess-1", [roster]);
        expect(sync).toHaveBeenCalledWith("sess-1", [roster]);
        expect(session.writes()).toEqual([]);
        expect(loadUploadedPrintRosters("sess-1")).toEqual({
            "111": { hash: "h1", roster: { ...roster } },
        });
        expect(local.calls).toEqual([]);
        expect(loadUploadedPrintRosters("sess-1")["111"].hash).toBe("h1");
        expect(loadUploadedPrintRosters("sess-2")).toEqual({});
        expect(loadUploadedPrintRosters("sess-1")).not.toHaveProperty("222");
    });

    it("a failed sync writes nothing and keeps the previous snapshot", async () => {
        session.values.set("cob:user-1:print-update-rosters:s", '{"a":1}');
        sync.mockRejectedValue(new Error("boom"));
        await expect(trackUploadedRosters("s", [roster])).rejects.toThrow("boom");
        expect(session.writes()).toEqual([]);
        expect(session.values.get("cob:user-1:print-update-rosters:s")).toBe('{"a":1}');
    });

    it("malformed JSON reads as an empty map without logging; blocked reads read as empty too", () => {
        const spy = vi.spyOn(console, "error").mockImplementation(() => {});
        session.values.set("cob:user-1:print-update-rosters:s", "{bad");
        expect(loadUploadedPrintRosters("s")).toEqual({});
        session.behaviour.get = securityError;
        expect(loadUploadedPrintRosters("s")).toEqual({});
        expect(spy).not.toHaveBeenCalled();
    });

    it("does not hydrate another scope's snapshots", () => {
        session.values.set("cob:guest:print-update-rosters:s", '{"x":{}}');
        expect(loadUploadedPrintRosters("s")).toEqual({});
    });

    it("browser quota does not affect in-memory snapshots", async () => {
        sync.mockResolvedValue({ classes: [] });
        session.behaviour.set = quotaError;
        await expect(trackUploadedRosters("s", [])).resolves.toBeUndefined();
    });

    it("discards a pending upload even after switching back to the same account", async () => {
        sync.mockResolvedValue({ classes: [{ code: "111", roster_hash: "h1", class_details: roster }] });
        const upload = trackUploadedRosters("s", [roster]);
        setStorageScope("guest");
        setStorageScope("user-1");
        await expect(upload).rejects.toThrow("workspace changed");
        expect(loadUploadedPrintRosters("s")).toEqual({});
    });
});
