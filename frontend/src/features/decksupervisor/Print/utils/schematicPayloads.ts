import type { SessionRecord } from "../../../../app/hooks/useCurrentSession";
import type { CurrentTerm } from "../../../../app/hooks/useCurrentTerm";
import { getExtractedClassesForSession } from "../../../../lib/storage/extractedClassesStorage";
import { getScheduleForDay, getStudentsForDay, } from "../../../../lib/storage/storage";
import { buildSessionTitle } from "../../../../shared/session/sessionTitle";
import type { CustomRoster, ExtractedClass, } from "../../../../types/app";
import { getCapacity } from "../../Schematic/utils/capacity";
import { buildCourses } from "../../Schematic/utils/courses";
import { createRequestAwareLayout, type StoredCourseLayout, } from "../../Schematic/utils/layout";
import { buildDateRangeLabel, buildWeeksLabel, } from "./printSessionLabels";
import { buildRosterGroupsForPrint } from "./printRosterGroups";

type HighlightOptions = {
    highlightInstructor: boolean;
    selectedInstructor: string;
};

type SchematicPdfPayload = {
    orientation: "portrait" | "landscape";
    scalePercent?: number;
    title: string;
    dateRange: string;
    weeksLabel: string;
    deckSupervisorName?: string;
    highlightInstructor: boolean;
    selectedInstructor: string;
    instructors: string[];
    columns: Array<
        Array<{
            code: string;
            level: string;
            startMinutes: number;
            durationMinutes: number;
            studentCount: number;
            capacity: number;
        }>
    >;
    rotateCounterClockwise90?: boolean;
};

type SchematicPrefetchPayload = {
    requestKey: string;
    payload: SchematicPdfPayload;
};

type SchematicPrintContext = {
    title: string;
    dateRange: string;
    weeksLabel: string;
    instructors: string[];
    columns: ReturnType<typeof createRequestAwareLayout>["columns"];
};

function buildExtractedStudentCountByCode(sessionId: string, day: string) {
    const counts = new Map<string, number>();
    if (!sessionId || !day) {
        return counts;
    }

    getExtractedClassesForSession(sessionId).forEach(
        (classEntry: ExtractedClass) => {
            if (classEntry.dayOfWeek && classEntry.dayOfWeek !== day) {
                return;
            }
            const code = classEntry.courseCode?.trim().toLowerCase();
            if (!code || counts.has(code)) {
                return;
            }
            counts.set(code, Math.max(classEntry.studentCount, 0));
        },
    );

    return counts;
}

function applyExtractedStudentCounts(sessionId: string, day: string) {
    const students = getStudentsForDay(day, sessionId);
    const extractedCounts = buildExtractedStudentCountByCode(sessionId, day);
    if (students.length === 0) {
        return [];
    }

    const courses = buildCourses(students);
    if (extractedCounts.size === 0) {
        return courses;
    }

    return courses.map((course) => {
        const extractedCount = extractedCounts.get(
            course.code.trim().toLowerCase(),
        );
        if (extractedCount === undefined) {
            return course;
        }
        return {
            ...course,
            studentCount: extractedCount,
        };
    });
}

export function buildSchematicPrintContext(args: {
    day: string;
    sessionId: string;
    session: SessionRecord | null;
    term?: CurrentTerm | null;
    storedLayout?: StoredCourseLayout | null;
}): SchematicPrintContext | null {
    const courses = applyExtractedStudentCounts(args.sessionId, args.day);
    if (courses.length === 0) {
        return null;
    }

    const layout = createRequestAwareLayout(
        courses,
        args.storedLayout ?? getScheduleForDay(args.day),
    );
    return {
        title: buildSessionTitle(args.session, args.day, args.term),
        dateRange: buildDateRangeLabel(args.session),
        weeksLabel: buildWeeksLabel(args.session),
        instructors: layout.instructors,
        columns: layout.columns,
    };
}

export function buildSchematicPayload(
    context: SchematicPrintContext,
    orientation: "portrait" | "landscape",
    highlightOptions: HighlightOptions = {
        highlightInstructor: false,
        selectedInstructor: "none",
    },
    instructorsOverride?: string[],
    scalePercent = 100,
): SchematicPdfPayload {
    return {
        orientation,
        scalePercent,
        title: context.title,
        dateRange: context.dateRange,
        weeksLabel: context.weeksLabel,
        highlightInstructor: highlightOptions.highlightInstructor,
        selectedInstructor: highlightOptions.selectedInstructor,
        instructors: instructorsOverride ?? context.instructors,
        columns: context.columns.map((column) =>
            column.map((course) => ({
                code: course.code,
                level: course.level,
                startMinutes: course.startMinutes,
                durationMinutes: course.runningTime ||
                    course.endMinutes - course.startMinutes,
                studentCount: course.studentCount,
                capacity: getCapacity(course),
            }))
        ),
    };
}

export function buildBaseSchematicPayload(args: {
    day: string;
    sessionId: string;
    session: SessionRecord | null;
    term?: CurrentTerm | null;
    storedLayout?: StoredCourseLayout | null;
}) {
    const context = buildSchematicPrintContext(args);
    if (!context) {
        return null;
    }

    return buildSchematicPayload(context, "portrait", {
        highlightInstructor: false,
        selectedInstructor: "none",
    });
}

function getPrintableSchematicInstructorNames(
    day: string,
    sessionId: string,
    customRostersOverride?: CustomRoster[],
) {
    return Array.from(
        new Set(
            buildRosterGroupsForPrint(day, sessionId, customRostersOverride)
                .map((roster) => roster.instructor.trim())
                .filter(Boolean),
        ),
    ).sort((left, right) =>
        left.localeCompare(right, "en", { sensitivity: "base" })
    );
}

export function buildSchematicPrefetchPayloads(args: {
    day: string;
    sessionId: string;
    session: SessionRecord | null;
    term?: CurrentTerm | null;
    storedLayout?: StoredCourseLayout | null;
    customRostersOverride?: CustomRoster[];
}): SchematicPrefetchPayload[] {
    const context = buildSchematicPrintContext(args);
    if (!context) {
        return [];
    }

    const instructorNames = getPrintableSchematicInstructorNames(
        args.day,
        args.sessionId,
        args.customRostersOverride,
    );
    const payloads: SchematicPrefetchPayload[] = [];
    const orientations: Array<"portrait" | "landscape"> = [
        "portrait",
        "landscape",
    ];

    orientations.forEach((orientation) => {
        const basePayload = buildSchematicPayload(
            context,
            orientation,
            {
                highlightInstructor: false,
                selectedInstructor: "none",
            },
            undefined,
            100,
        );
        payloads.push({
            requestKey: JSON.stringify(basePayload),
            payload: basePayload,
        });

        instructorNames.forEach((name) => {
            const highlightedPayload = buildSchematicPayload(
                context,
                orientation,
                {
                    highlightInstructor: true,
                    selectedInstructor: name,
                },
                undefined,
                100,
            );
            payloads.push({
                requestKey: JSON.stringify(highlightedPayload),
                payload: highlightedPayload,
            });
        });
    });

    return payloads;
}
