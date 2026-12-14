import type { FullTimeInstructorAssignments, FullTimeInstructorDayAssignments, FullTimeRequestEntry, FullTimeRequestMatchSource, FullTimeRequestReason, } from "../types";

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

function sanitizeInstructorNames(names: string[]) {
    const trimmed = names.map((name) => name.trim());
    const nonEmpty = trimmed.filter(Boolean);
    return nonEmpty.length > 0 ? nonEmpty : [""];
}

export function normalizeInstructorAssignments(
    input: unknown,
): FullTimeInstructorAssignments {
    if (!input || typeof input !== "object") {
        return {};
    }

    return Object.fromEntries(
        Object.entries(input).map(([day, value]) => {
            const source = value && typeof value === "object" ? value : {};
            const assignments = source as Partial<
                FullTimeInstructorDayAssignments
            >;
            return [
                day,
                {
                    allDay: sanitizeInstructorNames(
                        Array.isArray(assignments.allDay)
                            ? assignments.allDay
                            : [],
                    ),
                    am: sanitizeInstructorNames(
                        Array.isArray(assignments.am) ? assignments.am : [],
                    ),
                    pm: sanitizeInstructorNames(
                        Array.isArray(assignments.pm) ? assignments.pm : [],
                    ),
                } satisfies FullTimeInstructorDayAssignments,
            ];
        }),
    );
}

export function normalizeRequestEntries(
    input: unknown,
): FullTimeRequestEntry[] {
    if (!Array.isArray(input)) {
        return [];
    }

    return input.map((entry, index) => {
        const value = entry && typeof entry === "object"
            ? entry as Partial<FullTimeRequestEntry>
            : {};
        return {
            id: typeof value.id === "string" && value.id.trim()
                ? value.id
                : `request-${index}`,
            firstName: typeof value.firstName === "string"
                ? value.firstName
                : "",
            lastName: typeof value.lastName === "string" ? value.lastName : "",
            phone: typeof value.phone === "string" ? value.phone : "",
            instructor: typeof value.instructor === "string"
                ? value.instructor
                : "",
            accommodated: Boolean(value.accommodated),
            reason: isValidRequestReason(value.reason) ? value.reason : "",
            reasonNote: typeof value.reasonNote === "string"
                ? value.reasonNote
                : "",
            matchedDay: typeof value.matchedDay === "string"
                ? value.matchedDay
                : "",
            matchedCode: typeof value.matchedCode === "string"
                ? value.matchedCode
                : "",
            matchedServiceName: typeof value.matchedServiceName === "string"
                ? value.matchedServiceName
                : "",
            matchedTime: typeof value.matchedTime === "string"
                ? value.matchedTime
                : "",
            matchedBy: isValidMatchSource(value.matchedBy)
                ? value.matchedBy
                : "",
            matchedRequestCount: Number.isFinite(value.matchedRequestCount)
                ? Math.max(Number(value.matchedRequestCount), 0)
                : 0,
            requiresManualReview: Boolean(value.requiresManualReview),
            manualReviewNote: typeof value.manualReviewNote === "string"
                ? value.manualReviewNote
                : "",
        };
    });
}

function isValidRequestReason(value: unknown): value is FullTimeRequestReason {
    return value === "" ||
        fullTimeRequestReasonOptions.some((option) => option.value === value);
}

function isValidMatchSource(
    value: unknown,
): value is FullTimeRequestMatchSource {
    return value === "" || value === "phone" || value === "name";
}
