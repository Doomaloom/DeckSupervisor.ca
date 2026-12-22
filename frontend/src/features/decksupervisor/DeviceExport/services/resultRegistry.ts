import {
    fetchResultClasses,
    fetchResultRegistry,
    putResultRegistry,
    type ResultCourse,
    type ResultIdentity,
    type ResultRegistry,
} from '../../../../lib/api/results/results';
import { fingerprint, newRegistry, type ExportCourse, type ExportRegistry } from './exportPackage';
import { loadRegistry, registryOwnerGuard, saveRegistry } from './exportStorage';

export const courseSourceId = (session: string, code: string) => `session:${session}:course:${code}`;

export const studentMatchKey = (sourceId: string, student: { name: string; phone: string }) =>
    fingerprint([sourceId, student.name.trim(), student.phone.trim()]);

export const matchesKey = (identity: ResultIdentity, key: string) =>
    identity.matchKey === key || !!identity.matchKeys?.includes(key);

/** Reconnect locally held names to the IDs used by earlier tablet exports. */
export async function recoverRegistry(sessionId: string, courses: ExportCourse[]): Promise<ExportRegistry> {
    const checkOwner = registryOwnerGuard();
    const remote = await fetchResultRegistry(sessionId);
    checkOwner();
    const local = loadRegistry(sessionId);
    if (!remote) return local ?? newRegistry(sessionId);
    if (local && local.datasetId !== remote.datasetId) {
        throw new Error('Saved export IDs differ from the registered session. Restore the original ID backup.');
    }

    const registry = local ?? { ...newRegistry(sessionId), datasetId: remote.datasetId };
    for (const course of courses) {
        const sourceId = courseSourceId(sessionId, course.code);
        const saved = remote.courses.find(row => row.sourceId === sourceId);
        if (!saved) continue;

        for (const student of course.students) {
            const key = await studentMatchKey(saved.sourceId, student);
            const matches = saved.swimmers.filter(swimmer => matchesKey(swimmer, key));
            // Leave ambiguous identities for reconciliation in Results.
            if (matches.length !== 1) continue;
            registry.people[key] = {
                sourceId: matches[0].sourceId,
                courseId: saved.sourceId,
                name: student.name.trim(),
            };
        }
        registry.dates = { ...registry.dates, [course.code]: saved.lessonDates };
    }

    // The account can change while the local match keys are being computed.
    checkOwner();
    saveRegistry(registry);
    return registry;
}

export async function assertRegisteredRoster(sessionId: string, courses: ExportCourse[]) {
    const remote = await fetchResultRegistry(sessionId);
    if (!remote) return;

    for (const course of courses) {
        const sourceId = courseSourceId(sessionId, course.code);
        const saved = remote.courses.find(row => row.sourceId === sourceId);
        if (!saved) continue;

        for (const student of course.students.filter(student => !student.waitlist)) {
            const key = await studentMatchKey(saved.sourceId, student);
            if (!saved.swimmers.some(swimmer => matchesKey(swimmer, key))) {
                throw new Error(`Review ${student.name} in Results: changed details, new students and transfers require explicit reconciliation.`);
            }
        }
    }
}

async function registeredSwimmers(
    course: ExportCourse,
    sourceId: string,
    registry: ExportRegistry,
    previous: ResultCourse | undefined,
): Promise<ResultIdentity[]> {
    const swimmers: ResultIdentity[] = [];
    for (const student of course.students.filter(student => !student.waitlist)) {
        const key = await studentMatchKey(sourceId, student);
        const person = registry.people[key];
        if (!person) throw new Error(`Resolve ${student.name} before sharing.`);

        // Results returning from earlier exports refer to the original enrolment.
        // Only a first export for this class can assign a new enrolment here.
        const prior = previous?.swimmers.find(swimmer => swimmer.sourceId === person.sourceId);
        if (previous && !prior) throw new Error(`Reconcile ${student.name} in Results before sharing.`);
        swimmers.push({
            sourceId: person.sourceId,
            enrollmentId: prior?.enrollmentId ?? crypto.randomUUID(),
            matchKey: prior?.matchKey ?? key,
        });
    }
    return swimmers;
}

export async function registerResults(
    sessionId: string,
    courses: ExportCourse[],
    registry: ExportRegistry,
    replaceSnapshot = false,
) {
    const previous = await fetchResultRegistry(sessionId);
    const mapping = await fetchResultClasses(sessionId);
    const result: ResultRegistry = { schemaVersion: 1, sessionId, datasetId: registry.datasetId, courses: [] };

    for (const course of courses.filter(course => course.instructor)) {
        const sourceId = courseSourceId(sessionId, course.code);
        const matches = mapping.classes.filter(row => row.code === course.code);
        if (matches.length !== 1) {
            throw new Error(`Class ${course.code} needs one saved instructor assignment before sharing.`);
        }
        const [assignment] = matches;
        const saved = previous?.courses.find(row => row.sourceId === sourceId);
        const swimmers = await registeredSwimmers(course, sourceId, registry, saved);
        result.courses.push({
            sourceId,
            classId: assignment.id,
            instructorId: assignment.instructorId,
            lessonDates: registry.dates?.[course.code] ?? course.lessonDates,
            swimmers,
        });
    }

    // A single-instructor export leaves the other classes and their historical
    // enrolments intact. A full export supplies the entire session.
    if (!replaceSnapshot) {
        const exported = new Set(result.courses.map(course => course.sourceId));
        const unchanged = (previous?.courses ?? []).filter(course => !exported.has(course.sourceId));
        result.courses.push(...unchanged);
    }
    await putResultRegistry(result);
    return result;
}
