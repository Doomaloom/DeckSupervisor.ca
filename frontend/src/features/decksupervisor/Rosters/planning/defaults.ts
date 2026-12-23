import type { FullTimeInstructorDayAssignments, FullTimeRequestReason } from "../types";

export const fullTimeRequestReasonOptions: Array<{
    value: Exclude<FullTimeRequestReason, "">;
    label: string;
}> = [
    { value: "conflicting_request", label: "Conflicting request" },
    { value: "other", label: "Other" },
    { value: "staff_schedule", label: "Staff schedule" },
    { value: "student_not_registered", label: "Student not registered" },
];

export function createEmptyInstructorDayAssignments(): FullTimeInstructorDayAssignments {
    return {
        allDay: [""],
        am: [""],
        pm: [""],
    };
}
