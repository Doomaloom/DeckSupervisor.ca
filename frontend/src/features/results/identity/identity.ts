import type { ResultRegistry } from '../../../lib/api/results/results';
import type { PrivateStudent } from '../../../shared/rosters/privateRoster';

export type CourseInfo = {
    code: string;
    name: string;
    level: string;
    startTime: string;
    location: string;
    instructor: string;
    lessonDates: string[];
};

export type LocalIdentity = {
    course: CourseInfo;
    courseSourceId: string;
    name: string;
    level: string;
    sourceId: string;
    enrollmentId: string;
};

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
            courseSourceId: course.sourceId,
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
            },
        });
    }
    return result;
}

export function projectPrivateRoster(students: PrivateStudent[], registry: ResultRegistry, locked: boolean) {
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
