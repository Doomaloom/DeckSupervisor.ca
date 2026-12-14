import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT full-time planning storage keys (team/term, no-term fallback).
import { setStorageScope } from "../../../lib/storage/storageScope";
import {
    getFullTimeInstructorAssignmentsStorageKey,
    getFullTimeRequestListStorageKey,
    loadFullTimeInstructorAssignments,
    loadFullTimeRequestEntries,
    saveFullTimeInstructorAssignments,
    saveFullTimeRequestEntries,
} from "./fullTimeStorage";
import { getFullTimeRostersStorageKey, saveStoredFullTimeRosters } from "./fullTimeStorage";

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
    setStorageScope("user-1");
    session.calls.length = 0;
});
afterEach(() => {
    session.restore();
    local.restore();
    vi.restoreAllMocks();
});

const assignments = { Tu: { allDay: ["Fake One"], am: [""], pm: [""] } };

describe("full-time storage keys", () => {
    it("builds exact keys, falling back to no-term for an empty term", () => {
        expect(getFullTimeInstructorAssignmentsStorageKey("team-1", "fall-2026")).toBe(
            "cob:full-time-instructor-assignments:team-1:fall-2026",
        );
        expect(getFullTimeInstructorAssignmentsStorageKey("team-1", "")).toBe(
            "cob:full-time-instructor-assignments:team-1:no-term",
        );
        expect(getFullTimeRequestListStorageKey("team-1", "fall-2026")).toBe("cob:full-time-request-list:team-1:fall-2026");
        expect(getFullTimeRequestListStorageKey("team-1", "")).toBe("cob:full-time-request-list:team-1:no-term");
        expect(getFullTimeRostersStorageKey("team-1")).toBe("cob:full-time-rosters:team-1");
    });

    // characterization: current behaviour, see report
    it("these keys carry no account scope: a scope switch reads the same value", () => {
        saveFullTimeInstructorAssignments("team-1", "", assignments);
        setStorageScope("user-2");
        expect(loadFullTimeInstructorAssignments("team-1", "")).toEqual(assignments);
        expect(session.values.has("cob:full-time-instructor-assignments:team-1:no-term")).toBe(true);
    });
});

describe("full-time values", () => {
    it("writes instructor assignments as JSON to session storage, one write, no event", () => {
        const seen: unknown[] = [];
        const listener = (e: Event) => seen.push(e.type);
        window.addEventListener("cob:user-1:students-updated", listener);
        saveFullTimeInstructorAssignments("team-1", "fall-2026", assignments);
        window.removeEventListener("cob:user-1:students-updated", listener);
        expect(session.writes()).toEqual([
            { op: "set", key: "cob:full-time-instructor-assignments:team-1:fall-2026", value: JSON.stringify(assignments) },
        ]);
        expect(local.calls).toEqual([]);
        expect(seen).toEqual([]);
        expect(loadFullTimeInstructorAssignments("team-1", "fall-2026")).toEqual(assignments);
    });

    it("normalizes instructor assignments on read (blank lists become [\"\"], missing days dropped as stored)", () => {
        session.values.set(
            "cob:full-time-instructor-assignments:t:no-term",
            JSON.stringify({ We: { allDay: [" Fake Two "], am: [] } }),
        );
        expect(loadFullTimeInstructorAssignments("t", "")).toEqual({
            We: { allDay: ["Fake Two"], am: [""], pm: [""] },
        });
    });

    it("writes the request list as JSON and normalizes entries on read", () => {
        const entries = [{ id: "r1", firstName: "Testy", lastName: "McFake", phone: "", instructor: "", accommodated: false, reason: "", reasonNote: "" }] as never;
        saveFullTimeRequestEntries("team-1", "", entries);
        expect(session.writes()).toEqual([
            { op: "set", key: "cob:full-time-request-list:team-1:no-term", value: JSON.stringify(entries) },
        ]);
        const loaded = loadFullTimeRequestEntries("team-1", "");
        expect(loaded).toHaveLength(1);
        expect(loaded[0]).toMatchObject({ id: "r1", firstName: "Testy", lastName: "McFake" });
        session.values.set("cob:full-time-request-list:team-1:no-term", JSON.stringify([{}]));
        expect(loadFullTimeRequestEntries("team-1", "")[0].id).toBe("request-0");
    });

    it("saveStoredFullTimeRosters writes {fileName, importedAt, classes} under cob:full-time-rosters:<team>", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-09-01T12:00:00.000Z"));
        saveStoredFullTimeRosters("team-1", "fake.csv", []);
        vi.useRealTimers();
        expect(session.writes()).toEqual([
            {
                op: "set",
                key: "cob:full-time-rosters:team-1",
                value: '{"fileName":"fake.csv","importedAt":"2026-09-01T12:00:00.000Z","classes":[]}',
            },
        ]);
        expect(local.calls).toEqual([]);
    });
});

describe("failure modes", () => {
    it("malformed JSON and blocked reads fall back to empty and log", () => {
        session.values.set("cob:full-time-instructor-assignments:t:x", "{bad");
        session.values.set("cob:full-time-request-list:t:x", "{bad");
        expect(loadFullTimeInstructorAssignments("t", "x")).toEqual({});
        expect(loadFullTimeRequestEntries("t", "x")).toEqual([]);
        expect(console.error).toHaveBeenCalledWith("Failed to load full-time instructor assignments", expect.any(SyntaxError));
        expect(console.error).toHaveBeenCalledWith("Failed to load full-time request list", expect.any(SyntaxError));
        session.behaviour.get = securityError;
        expect(loadFullTimeInstructorAssignments("t", "x")).toEqual({});
        expect(loadFullTimeRequestEntries("t", "x")).toEqual([]);
    });

    it("blocked or full writes throw", () => {
        session.behaviour.set = quotaError;
        expect(() => saveFullTimeInstructorAssignments("t", "x", assignments)).toThrowError(expect.objectContaining({ name: "QuotaExceededError" }));
        session.behaviour.set = securityError;
        expect(() => saveFullTimeRequestEntries("t", "x", [])).toThrowError(expect.objectContaining({ name: "SecurityError" }));
        expect(() => saveStoredFullTimeRosters("t", "f", [])).toThrowError(expect.objectContaining({ name: "SecurityError" }));
    });
});
