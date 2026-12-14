import type { Course } from "../types";
import { canPlaceCourses } from "./drag";

export function sortCoursesByStart(courses: Course[]) {
    return [...courses].sort((left, right) =>
        left.startTime.localeCompare(right.startTime)
    );
}

export function clearSelectionAndDrag(course: Course, columnIndex: number) {
    return {
        codes: [course.code],
        columnIndex,
    };
}

export function findSwapCandidatesForBlock(
    sourceColumn: Course[],
    targetColumn: Course[],
    movingCourses: Course[],
) {
    if (movingCourses.length === 0) {
        return [];
    }

    const overlapping = sortCoursesByStart(
        targetColumn.filter((entry) =>
            movingCourses.some((course) =>
                course.startMinutes < entry.endMinutes &&
                entry.startMinutes < course.endMinutes
            )
        ),
    );
    if (overlapping.length === 0) {
        return [];
    }

    if (overlapping.some((course) => course.isLockedToInstructor)) {
        return [];
    }

    const remainingTargetCourses = targetColumn.filter(
        (course) => !overlapping.some((entry) => entry.code === course.code),
    );
    if (!canPlaceCourses(remainingTargetCourses, movingCourses)) {
        return [];
    }

    if (!canPlaceCourses(sourceColumn, overlapping)) {
        return [];
    }

    return overlapping;
}
