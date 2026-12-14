import { sortSessionDays } from "../../../../shared/session/sessionDays";
import type { ClassRoster, Student } from "../../../../types/app";
import { buildCourses } from "../../Schematic/utils/courses";
import { createRequestAwareLayout } from "../../Schematic/utils/layout";
import type { FullTimeInstructorPeriod } from "../types";

export function sortDayKeys(days: string[]) {
    return sortSessionDays(days);
}

function buildStudentsForDay(
    rosters: ClassRoster[],
    day: string,
): Student[] {
    return rosters
        .filter((roster) => roster.day === day)
        .flatMap((roster) =>
            roster.students.map((student, index) => ({
                id: `${roster.code}-${roster.day}-${index}-${student.name}`
                    .replace(
                        /\s+/g,
                        "-",
                    ),
                service_name: roster.serviceName,
                code: roster.code,
                day: roster.day,
                time: roster.time,
                location: roster.location,
                schedule: roster.schedule,
                name: student.name,
                phone: student.phone,
                instructor: student.instructor || roster.instructor,
                level: student.level || roster.serviceName,
                waitlist: Boolean(student.waitlist),
            }))
        );
}

function buildInstructorMapForDay(rosters: ClassRoster[], day: string) {
    const instructorByCode = new Map<string, string>();
    rosters
        .filter((roster) => roster.day === day)
        .forEach((roster) => {
            const instructor = roster.instructor.trim();
            if (instructor) {
                instructorByCode.set(roster.code, instructor);
            }
        });
    return instructorByCode;
}

export function buildColumnsForDay(rosters: ClassRoster[], day: string) {
    const students = buildStudentsForDay(rosters, day);
    const courses = buildCourses(
        students,
        buildInstructorMapForDay(rosters, day),
    );
    return createRequestAwareLayout(courses).columns;
}

type GapWindow = {
    start: number;
    end: number;
};

function intersectGapWindows(left: GapWindow[], right: GapWindow[]) {
    const intersections: GapWindow[] = [];
    left.forEach((leftWindow) => {
        right.forEach((rightWindow) => {
            const start = Math.max(leftWindow.start, rightWindow.start);
            const end = Math.min(leftWindow.end, rightWindow.end);
            if (end - start > 30) {
                intersections.push({ start, end });
            }
        });
    });
    return intersections;
}

function findCommonBreakMinute(
    columns: Array<Array<{ startMinutes: number; endMinutes: number }>>,
) {
    const nonEmptyColumns = columns.filter((column) => column.length > 0);
    if (nonEmptyColumns.length === 0) {
        return null;
    }

    let commonWindows: GapWindow[] | null = null;

    for (const column of nonEmptyColumns) {
        const sorted = [...column].sort((left, right) =>
            left.startMinutes - right.startMinutes
        );
        const gaps: GapWindow[] = [];

        for (let index = 1; index < sorted.length; index += 1) {
            const previous = sorted[index - 1];
            const current = sorted[index];
            if (current.startMinutes - previous.endMinutes > 30) {
                gaps.push({
                    start: previous.endMinutes,
                    end: current.startMinutes,
                });
            }
        }

        if (gaps.length === 0) {
            return null;
        }

        commonWindows = commonWindows
            ? intersectGapWindows(commonWindows, gaps)
            : gaps;
        if (!commonWindows.length) {
            return null;
        }
    }

    const widestWindow =
        commonWindows!.sort((left, right) =>
            (right.end - right.start) - (left.end - left.start)
        )[0];
    if (!widestWindow) {
        return null;
    }

    return Math.floor((widestWindow.start + widestWindow.end) / 2);
}

function formatMinutesAsClock(minutes: number) {
    const normalized = ((minutes % (24 * 60)) + 24 * 60) % (24 * 60);
    const hours24 = Math.floor(normalized / 60);
    const mins = normalized % 60;
    const suffix = hours24 >= 12 ? "PM" : "AM";
    const hours12 = hours24 % 12 || 12;
    return `${hours12}:${String(mins).padStart(2, "0")} ${suffix}`;
}

export function getInstructorPeriodsForDay(
    columns: Array<Array<{ startMinutes: number; endMinutes: number }>>,
): Array<{
    key: FullTimeInstructorPeriod;
    label: string;
    splitMinute: number | null;
}> {
    const splitMinute = findCommonBreakMinute(columns);
    if (splitMinute === null) {
        return [{
            key: "allDay",
            label: "All Day Instructors",
            splitMinute: null,
        }];
    }
    return [
        {
            key: "am",
            label: `AM Instructors (before ${formatMinutesAsClock(splitMinute)
                })`,
            splitMinute,
        },
        {
            key: "pm",
            label: `PM Instructors (after ${formatMinutesAsClock(splitMinute)
                })`,
            splitMinute,
        },
    ];
}
