import type { SwimmingSessionDetail } from '../../../../lib/serverApi';
import type { ResultCourse, ResultRegistry } from '../../../../lib/api/results/results';
import type { PrivateStudent } from '../../../../shared/rosters/privateRoster';
import { parseDates, startTime } from './exportPackage';

export type PrivateExportClass = {
    id: string;
    code: string;
    name: string;
    level: string;
    startTime: string;
    location: string;
    instructorId: string;
    instructor: string;
};

// Check both directions. A missing private row would leave a swimmer unnamed,
// while a missing Results identity would silently drop a booking from the tablet.
function matchSwimmers(cls: PrivateExportClass, course: ResultCourse, roster: PrivateStudent[]) {
    const bookings = roster.filter(student => student.class_id === cls.id && !student.waitlist);
    const enrollmentIds = new Set<string>();
    const sourceIds = new Set<string>();
    const active = course.swimmers.filter(swimmer => swimmer.active !== false);
    const swimmers = active.map(({ enrollmentId, sourceId }) => {
        if (!enrollmentId || !sourceId || enrollmentIds.has(enrollmentId) || sourceIds.has(sourceId)) {
            throw new Error(`Class ${cls.code} has ambiguous Results identities.`);
        }
        enrollmentIds.add(enrollmentId);
        sourceIds.add(sourceId);

        const matches = bookings.filter(student => student.enrolment_id === enrollmentId);
        if (matches.length !== 1 || !matches[0].name.trim()) {
            throw new Error(`Resolve the private roster for class ${cls.code} before sharing.`);
        }
        const name = matches[0].name.trim();
        const level = matches[0].level?.trim();
        return { sourceId, name, ...(level ? { level } : {}) };
    });

    if (bookings.some(student => !student.enrolment_id || !enrollmentIds.has(student.enrolment_id))) {
        throw new Error(`Reconcile the active roster for class ${cls.code} in Results before sharing.`);
    }
    return swimmers;
}

/** Join the live registry to the unlocked private roster by enrolment ID only. */
export function buildPrivatePackage(
    sessionId: string,
    instructorId: string,
    classes: PrivateExportClass[],
    roster: PrivateStudent[],
    registry: ResultRegistry,
) {
    if (registry.sessionId !== sessionId || !registry.datasetId) {
        throw new Error('The Results registry does not match this session.');
    }
    const selected = classes.filter(cls => cls.instructorId === instructorId);
    const instructor = selected[0]?.instructor;
    if (!instructorId || !instructor || selected.some(cls => cls.instructor !== instructor)) {
        throw new Error('Select one assigned instructor.');
    }

    const seenClasses = new Set<string>();
    const courses = selected.map(cls => {
        if (!cls.id || seenClasses.has(cls.id)) throw new Error('The class assignments are ambiguous.');
        seenClasses.add(cls.id);
        const entries = registry.courses.filter(c => c.classId === cls.id && c.instructorId === instructorId);
        if (entries.length !== 1) {
            throw new Error(`Class ${cls.code} is not registered for this instructor in Results.`);
        }
        const registered = entries[0];
        const swimmers = matchSwimmers(cls, registered, roster);
        // Validate the dates without adopting the parser's sorted order.
        parseDates(registered.lessonDates.join('\n'));
        return {
            sourceId: registered.sourceId,
            name: cls.name,
            level: cls.level,
            startTime: startTime(cls.startTime),
            location: cls.location,
            lessonDates: [...registered.lessonDates],
            swimmers,
        };
    });
    return {
        schemaVersion: 1 as const,
        kind: 'rec-tablet-classes' as const,
        datasetId: registry.datasetId,
        instructor,
        courses,
    };
}

export function assignedClasses(detail: SwimmingSessionDetail): PrivateExportClass[] {
    const instructors = new Map(detail.instructors.filter(i => i.active).map(i => [i.id, i.display_name]));
    const pools = new Map(detail.pools.map(pool => [pool.id, pool.name]));
    const assigned: PrivateExportClass[] = [];
    for (const cls of detail.classes) {
        const instructor = instructors.get(cls.session_instructor_id);
        if (cls.active === false || !cls.id || instructor === undefined) continue;
        assigned.push({
            id: cls.id,
            code: cls.code,
            name: cls.level,
            level: cls.level,
            startTime: cls.start_time.slice(0, 5),
            location: pools.get(cls.pool_id ?? '') ?? '',
            instructorId: cls.session_instructor_id,
            instructor,
        });
    }
    return assigned;
}
