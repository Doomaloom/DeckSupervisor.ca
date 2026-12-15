import type {
    SchematicAssignmentV2,
    SchematicLayoutV2,
    SchematicSpaceKindV2,
    SchematicSpaceV2,
} from "../../../../lib/api/schematicsV2";
import type {
    SwimmingClass,
    SwimmingSessionAccess,
    SwimmingSessionInstructor,
} from "../../../../lib/serverApi";
import { timeToMinutes } from "../../../../shared/schedule/time";
import { normalizeTimeInput } from "../../session-management/utils/swimmingSessions";
import type { Course } from "../types";
import type { StoredCourseLayout } from "./layout";

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const VALID_SPACE_KINDS = new Set<SchematicSpaceKindV2>([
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

export function canEditSchematicV2(access: SwimmingSessionAccess | null | undefined): boolean {
    const mode = (access?.mode ?? "").trim().toLowerCase();
    return mode === "responsible" || mode === "oversight";
}

export function coursesFromSwimmingClasses(
    classes: SwimmingClass[],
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
            return {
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

export function resolveStoredLayoutFromV2(
    layout: SchematicLayoutV2 | null | undefined,
    classes: SwimmingClass[],
    instructors: SwimmingSessionInstructor[],
): StoredCourseLayout | null {
    const activeClasses = classes.filter((cls) => cls.active !== false);
    const activeInstructors = instructors.filter((inst) => inst.active !== false);
    const classById = new Map(
        activeClasses
            .filter((cls): cls is SwimmingClass & { id: string } => Boolean(cls.id))
            .map((cls) => [cls.id.toLowerCase(), cls]),
    );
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
        const codes: string[] = [];

        for (const assignment of sorted) {
            const normalizedInstId = normalizeSchematicUuid(assignment.instructorId);
            const instructor = normalizedInstId
                ? instructorById.get(normalizedInstId)
                : undefined;
            const resolvedInstructorId = instructor ? instructor.id : null;
            const resolvedCodes = (assignment.classIds ?? [])
                .map((classId) => {
                    const normalized = normalizeSchematicUuid(classId);
                    return normalized ? classById.get(normalized)?.code ?? "" : "";
                })
                .filter(Boolean);

            instructorIds.push(resolvedInstructorId);
            instructorNames.push(instructor?.display_name ?? "");
            codes.push(resolvedCodes.join(","));
        }

        return {
            instructorIds,
            instructors: instructorNames,
            codes,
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
        list.push(cls.code);
        classesByInstructor.set(key, list);
    }

    const orderedInstructorIds: (string | null)[] = [];
    const orderedInstructorNames: string[] = [];
    const orderedCodes: string[] = [];

    for (const inst of activeInstructors) {
        const instCodes = classesByInstructor.get(inst.id.toLowerCase()) ?? [];
        if (instCodes.length === 0 && activeClasses.length > 0) {
            continue;
        }
        orderedInstructorIds.push(inst.id);
        orderedInstructorNames.push(inst.display_name);
        orderedCodes.push(instCodes.join(","));
        classesByInstructor.delete(inst.id.toLowerCase());
    }

    for (const [key, remainingCodes] of classesByInstructor.entries()) {
        if (remainingCodes.length === 0) continue;
        const inst = key ? instructorById.get(key) : undefined;
        orderedInstructorIds.push(inst ? inst.id : null);
        orderedInstructorNames.push(inst?.display_name ?? "");
        orderedCodes.push(remainingCodes.join(","));
    }

    if (orderedCodes.length === 0) {
        return null;
    }

    return {
        instructorIds: orderedInstructorIds,
        instructors: orderedInstructorNames,
        codes: orderedCodes,
    };
}

export function sanitizeSchematicSpaceV2(
    space: Partial<SchematicSpaceV2>,
    validClassIds: Set<string>,
    validInstructorIds: Set<string>,
): SchematicSpaceV2 | null {
    const id = normalizeSchematicUuid(space.id) ??
        (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? crypto.randomUUID().toLowerCase()
            : undefined);
    if (!id) return null;
    const kind: SchematicSpaceKindV2 =
        space.kind && VALID_SPACE_KINDS.has(space.kind) ? space.kind : "lane";
    const classId = normalizeSchematicUuid(space.classId);
    const instructorId = normalizeSchematicUuid(space.instructorId);

    const sanitized: SchematicSpaceV2 = {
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

export function buildSchematicLayoutV2(args: {
    columns: Course[][];
    instructorIds: (string | null)[];
    classes: SwimmingClass[];
    instructors: SwimmingSessionInstructor[];
    spaces?: SchematicSpaceV2[];
    cover?: boolean;
}): SchematicLayoutV2 {
    const activeClasses = args.classes.filter((cls) => cls.active !== false);
    const classIdByCode = new Map<string, string>();
    const validClassIds = new Set<string>();
    for (const cls of activeClasses) {
        const normalizedId = normalizeSchematicUuid(cls.id);
        if (normalizedId) {
            classIdByCode.set(cls.code.trim().toLowerCase(), normalizedId);
            validClassIds.add(normalizedId);
        }
    }

    const validInstructorIds = new Set(
        args.instructors
            .filter((inst) => inst.active !== false)
            .map((inst) => normalizeSchematicUuid(inst.id))
            .filter((id): id is string => Boolean(id)),
    );

    const assignments: SchematicAssignmentV2[] = [];
    for (let index = 0; index < args.columns.length && assignments.length < 200; index += 1) {
        const column = args.columns[index] ?? [];
        const rawInstructorId = normalizeSchematicUuid(args.instructorIds[index]);
        const instructorId = rawInstructorId && validInstructorIds.has(rawInstructorId)
            ? rawInstructorId
            : undefined;
        const classIds = column
            .map((course) => classIdByCode.get(course.code.trim().toLowerCase()))
            .filter((id): id is string => Boolean(id))
            .slice(0, 50);

        const entry: SchematicAssignmentV2 = {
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

    const spaces = (args.spaces ?? [])
        .map((space) =>
            sanitizeSchematicSpaceV2(space, validClassIds, validInstructorIds)
        )
        .filter((space): space is SchematicSpaceV2 => Boolean(space))
        .slice(0, 200);

    const layout: SchematicLayoutV2 = {
        version: 1,
        assignments,
        spaces,
    };
    if (args.cover !== undefined) {
        layout.cover = Boolean(args.cover);
    }
    return layout;
}
