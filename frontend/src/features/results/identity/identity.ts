import {
    studentMatchKey,
    courseSourceId,
    matchesKey,
    type ExportCourse,
    type ExportRegistry,
} from '../adapters/deviceExport';
import type { ResultRegistry } from '../../../lib/api/results/results';
import type { PrivateStudent } from '../../../shared/rosters/privateRoster';

export type LocalIdentity = {
    course: ExportCourse;
    name: string;
    level: string;
    matchKey: string;
    sourceId?: string;
    enrollmentId?: string;
    ambiguous?: boolean;
};

export async function resolveLocalIdentities(
    sessionId: string,
    courses: ExportCourse[],
    registry: ResultRegistry,
): Promise<LocalIdentity[]> {
    const output: LocalIdentity[] = [];
    for (const course of courses) {
        const sourceId = courseSourceId(sessionId, course.code);
        const saved = registry.courses.find(item => item.sourceId === sourceId);
        const booked = course.students.filter(student => !student.waitlist);
        const keys = await Promise.all(booked.map(student => studentMatchKey(sourceId, student)));
        const counts = new Map<string, number>();
        for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);

        // Both sides must identify one swimmer. Keep ambiguous local names
        // visible for manual review without attaching another swimmer's marks.
        for (const [index, student] of booked.entries()) {
            const matchKey = keys[index];
            const ambiguous = counts.get(matchKey) !== 1;
            const candidates = saved?.swimmers.filter(swimmer => matchesKey(swimmer, matchKey)) ?? [];
            const match = candidates.length === 1 && !ambiguous ? candidates[0] : undefined;
            output.push({
                course,
                name: student.name,
                level: student.level || course.level,
                matchKey,
                sourceId: match?.sourceId,
                enrollmentId: match?.enrollmentId,
                ambiguous,
            });
        }
    }
    return output;
}

export function bindLocalAlias(
    local: ExportRegistry,
    identity: LocalIdentity,
    sourceId: string,
): ExportRegistry {
    return {
        ...local,
        people: {
            ...local.people,
            [identity.matchKey]: {
                sourceId,
                courseId: courseSourceId(local.sessionId, identity.course.code),
                name: identity.name,
            },
        },
    };
}

// Class packages supply local names for identities already registered on the server.
export function localNamesFromPackage(value: unknown, registry: ResultRegistry): LocalIdentity[] {
    const pkg = value as {
        schemaVersion: number;
        kind: string;
        datasetId: string;
        instructor: string;
        courses: {
            sourceId: string;
            name: string;
            level: string;
            startTime: string;
            location: string;
            lessonDates: string[];
            swimmers: { sourceId: string; name: string; level?: string }[];
        }[];
    };
    if (
        pkg?.schemaVersion !== 1 ||
        pkg.kind !== 'rec-tablet-classes' ||
        pkg.datasetId !== registry.datasetId ||
        !Array.isArray(pkg.courses)
    )
        throw new Error('Choose a class package from this registered session.');
    const output: LocalIdentity[] = [];
    const seen = new Set<string>();
    for (const item of pkg.courses) {
        const course = registry.courses.find(c => c.sourceId === item.sourceId);
        if (!course) continue;
        if (!Array.isArray(item.swimmers)) throw new Error('Invalid local class package.');
        for (const swimmer of item.swimmers) {
            const saved = course.swimmers.filter(s => s.sourceId === swimmer.sourceId);
            if (
                saved.length !== 1 ||
                typeof swimmer.name !== 'string' ||
                !swimmer.name.trim() ||
                seen.has(swimmer.sourceId)
            )
                throw new Error('Ambiguous or unregistered student in local package.');
            seen.add(swimmer.sourceId);
            output.push({
                name: swimmer.name,
                level: swimmer.level || item.level,
                matchKey: saved[0].matchKey,
                sourceId: swimmer.sourceId,
                enrollmentId: saved[0].enrollmentId,
                course: {
                    code: item.sourceId.split(':course:').at(-1)!,
                    name: item.name,
                    level: item.level,
                    startTime: item.startTime,
                    location: item.location,
                    instructor: pkg.instructor,
                    lessonDates: course.lessonDates,
                    students: [],
                },
            });
        }
    }
    return output;
}

/** Resolve protected names only through exact server-authorized class and enrollment IDs. */
export function resolvePrivateIdentities(
    students: PrivateStudent[],
    registry: ResultRegistry,
): LocalIdentity[] {
    const result: LocalIdentity[] = [];
    for (const student of students) {
        const course = registry.courses.find(c => c.classId === student.class_id);
        const matches = course?.swimmers.filter(s => s.enrollmentId === student.enrolment_id) ?? [];
        if (!course || matches.length !== 1 || !student.name || student.waitlist) continue;
        result.push({
            name: student.name,
            level: student.level || student.service_name,
            matchKey: matches[0].matchKey,
            sourceId: matches[0].sourceId,
            enrollmentId: matches[0].enrollmentId,
            course: {
                code: student.code,
                name: student.service_name,
                level: student.level || student.service_name,
                startTime: student.time,
                location: student.location,
                instructor: student.instructor,
                lessonDates: course.lessonDates,
                students: [],
            },
        });
    }
    return result;
}

export function projectPrivateRoster(
    students: PrivateStudent[],
    registry: ResultRegistry,
    locked: boolean,
) {
    const active = new Set<string>();
    const waitlisted = new Set<string>();
    for (const student of students) {
        if (!student.class_id || !student.enrolment_id) continue;
        (student.waitlist ? waitlisted : active).add(JSON.stringify([student.class_id, student.enrolment_id]));
    }
    // An incomplete local roster can lack a name the server knows about.
    // Hide only confirmed waitlist entries. A booking takes precedence.
    const courses = registry.courses.map(course => ({
        ...course,
        swimmers: course.swimmers.filter(swimmer => {
            const key = JSON.stringify([course.classId, swimmer.enrollmentId]);
            return active.has(key) || !waitlisted.has(key);
        }),
    }));
    const visible = { ...registry, courses };
    const identities = resolvePrivateIdentities(students, visible);
    const warning = identities.length
        ? ''
        : locked
          ? 'Participant names are currently unavailable.'
          : 'Import or receive this session’s roster to view names.';
    return { registry: visible, identities, warning };
}
