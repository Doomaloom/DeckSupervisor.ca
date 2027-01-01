export type Course = {
    classId?: string;
    code: string;
    level: string;
    runningTime: number;
    startTime: string;
    endTime: string;
    startMinutes: number;
    endMinutes: number;
    studentCount: number;
    rosterUnavailable?: boolean;
    studentName?: string;
    assignedInstructor?: string;
    // null preserves a confirmed lock whose roster identity is unresolved.
    confirmedInstructorId?: string | null;
    isRequested?: boolean;
    isLockedToInstructor?: boolean;
};

export type DragState = {
    codes: string[];
    columnIndex: number;
};

// Imported schedules only have a code. Swimming classes use their stable UUID.
export function courseKey(course: Course) {
    return course.classId ?? course.code;
}
