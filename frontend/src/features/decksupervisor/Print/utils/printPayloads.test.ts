import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setExtractedClassesForSession } from "../../../../lib/storage/extractedClassesStorage";
import { getCustomRosterDayKey, setCustomRostersForDay, setScheduleForDay, setStudentsForDay, } from "../../../../lib/storage/storage";
import { setCurrentSessionId } from "../../../../lib/storage/sessionStorage";
import { setStorageScope } from "../../../../lib/storage/storageScope";
import { buildMasterlistRows } from "../../../../shared/pdf/masterlist/masterlistModel";
import type { FormatOptions, Student } from "../../../../types/app";
import { buildBaseSchematicPayload, buildMasterlistProgressLabel, buildMasterlistRequestBody, buildSchematicPayload, buildSchematicPrefetchPayloads, buildSchematicPrintContext, buildSessionTitle, getMiniSessionLessonDay, } from "./printPayloads";

const defaultFormatOptions: FormatOptions = {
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
};

const session = {
    id: "session-1",
    team_id: null,
    created_by: "user-1",
    session_day: "Mo",
    session_season: "Spring",
    session_year: 2026,
    start_date: "2026-03-23",
    end_date: "2026-05-18",
    location: "Main Pool",
    session_start_time24: "09:00",
    session_end_time24: "11:00",
    instructors: [],
    source_locations: [],
};

function makeStudent(overrides: Partial<Student>): Student {
    return {
        id: overrides.id ?? "student-1",
        service_name: overrides.service_name ?? "Splash 1",
        code: overrides.code ?? "C1",
        day: overrides.day ?? "Mo",
        time: overrides.time ?? "9:00 AM - 9:30 AM",
        location: overrides.location ?? "Main Pool",
        schedule: overrides.schedule ?? "Weekly",
        name: overrides.name ?? "Alice",
        phone: overrides.phone ?? "555-1111",
        age: overrides.age ?? "6",
        instructor: overrides.instructor ?? "Coach A",
        level: overrides.level ?? "Splash 1",
        waitlist: overrides.waitlist ?? false,
    };
}

describe("printPayloads", () => {
    beforeEach(() => {
        window.sessionStorage.clear();
        setStorageScope("guest");
        // Roster rows are cached per session (triage W10).
        setCurrentSessionId("session-1");
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("uses private roster overrides instead of legacy storage", () => {
        setStudentsForDay("Mo", [makeStudent({ name: "Legacy" })]);
        const args = { day: "Mo", sessionId: "session-1", session, options: defaultFormatOptions, customRostersOverride: [] };
        expect(buildMasterlistRequestBody({ ...args, studentsOverride: [] })).toBeNull();
        const result = buildMasterlistRequestBody({ ...args, studentsOverride: [makeStudent({ name: "Private" })] });
        expect(result?.rosters[0].students.map((student) => student.name)).toEqual(["Private"]);
    });

    it("builds masterlist payloads for custom rosters using original class codes", () => {
        setStudentsForDay("Mo", [
            makeStudent({ id: "student-1", code: "C1", name: "Alice" }),
            makeStudent({ id: "waiting", code: "C1", waitlist: true }),
            makeStudent({
                id: "student-2",
                code: "C2",
                name: "Bob",
                instructor: "Coach B",
            }),
        ]);
        setCustomRostersForDay(getCustomRosterDayKey("Mo", "session-1", true), [
            {
                id: "custom-1",
                serviceName: "Merged Group",
                instructor: "Coach Z",
                sourceCodes: ["C1", "C2"],
                studentIds: ["student-1", "student-2", "waiting"],
                createdAt: "2026-03-28T09:00:00.000Z",
            },
        ]);

        const payload = buildMasterlistRequestBody({
            day: "Mo",
            sessionId: "session-1",
            session,
            options: defaultFormatOptions,
        });

        expect(payload?.sessionName).toBe("Spring 2026");
        expect(payload?.rosters).toEqual([
            {
                courseCode: "C1",
                serviceName: "Splash 1",
                day: "Mo",
                time: "9:00 AM - 9:30 AM",
                location: "Main Pool",
                schedule: "Weekly",
                instructor: "Coach A",
                students: [
                    {
                        name: "Alice",
                        phone: "555-1111",
                        age: "6",
                        instructor: "Coach A",
                        level: "Splash 1",
                    },
                ],
            },
            {
                courseCode: "C2",
                serviceName: "Splash 1",
                day: "Mo",
                time: "9:00 AM - 9:30 AM",
                location: "Main Pool",
                schedule: "Weekly",
                instructor: "Coach B",
                students: [
                    {
                        name: "Bob",
                        phone: "555-1111",
                        age: "6",
                        instructor: "Coach B",
                        level: "Splash 1",
                    },
                ],
            },
            {
                courseCode: "C1",
                serviceName: "Merged Group",
                day: "Mo",
                time: "9:00 AM - 9:30 AM",
                location: "Main Pool",
                schedule: "Weekly",
                instructor: "Coach Z",
                students: [
                    {
                        name: "Alice",
                        phone: "555-1111",
                        age: "6",
                        instructor: "Coach A",
                        level: "Splash 1",
                    },
                ],
            },
            {
                courseCode: "C2",
                serviceName: "Merged Group",
                day: "Mo",
                time: "9:00 AM - 9:30 AM",
                location: "Main Pool",
                schedule: "Weekly",
                instructor: "Coach Z",
                students: [
                    {
                        name: "Bob",
                        phone: "555-1111",
                        age: "6",
                        instructor: "Coach B",
                        level: "Splash 1",
                    },
                ],
            },
        ]);
    });

    it("builds student rows from the same canonical payload used by preview and print", () => {
        setStudentsForDay("Mo", [
            makeStudent({
                id: "student-1",
                code: "C100",
                name: "Alice Smith",
                age: "7",
            }),
        ]);

        const payload = buildMasterlistRequestBody({
            day: "Mo",
            sessionId: "session-1",
            session,
            options: defaultFormatOptions,
        });

        expect(payload).not.toBeNull();
        const rows = buildMasterlistRows(
            payload?.rosters ?? [],
            payload?.options ?? defaultFormatOptions,
        );
        expect(rows.filter((row) => row.kind === "data")).toEqual([
            {
                kind: "data",
                cells: [
                    "C100",
                    "9:00 AM - 9:30 AM",
                    "Coach A",
                    "Splash 1",
                    "Alice Smith",
                    "7",
                    "555-1111",
                ],
            },
        ]);
    });

    it("excludes waitlisted swimmers from the masterlist payload and rows", () => {
        setStudentsForDay("Mo", [
            makeStudent({ id: "student-1", code: "C100", name: "Alice Smith" }),
            makeStudent({
                id: "student-2",
                code: "C100",
                name: "Xen Joshi",
                phone: "555-9999",
                waitlist: true,
            }),
        ]);

        const payload = buildMasterlistRequestBody({
            day: "Mo",
            sessionId: "session-1",
            session,
            options: defaultFormatOptions,
        });

        const names = buildMasterlistRows(
            payload?.rosters ?? [],
            payload?.options ?? defaultFormatOptions,
        ).flatMap((row) => row.kind === "data" ? [row.cells[4]] : []);
        expect(names).toEqual(["Alice Smith"]);
        expect(payload?.rosters[0].students).toHaveLength(1);
        expect(JSON.stringify(payload)).not.toContain("555-9999");
    });

    it("returns no masterlist for a waitlist-only day", () => {
        expect(buildMasterlistRequestBody({
            day: "Mo",
            session,
            options: defaultFormatOptions,
            studentsOverride: [makeStudent({ waitlist: true })],
        })).toBeNull();
    });

    it("uses the selected term for masterlist titles when no current session record is available", () => {
        setStudentsForDay("Mo", [
            makeStudent({ id: "student-1", code: "C1", name: "Alice" }),
        ]);

        const payload = buildMasterlistRequestBody({
            day: "Mo",
            sessionId: "session-1",
            session: null,
            term: {
                key: "spring-2026",
                season: "spring",
                year: 2026,
                label: "Spring 2026",
            },
            options: defaultFormatOptions,
        });

        expect(payload?.sessionName).toBe("Spring 2026");
    });

    it("uses mini session year-based titles instead of season labels", () => {
        expect(
            buildSessionTitle(
                {
                    ...session,
                    session_day: "Mini Session 2",
                    session_season: "Summer",
                    session_year: 2026,
                    start_date: "2026-07-13",
                    end_date: "2026-07-24",
                },
                "Mini Session 2",
                null,
            ),
        ).toBe("Mini Session 2 2026");
    });

    it("counts mini session lesson days using weekdays minus holidays", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-08-05T12:00:00Z"));

        expect(getMiniSessionLessonDay("2026-07-27", new Date(), "2026-08-07"))
            .toBe(7);
        expect(
            buildMasterlistProgressLabel(
                {
                    ...session,
                    session_day: "Mini Session 3",
                    session_season: "Summer",
                    session_year: 2026,
                    start_date: "2026-07-27",
                    end_date: "2026-08-07",
                },
                "Mini Session 3",
                new Date(),
            ),
        ).toBe("Lesson Day 7");
    });

    it("includes the lesson day label in mini session masterlist payloads", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-07-02T12:00:00Z"));
        setStudentsForDay("Mini Session 1", [
            makeStudent({
                id: "student-1",
                code: "C1",
                name: "Alice",
                day: "Mini Session 1",
            }),
        ]);

        const payload = buildMasterlistRequestBody({
            day: "Mini Session 1",
            sessionId: "session-1",
            session: {
                ...session,
                session_day: "Mini Session 1",
                session_season: "Summer",
                session_year: 2026,
                start_date: "2026-06-29",
                end_date: "2026-07-10",
            },
            options: defaultFormatOptions,
        });

        expect(payload?.sessionName).toBe("Mini Session 1 2026");
        expect(payload?.sessionProgressLabel).toBe("Lesson Day 3");
    });

    it("builds the base schematic payload from the saved layout and extracted counts", () => {
        setStudentsForDay("Mo", [
            makeStudent({ id: "student-1", code: "C1", instructor: "Coach A" }),
            makeStudent({ id: "student-2", code: "C2", instructor: "Coach B" }),
        ]);
        setScheduleForDay("Mo", {
            codes: ["C2", "C1"],
            instructors: ["Coach B", "Coach A"],
        });
        setExtractedClassesForSession("session-1", [
            {
                sessionKey: "session-1",
                dayOfWeek: "Mo",
                sessionSeason: "Spring",
                sessionYear: 2026,
                courseCode: "C1",
                serviceName: "Splash 1",
                location: "Main Pool",
                startTime24: "09:00",
                endTime24: "09:30",
                durationMinutes: 30,
                studentCount: 8,
                waitlistCount: 0,
            },
            {
                sessionKey: "session-1",
                dayOfWeek: "Mo",
                sessionSeason: "Spring",
                sessionYear: 2026,
                courseCode: "C2",
                serviceName: "Splash 1",
                location: "Main Pool",
                startTime24: "09:00",
                endTime24: "09:30",
                durationMinutes: 30,
                studentCount: 5,
                waitlistCount: 0,
            },
        ]);

        const payload = buildBaseSchematicPayload({
            day: "Mo",
            sessionId: "session-1",
            session,
        });

        expect(payload).not.toBeNull();
        expect(payload?.orientation).toBe("portrait");
        expect(payload?.scalePercent).toBe(100);
        expect(payload?.instructors).toEqual(["Coach B", "Coach A"]);
        expect(
            payload?.columns.map((column) =>
                column.map((course) => course.code)
            ),
        ).toEqual([["C2"], ["C1"]]);
        expect(payload?.columns[1][0]?.studentCount).toBe(8);
    });

    it("includes scale percent in schematic payloads and separates cache keys by scale", () => {
        setStudentsForDay("Mo", [
            makeStudent({ id: "student-1", code: "C1", instructor: "Coach A" }),
        ]);

        const context = buildSchematicPrintContext({
            day: "Mo",
            sessionId: "session-1",
            session,
        });

        expect(context).not.toBeNull();
        const defaultPayload = buildSchematicPayload(context!, "portrait");
        const scaledPayload = buildSchematicPayload(
            context!,
            "portrait",
            { highlightInstructor: false, selectedInstructor: "none" },
            undefined,
            85,
        );

        expect(defaultPayload.scalePercent).toBe(100);
        expect(scaledPayload.scalePercent).toBe(85);
        expect(JSON.stringify(defaultPayload)).not.toBe(
            JSON.stringify(scaledPayload),
        );
    });

    it("builds portrait and landscape prefetch payloads for the base schematic and each printable instructor", () => {
        setStudentsForDay("Mo", [
            makeStudent({ id: "student-1", code: "C1", instructor: "Coach A" }),
            makeStudent({ id: "student-2", code: "C2", instructor: "Coach B" }),
        ]);
        setCustomRostersForDay(getCustomRosterDayKey("Mo", "session-1", true), [
            {
                id: "custom-2",
                serviceName: "Custom Group",
                instructor: "Coach C",
                sourceCodes: ["C1"],
                studentIds: ["student-1"],
                createdAt: "2026-03-28T09:00:00.000Z",
            },
        ]);

        const payloads = buildSchematicPrefetchPayloads({
            day: "Mo",
            sessionId: "session-1",
            session,
        });

        expect(payloads).toHaveLength(8);
        expect(payloads.filter((entry) => !entry.payload.highlightInstructor))
            .toHaveLength(2);
        expect(payloads.every((entry) => entry.payload.scalePercent === 100))
            .toBe(
                true,
            );
        expect(
            payloads.filter((entry) =>
                entry.payload.orientation === "portrait"
            ),
        )
            .toHaveLength(4);
        expect(
            payloads.filter((entry) =>
                entry.payload.orientation === "landscape"
            ),
        ).toHaveLength(4);
        expect(
            payloads
                .filter((entry) => entry.payload.highlightInstructor)
                .map((entry) =>
                    `${entry.payload.orientation}:${entry.payload.selectedInstructor}`
                ),
        ).toEqual([
            "portrait:Coach A",
            "portrait:Coach B",
            "portrait:Coach C",
            "landscape:Coach A",
            "landscape:Coach B",
            "landscape:Coach C",
        ]);
    });
});
