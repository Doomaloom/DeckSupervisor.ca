import type { SchematicLayout, SwimmingClass, SwimmingSessionInstructor } from '../../../../lib/serverApi';
import type { PrivateStudent } from '../../../../shared/rosters/privateRoster';
import {
    coursesFromSwimmingClasses,
    normalizeSchematicUuid,
    resolveStoredLayout,
} from '../../Schematic/utils/sessionLayout';
import { createRequestAwareLayout } from '../../Schematic/utils/layout';

export function privatePrintStudents(
    students: PrivateStudent[],
    classes: SwimmingClass[],
    instructorNames: ReadonlyMap<string, string>,
    includeContact = false,
): PrivateStudent[] {
    const allowedClasses = new Map<string, SwimmingClass>();
    for (const course of classes) {
        if (course.id) allowedClasses.set(course.id, course);
    }

    const printable: PrivateStudent[] = [];
    for (const student of students) {
        const classId = student.class_id;
        if (!classId) continue;
        const course = allowedClasses.get(classId);
        if (!course) continue;

        // Copy only printable fields. The source roster can include private notes
        // and matching keys. Only an authorized masterlist needs phone numbers.
        printable.push({
            id: student.id,
            class_id: classId,
            enrolment_id: student.enrolment_id,
            service_name: course.level,
            code: course.code,
            day: student.day,
            time: `${course.start_time.slice(0, 5)} - ${course.end_time.slice(0, 5)}`,
            location: student.location,
            schedule: student.schedule,
            name: student.name,
            phone: includeContact ? student.phone : '',
            age: student.age,
            instructor: instructorNames.get(classId) ?? '',
            level: student.level,
            class_level: student.class_level,
            registered_level: student.registered_level,
            waitlist: student.waitlist,
        });
    }
    return printable;
}

export function privateSchematic(
    classes: SwimmingClass[],
    instructors: SwimmingSessionInstructor[],
    students: PrivateStudent[],
    layout: SchematicLayout | null,
) {
    const counts = new Map<string, number>();
    for (const student of students) {
        const id = normalizeSchematicUuid(student.class_id);
        if (id && !student.waitlist) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    const courses = coursesFromSwimmingClasses(classes).map(course => ({
        ...course,
        studentCount: counts.get(course.classId ?? '') ?? 0,
    }));
    return createRequestAwareLayout(courses, resolveStoredLayout(layout, classes, instructors));
}
