import type {
    SchematicAssignment,
    SchematicLayout,
    SchematicSpaceKind,
    SchematicSpace,
    SwimmingClass,
    SwimmingSessionAccess,
    SwimmingSessionInstructor,
} from "../../../../lib/serverApi";
import { timeToMinutes } from "../../../../shared/schedule/time";
import { normalizeTimeInput } from "../../session-management/utils/swimmingSessions";
import type { Course } from "../types";
import { resolveLock } from "../../../../shared/session/confirmedLocks";
import { assignmentLockError } from "./confirmedLocks";
import { coursesOverlap } from "./courses";
import type { StoredCourseLayout } from "./layout";

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const VALID_SPACE_KINDS = new Set<SchematicSpaceKind>([
    "lane",
    "area",
    "deck",
    "bench",
    "board",
]);

export function normalizeSchematicUuid(value: string | null | undefined): string | undefined {
    const trimmed = (value ?? "").trim().toLowerCase();
    return UUID_PATTERN.test(trimmed) ? trimmed : undefined;
}

function clampNumber(value: number, min: number, max: number, integer = false): number {
    if (!Number.isFinite(value)) return 0;
    const clamped = Math.min(max, Math.max(min, value));
    return integer ? Math.trunc(clamped) : clamped;
}

export function canEditSchematic(access: SwimmingSessionAccess | null | undefined): boolean {
    const mode = (access?.mode ?? "").trim().toLowerCase();
    return mode === "responsible" || mode === "oversight";
}

export function coursesFromSwimmingClasses(
    classes: SwimmingClass[],
    instructors: SwimmingSessionInstructor[] = [],
): Course[] {
    return classes
        .filter((cls) => cls.active !== false)
        .map((cls) => {
            const startTime = normalizeTimeInput(cls.start_time);
            const endTime = normalizeTimeInput(cls.end_time);
            const startMinutes = timeToMinutes(startTime);
            const rawEndMinutes = timeToMinutes(endTime);
            const endMinutes = rawEndMinutes >= startMinutes
                ? rawEndMinutes
                : rawEndMinutes + 24 * 60;
            const runningTime = Math.max(endMinutes - startMinutes, 0);
            const label = cls.requested_instructor_label;
            const slot = label && resolveLock(label, instructors);
            return {
                ...(label && {
                    assignedInstructor: slot ? slot.display_name : label,
                    confirmedInstructorId: slot ? slot.id ?? null : null,
                    isRequested: true,
                    isLockedToInstructor: true,
                }),
                classId: normalizeSchematicUuid(cls.id),
                code: cls.code,
                level: cls.level || cls.code,
                runningTime,
                startTime,
                endTime,
                startMinutes,
                endMinutes,
                studentCount: 0,
            };
        })
        .filter((course) => course.runningTime > 0);
}

export function resolveStoredLayout(
    layout: SchematicLayout | null | undefined,
    classes: SwimmingClass[],
    instructors: SwimmingSessionInstructor[],
): StoredCourseLayout | null {
    const activeClasses = classes.filter((cls) => cls.active !== false);
    const activeInstructors = instructors.filter((inst) => inst.active !== false);
    const validIds = new Set(activeClasses.map((cls) => normalizeSchematicUuid(cls.id)));
    const instructorById = new Map(
        activeInstructors.map((inst) => [inst.id.toLowerCase(), inst]),
    );

    if (layout && Array.isArray(layout.assignments) && layout.assignments.length > 0) {
        const sorted = [...layout.assignments].sort((left, right) => {
            if (left.order !== right.order) return left.order - right.order;
            return left.lane - right.lane;
        });

        const instructorIds: (string | null)[] = [];
        const instructorNames: string[] = [];
        const classIds: string[][] = [];

        for (const assignment of sorted) {
            const normalizedInstId = normalizeSchematicUuid(assignment.instructorId);
            const instructor = normalizedInstId
                ? instructorById.get(normalizedInstId)
                : undefined;
            const resolvedInstructorId = instructor ? instructor.id : null;
            const resolvedIds = (assignment.classIds ?? [])
                .map(normalizeSchematicUuid)
                .filter((id): id is string => !!id && validIds.has(id));

            instructorIds.push(resolvedInstructorId);
            instructorNames.push(instructor?.display_name ?? "");
            classIds.push(resolvedIds);
        }

        // Never let the automatic layout fill a linked column with a newly
        // imported class. Restore additions under their actual teaching IDs.
        const placed = new Set(classIds.flat());
        const additions = activeClasses.filter(row => !placed.has(normalizeSchematicUuid(row.id) ?? ""));
        if (additions.length) {
            const extra = resolveStoredLayout(null, additions, activeInstructors);
            instructorIds.push(...(extra?.instructorIds ?? []));
            instructorNames.push(...(extra?.instructors ?? []));
            classIds.push(...(extra?.classIds ?? []));
        }

        return {
            instructorIds,
            instructors: instructorNames,
            classIds,
        };
    }

    if (activeClasses.length === 0 && activeInstructors.length === 0) {
        return null;
    }

    // Group initial columns by scheduled instructor so newly created sessions render cleanly.
    const classesByInstructor = new Map<string, string[]>();
    for (const cls of activeClasses) {
        const key = cls.session_instructor_id?.toLowerCase() ?? "";
        const list = classesByInstructor.get(key) ?? [];
        const id = normalizeSchematicUuid(cls.id);
        if (id) list.push(id);
        classesByInstructor.set(key, list);
    }

    const orderedInstructorIds: (string | null)[] = [];
    const orderedInstructorNames: string[] = [];
    const orderedClassIds: string[][] = [];

    for (const inst of activeInstructors) {
        const instClassIds = classesByInstructor.get(inst.id.toLowerCase()) ?? [];
        if (instClassIds.length === 0 && activeClasses.length > 0) {
            continue;
        }
        orderedInstructorIds.push(inst.id);
        orderedInstructorNames.push(inst.display_name);
        orderedClassIds.push(instClassIds);
        classesByInstructor.delete(inst.id.toLowerCase());
    }

    for (const [key, remainingClassIds] of classesByInstructor.entries()) {
        if (remainingClassIds.length === 0) continue;
        const inst = key ? instructorById.get(key) : undefined;
        orderedInstructorIds.push(inst ? inst.id : null);
        orderedInstructorNames.push(inst?.display_name ?? "");
        orderedClassIds.push(remainingClassIds);
    }

    if (orderedClassIds.length === 0) {
        return null;
    }

    return {
        instructorIds: orderedInstructorIds,
        instructors: orderedInstructorNames,
        classIds: orderedClassIds,
    };
}

export function sanitizeSchematicSpace(
    space: Partial<SchematicSpace>,
    validClassIds: Set<string>,
    validInstructorIds: Set<string>,
): SchematicSpace | null {
    const id = normalizeSchematicUuid(space.id) ??
        (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? crypto.randomUUID().toLowerCase()
            : undefined);
    if (!id) return null;
    const kind: SchematicSpaceKind =
        space.kind && VALID_SPACE_KINDS.has(space.kind) ? space.kind : "lane";
    const classId = normalizeSchematicUuid(space.classId);
    const instructorId = normalizeSchematicUuid(space.instructorId);

    const sanitized: SchematicSpace = {
        id,
        kind,
        x: clampNumber(Number(space.x ?? 0), -10000, 10000),
        y: clampNumber(Number(space.y ?? 0), -10000, 10000),
        w: clampNumber(Number(space.w ?? 0), -10000, 10000),
        h: clampNumber(Number(space.h ?? 0), -10000, 10000),
    };
    if (classId && validClassIds.has(classId)) {
        sanitized.classId = classId;
    }
    if (instructorId && validInstructorIds.has(instructorId)) {
        sanitized.instructorId = instructorId;
    }
    return sanitized;
}

export function buildSchematicLayout(args: {
    columns: Course[][];
    instructorIds: (string | null)[];
    classes: SwimmingClass[];
    instructors: SwimmingSessionInstructor[];
    spaces?: SchematicSpace[];
    cover?: boolean;
}): SchematicLayout {
    const activeClasses = args.classes.filter((cls) => cls.active !== false);
    if (args.columns.length > 200) {
        throw new Error("Schematics support up to 200 columns. Remove extra columns before saving.");
    }
    if ((args.spaces?.length ?? 0) > 200) {
        throw new Error("Schematics support up to 200 spaces. Remove extra spaces before saving.");
    }
    const validClassIds = new Set<string>();
    for (const cls of activeClasses) {
        const normalizedId = normalizeSchematicUuid(cls.id);
        if (normalizedId) {
            validClassIds.add(normalizedId);
        }
    }

    const validInstructorIds = new Set(
        args.instructors
            .filter((inst) => inst.active !== false)
            .map((inst) => normalizeSchematicUuid(inst.id))
            .filter((id): id is string => Boolean(id)),
    );

    const assignments: SchematicAssignment[] = [];
    for (let index = 0; index < args.columns.length; index += 1) {
        const column = args.columns[index] ?? [];
        const rawInstructorId = normalizeSchematicUuid(args.instructorIds[index]);
        const instructorId = rawInstructorId && validInstructorIds.has(rawInstructorId)
            ? rawInstructorId
            : undefined;
        if (column.length > 50) {
            throw new Error(`Column ${index + 1} has ${column.length} classes. Move classes to another column to meet the limit of 50.`);
        }
        const classIds = column.map((course) => {
            const id = normalizeSchematicUuid(course.classId);
            if (!id || !validClassIds.has(id)) {
                throw new Error(`Class ${course.code} is unavailable. Reload the session before saving.`);
            }
            return id;
        });

        const entry: SchematicAssignment = {
            classIds,
            lane: clampNumber(index, 0, 999, true),
            order: clampNumber(index, 0, 999, true),
        };
        // Omit instructorId when unassigned; DB check rejects null values under the key.
        if (instructorId) {
            entry.instructorId = instructorId;
        }
        assignments.push(entry);
    }

    const lockError = assignmentLockError(activeClasses, args.instructors, assignments);
    if (lockError) throw new Error(lockError);

    const spaces = (args.spaces ?? [])
        .map((space) =>
            sanitizeSchematicSpace(space, validClassIds, validInstructorIds)
        )
        .filter((space): space is SchematicSpace => Boolean(space));

    const layout: SchematicLayout = {
        version: 1,
        assignments,
        spaces,
    };
    if (args.cover !== undefined) {
        layout.cover = Boolean(args.cover);
    }
    return layout;
}

export function findInstructorOverlaps(columns: Course[][], instructorIds: (string | null)[]) {
    const byInstructor = new Map<string, Course[]>();
    columns.forEach((column, index) => {
        const id = instructorIds[index];
        if (!id) return;
        const courses = byInstructor.get(id) ?? [];
        courses.push(...column);
        byInstructor.set(id, courses);
    });

    const conflicts = new Set<Course>();
    for (const courses of byInstructor.values()) {
        courses.sort((a, b) => a.startMinutes - b.startMinutes);
        // The longest-running prior interval catches nested overlaps as well.
        let latestEnd: Course | undefined;
        for (const course of courses) {
            if (latestEnd && coursesOverlap(latestEnd, course)) {
                conflicts.add(latestEnd);
                conflicts.add(course);
            }
            if (!latestEnd || course.endMinutes > latestEnd.endMinutes) latestEnd = course;
        }
    }
    return conflicts;
}
