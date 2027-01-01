import { buildTimeLabels, timeToMinutes } from "../../../../shared/schedule/time";
import { SLOT_MINUTES } from "../../../../shared/schedule/constants";
import type { Course } from "../../Schematic/types";
import { buildColumns } from "../../Schematic/utils/courses";
import { findInstructorOverlaps } from "../../Schematic/utils/sessionLayout";
import { instructorLabel, type ReviewClass, type ReviewSession } from "../reviews";

function boardCourse(course: ReviewClass): Course {
    const startTime = course.start_time.slice(0, 5);
    const endTime = course.end_time.slice(0, 5);
    const startMinutes = timeToMinutes(startTime);
    const endMinutes = timeToMinutes(endTime);
    return {
        classId: course.id, code: course.code, level: course.level || course.code,
        startTime, endTime, startMinutes, endMinutes, runningTime: endMinutes - startMinutes,
        studentCount: course.count ?? 0, rosterUnavailable: course.count === null,
    };
}

export function reviewBoard(row: ReviewSession) {
    const columns: Course[][] = [];
    const instructorIds: (string | null)[] = [];
    const staff = new Map(row.instructors.map(i => [i.id, instructorLabel(i)]));
    const remaining = new Map(row.classes.map(c => [c.id, c]));
    const times = [row.start_time.slice(0, 5), row.end_time.slice(0, 5)];

    function append(id: string | null, courses: ReviewClass[]) {
        const cards = courses.map(boardCourse).sort((a, b) => a.startMinutes - b.startMinutes);
        for (const card of cards) times.push(card.startTime, card.endTime);
        // Parallel classes need separate columns so neither card obscures the other.
        for (const column of cards.length ? buildColumns(cards) : [[]]) {
            columns.push(column);
            instructorIds.push(id);
        }
    }

    if (row.assignments) {
        const ordered = [...row.assignments].sort((a, b) => a.order - b.order || a.lane - b.lane);
        for (const assignment of ordered) {
            const id = assignment.instructorId && staff.has(assignment.instructorId) ? assignment.instructorId : null;
            const courses: ReviewClass[] = [];
            for (const key of assignment.classIds) {
                const course = remaining.get(key);
                if (!course || course.instructorId !== id) continue;
                courses.push(course);
                remaining.delete(key);
            }
            append(id, courses);
        }
    }
    // Missing layouts use roster assignments. Omitted or ambiguous saved placements stay unassigned.
    const groups = new Map<string | null, ReviewClass[]>();
    for (const course of remaining.values()) {
        const group = groups.get(course.instructorId) ?? [];
        group.push(course);
        groups.set(course.instructorId, group);
    }
    for (const [id, courses] of groups) if (id) append(id, courses);
    if (groups.has(null)) append(null, groups.get(null)!);

    times.sort();
    const start = timeToMinutes(times[0]);
    return {
        columns, instructorIds, instructors: instructorIds.map(id => (id && staff.get(id)) || "Unassigned"),
        overlaps: findInstructorOverlaps(columns, instructorIds),
        timeLabels: buildTimeLabels(times[0], times[times.length - 1]),
        scheduleStartMinutes: start - start % SLOT_MINUTES,
    };
}
