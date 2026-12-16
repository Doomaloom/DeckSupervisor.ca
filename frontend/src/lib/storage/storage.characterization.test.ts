import { getStoredItem } from "./browserStorage";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT roster/option storage behaviour with literal keys and values.
import type { Student } from "../../types/app";
import { setStorageScope } from "./storageScope";
import {
    clearDayData,
    getCustomRosterDayKey,
    getCustomRostersForDay,
    getFormatOptions,
    getInstructorCoursesForDay,
    getInstructorsForDay,
    getMasterlistDraftOptions,
    getScheduleForDay,
    getSelectedDay,
    getStudentsByDay,
    getStudentsForDay,
    onStudentsUpdated,
    setCustomRostersForDay,
    setFormatOptions,
    setInstructorCoursesForDay,
    setInstructorsForDay,
    setMasterlistDraftOptions,
    setScheduleForDay,
    setSelectedDay,
    setStudentsForDay,
    updateStudentForDay,
} from "./storage";
import { setCurrentSessionId } from "./sessionStorage";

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

function swimmer(name: string, code: string): Student {
    return {
        id: `${code}-${name}`,
        service_name: "Splash 1",
        code,
        day: "Tu",
        time: "09:00-09:30",
        location: "Pool",
        schedule: "Tu",
        name,
        phone: "",
        instructor: "",
        level: "Splash 1",
        waitlist: false,
    };
}
const A = swimmer("Testy McFake", "111");
const B = swimmer("Sample Person", "222");

let session: ReturnType<typeof instrument>;
let local: ReturnType<typeof instrument>;
let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
    session = instrument("sessionStorage");
    local = instrument("localStorage");
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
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

describe("roster cache keys, values, backend and events", () => {
    it("writes studentsBySession[sessionId][day] to scoped memory and emits {day, sessionId}", () => {
        const ev = events("cob:user-1:students-updated");
        setStudentsForDay("Tu", [A], "sess-a");
        ev.stop();

        expect(session.writes()).toEqual([]);
        expect(getStudentsForDay("Tu", "sess-a")).toEqual([A]);
        expect(local.calls).toEqual([]);
        expect(ev.seen).toEqual([{ day: "Tu", sessionId: "sess-a" }]);
    });

    it("keeps two same-day sessions in one value under separate session ids", () => {
        setStudentsForDay("Tu", [A], "sess-a");
        setStudentsForDay("Tu", [B], "sess-b");
        expect(getStoredItem("cob:user-1:studentsBySession")).toBe(
            JSON.stringify({ "sess-a": { Tu: [A] }, "sess-b": { Tu: [B] } }),
        );
        expect(getStudentsForDay("Tu", "sess-a")).toEqual([A]);
        expect(getStudentsForDay("Tu", "sess-b")).toEqual([B]);
    });

    it("silent writes store the value but emit no event", () => {
        const ev = events("cob:user-1:students-updated");
        setStudentsForDay("Tu", [A], "sess-a", { silent: true });
        ev.stop();
        expect(session.writes()).toHaveLength(0);
        expect(ev.seen).toEqual([]);
    });

    it("an empty day writes nothing and emits nothing", () => {
        const ev = events("cob:user-1:students-updated");
        setStudentsForDay("", [A], "sess-a");
        ev.stop();
        expect(session.calls).toEqual([]);
        expect(ev.seen).toEqual([]);
    });

    it("omitted session id means the current session, and none means the empty-string cache", () => {
        const ev = events("cob:user-1:students-updated");
        setStudentsForDay("Tu", [A]);
        setCurrentSessionId("  cur  ");
        setStudentsForDay("We", [B]);
        ev.stop();
        expect(session.values.get("cob:user-1:currentSessionId")).toBe("  cur  ");
        expect(getStoredItem("cob:user-1:studentsBySession")).toBe(
            JSON.stringify({ "": { Tu: [A] }, cur: { We: [B] } }),
        );
        // characterization: current behaviour, see report (resolved id is trimmed in key and detail)
        expect(ev.seen).toEqual([
            { day: "Tu", sessionId: "" },
            { day: "We", sessionId: "cur" },
        ]);
    });

    it("updateStudentForDay rewrites the day once and emits once", () => {
        setStudentsForDay("Tu", [A, B], "sess-a");
        session.calls.length = 0;
        const ev = events("cob:user-1:students-updated");
        updateStudentForDay("Tu", A.id, { phone: "555-0100" }, "sess-a");
        ev.stop();
        expect(session.writes()).toHaveLength(0);
        expect(getStudentsForDay("Tu", "sess-a")[0].phone).toBe("555-0100");
        expect(ev.seen).toEqual([{ day: "Tu", sessionId: "sess-a" }]);
    });

    it("onStudentsUpdated reports empty strings for a detail-less event and stops after unsubscribe", () => {
        const handler = vi.fn();
        const stop = onStudentsUpdated(handler);
        window.dispatchEvent(new CustomEvent("cob:user-1:students-updated"));
        setStudentsForDay("Tu", [A], "s");
        stop();
        setStudentsForDay("Tu", [A], "s");
        expect(handler.mock.calls).toEqual([["", ""], ["Tu", "s"]]);
    });

    it("the event name is scoped: a listener from the old scope hears nothing after a switch, a new one hears only the new scope", () => {
        const oldHandler = vi.fn();
        const stopOld = onStudentsUpdated(oldHandler);
        setStorageScope("user-2");
        const newHandler = vi.fn();
        const stopNew = onStudentsUpdated(newHandler);
        setStudentsForDay("Tu", [A], "s");
        stopOld();
        stopNew();
        expect(oldHandler).not.toHaveBeenCalled();
        expect(newHandler.mock.calls).toEqual([["Tu", "s"]]);
        expect(getStudentsForDay("Tu", "s")).toEqual([A]);
        expect(session.values.has("cob:user-2:studentsBySession")).toBe(false);
        expect(session.values.has("cob:user-1:studentsBySession")).toBe(false);
    });
});

describe("accounts and unscoped keys", () => {
    it("does not hydrate guest, other-account or unscoped data into a new account's scope", () => {
        const guestValue = JSON.stringify({ s: { Tu: [A] } });
        session.values.set("cob:guest:studentsBySession", guestValue);
        session.values.set("cob:user-1:studentsBySession", guestValue);
        session.values.set("studentsBySession", guestValue);
        session.values.set("selectedDay", "Tu");
        session.values.set("cob:user-1:selectedDay", "Tu");

        setStorageScope("user-2");
        session.calls.length = 0;

        expect(getStudentsByDay("s")).toEqual({});
        expect(getStudentsForDay("Tu", "s")).toEqual([]);
        expect(getSelectedDay()).toBe("");
        expect(session.writes()).toEqual([]);
        expect(session.calls.every((c) => c.op === "get")).toBe(true);
        expect(session.calls.every((c) => c.key.startsWith("cob:user-2:"))).toBe(true);
        // the other keys are left exactly as they were
        expect(session.values.get("cob:guest:studentsBySession")).toBe(guestValue);
        expect(session.values.get("studentsBySession")).toBe(guestValue);
    });
});

describe("other day-keyed and option values", () => {
    it("selectedDay is stored as a raw string, not JSON, and has no event", () => {
        const ev = events("cob:user-1:selectedDay");
        setSelectedDay("Tu");
        ev.stop();
        expect(session.writes()).toEqual([{ op: "set", key: "cob:user-1:selectedDay", value: "Tu" }]);
        expect(getSelectedDay()).toBe("Tu");
        expect(ev.seen).toEqual([]);
    });

    it("instructors, schedules, instructor courses and custom rosters use their own keys, only non-roster settings persist, no events", () => {
        const ev = events("cob:user-1:students-updated");
        const instructors = { a: "Fake One" } as never;
        const schedule = { s: 1 } as never;
        const courses = { c: 1 } as never;
        const rosters = [{ id: "r" }] as never;
        setInstructorsForDay("Tu", instructors);
        setScheduleForDay("Tu", schedule);
        setInstructorCoursesForDay("Tu", courses);
        setCustomRostersForDay("Tu", rosters);
        ev.stop();
        expect(session.writes().map((c) => [c.key, c.value])).toEqual([
            ["cob:user-1:instructorsByDay", '{"Tu":{"a":"Fake One"}}'],
            ["cob:user-1:schedulesByDay", '{"Tu":{"s":1}}'],
            ["cob:user-1:instructorCoursesByDay", '{"Tu":{"c":1}}'],
        ]);
        expect(ev.seen).toEqual([]);
        expect(getInstructorsForDay("Tu")).toEqual(instructors);
        expect(getScheduleForDay("Tu")).toEqual(schedule);
        expect(getInstructorCoursesForDay("Tu")).toEqual(courses);
        expect(getCustomRostersForDay("Tu")).toEqual(rosters);
        expect(getInstructorsForDay("")).toBeNull();
        expect(getCustomRostersForDay("")).toEqual([]);
    });

    it("custom roster inner day key is `<day>` for guests or no session, else `<day>::<sessionId>`", () => {
        expect(getCustomRosterDayKey("Tu", "s1")).toBe("Tu::s1");
        expect(getCustomRosterDayKey("Tu", "s1", true)).toBe("Tu");
        expect(getCustomRosterDayKey("Tu", "")).toBe("Tu");
        expect(getCustomRosterDayKey("Tu")).toBe("Tu");
        expect(getCustomRosterDayKey("", "s1")).toBe("");
    });

    it("format options default, clamp, and persist under formatOptions / masterlistDraftOptions", () => {
        expect(getFormatOptions()).toEqual({
            layout: "class-time",
            alphabetical_name_basis: "last-name",
            time_headers: false,
            instructor_headers: false,
            course_headers: false,
            borders: false,
            center_time: false,
            bold_time: false,
            center_course: false,
            bold_course: false,
            font_size: 11,
        });
        setFormatOptions({ ...getFormatOptions(), font_size: 40 });
        expect(JSON.parse(session.values.get("cob:user-1:formatOptions")!).font_size).toBe(40);
        expect(getFormatOptions().font_size).toBe(18);
        session.values.set("cob:user-1:formatOptions", JSON.stringify({ font_size: 1 }));
        expect(getFormatOptions().font_size).toBe(8);
        session.values.set("cob:user-1:formatOptions", JSON.stringify({ font_size: "x" }));
        expect(getFormatOptions().font_size).toBe(11);
        setMasterlistDraftOptions({ ...getFormatOptions(), borders: true });
        expect(session.values.has("cob:user-1:masterlistDraftOptions")).toBe(true);
    });

    it("the masterlist draft falls back to the saved format options when it has no value of its own", () => {
        session.values.set("cob:user-1:formatOptions", JSON.stringify({ borders: true }));
        expect(getMasterlistDraftOptions().borders).toBe(true);
    });

    it("clearDayData persists only non-roster settings and emits no event", () => {
        const ev = events("cob:user-1:students-updated");
        clearDayData("Tu");
        ev.stop();
        expect(session.writes().map((c) => [c.key, c.value])).toEqual([
            ["cob:user-1:instructorsByDay", "{}"],
            ["cob:user-1:schedulesByDay", "{}"],
            ["cob:user-1:instructorCoursesByDay", "{}"],
        ]);
        expect(ev.seen).toEqual([]);
    });

    it("clearDayData removes the day from the current session only, keeping other days and sessions", () => {
        setStudentsForDay("Tu", [A], "cur");
        setStudentsForDay("We", [B], "cur");
        setStudentsForDay("Tu", [B], "other");
        setCurrentSessionId("cur");
        clearDayData("Tu");
        expect(getStoredItem("cob:user-1:studentsBySession")).toBe(
            JSON.stringify({ cur: { We: [B] }, other: { Tu: [B] } }),
        );
    });
});

describe("browser storage isolation", () => {
    it.each(["null", "{not json", JSON.stringify({ s: { Tu: [B] } })])("ignores old data without replacing it", (old) => {
        const key = "cob:user-1:studentsBySession";
        session.values.set(key, old);
        expect(getStudentsByDay("s")).toEqual({});
        setStudentsForDay("Tu", [A], "s");
        expect(getStudentsForDay("Tu", "s")).toEqual([A]);
        expect(session.values.get(key)).toBe(old);
        expect(errorSpy).not.toHaveBeenCalled();
    });

    it.each([securityError, quotaError])("keeps working if browser storage is blocked or full", (fail) => {
        session.behaviour.get = securityError;
        session.behaviour.set = fail;
        expect(getInstructorsForDay("Tu")).toBeNull();
        expect(errorSpy).toHaveBeenCalled();
        expect(() => getSelectedDay()).toThrowError(expect.objectContaining({ name: "SecurityError" }));
        const ev = events("cob:user-1:students-updated");
        setStudentsForDay("Tu", [A], "s");
        ev.stop();
        expect(ev.seen).toEqual([{ day: "Tu", sessionId: "s" }]);
        expect(getStudentsForDay("Tu", "s")).toEqual([A]);
    });
});
