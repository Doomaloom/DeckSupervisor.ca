import type { SwimmingClass, SwimmingSessionInstructor } from '../../../../lib/serverApi';
import type { PrivateStudent } from '../../../../shared/rosters/privateRoster';
import { coursesFromSwimmingClasses, normalizeSchematicUuid, resolveStoredLayoutFromV2 } from '../../Schematic/utils/layoutV2';
import { createRequestAwareLayout } from '../../Schematic/utils/layout';
import type { SchematicLayoutV2 } from '../../../../lib/serverApi';

export function privatePrintStudents(students: PrivateStudent[], classes: SwimmingClass[], names: ReadonlyMap<string, string>, includeContact = false): PrivateStudent[] {
    const byId = new Map(classes.filter(c => c.id).map(c => [c.id!, c]));
    return students.filter(s => !!s.class_id && byId.has(s.class_id)).map(s => ({
        id: s.id, class_id: s.class_id, enrolment_id: s.enrolment_id,
        service_name: byId.get(s.class_id!)!.level, code: byId.get(s.class_id!)!.code, day: s.day, time: `${byId.get(s.class_id!)!.start_time.slice(0, 5)} - ${byId.get(s.class_id!)!.end_time.slice(0, 5)}`,
        location: s.location, schedule: s.schedule, name: s.name, phone: includeContact ? s.phone : '', age: s.age,
        instructor: names.get(s.class_id!) ?? '', level: s.level, class_level: s.class_level, registered_level: s.registered_level, waitlist: s.waitlist,
    }));
}

export function privateSchematic(classes: SwimmingClass[], instructors: SwimmingSessionInstructor[], students: PrivateStudent[], layout: SchematicLayoutV2 | null) {
    const counts = new Map<string, number>();
    for (const student of students) {
        const id = normalizeSchematicUuid(student.class_id);
        if (id && !student.waitlist) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    const courses = coursesFromSwimmingClasses(classes).map(course => ({
        ...course,
        studentCount: counts.get(course.classId ?? "") ?? 0,
    }));
    return createRequestAwareLayout(courses, resolveStoredLayoutFromV2(layout, classes, instructors));
}
