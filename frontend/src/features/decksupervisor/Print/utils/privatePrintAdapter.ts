import type { SwimmingClass, SwimmingSessionInstructor } from '../../../../lib/serverApi';
import type { PrivateStudent } from '../../../../shared/rosters/privateRoster';
import { timeToMinutes } from '../../../../shared/schedule/time';
import { createRequestAwareLayout, type StoredCourseLayout } from '../../Schematic/utils/layout';
import type { Course } from '../../Schematic/types';

export function privatePrintStudents(students: PrivateStudent[], classes: SwimmingClass[], names: ReadonlyMap<string, string>, includeContact = false): PrivateStudent[] {
    const byId = new Map(classes.filter(c => c.id).map(c => [c.id!, c]));
    return students.filter(s => !!s.class_id && byId.has(s.class_id)).map(s => ({
        id: s.id, class_id: s.class_id, enrolment_id: s.enrolment_id,
        service_name: byId.get(s.class_id!)!.level, code: byId.get(s.class_id!)!.code, day: s.day, time: `${byId.get(s.class_id!)!.start_time.slice(0, 5)} - ${byId.get(s.class_id!)!.end_time.slice(0, 5)}`,
        location: s.location, schedule: s.schedule, name: s.name, phone: includeContact ? s.phone : '', age: s.age,
        instructor: names.get(s.class_id!) ?? '', level: s.level, class_level: s.class_level, registered_level: s.registered_level, waitlist: s.waitlist,
    }));
}

export function privateSchematic(classes: SwimmingClass[], instructors: SwimmingSessionInstructor[], students: PrivateStudent[], layout: StoredCourseLayout | null) {
    const names = new Map(instructors.map(i => [i.id, i.display_name]));
    const courses: Course[] = classes.filter(c => c.active !== false && !!c.id).map(c => {
        const start = c.start_time.slice(0, 5), end = c.end_time.slice(0, 5);
        const startMinutes = timeToMinutes(start), endMinutes = timeToMinutes(end);
        return { code: c.code, level: c.level, startTime: start, endTime: end, startMinutes, endMinutes,
            runningTime: endMinutes - startMinutes,
            studentCount: students.filter(s => s.class_id === c.id && !s.waitlist).length,
            assignedInstructor: names.get(c.session_instructor_id), isLockedToInstructor: true };
    });
    return createRequestAwareLayout(courses, layout);
}
