import type { Student } from "../../../types/app";
import type { V2RosterStudent } from "./types";

export function isValidCustomRosterLabel(label: string): boolean {
    const trimmed = label.trim();
    if (!trimmed || trimmed.length > 60) {
        return false;
    }
    return /[A-Za-z0-9]/.test(trimmed);
}

export function applyV2LevelEditsToStudents(
    students: V2RosterStudent[],
    classEdits: Array<{ class_id: string; level: string }>,
    enrolmentEdits: Array<{ class_id: string; enrolment_id: string; level: string }>,
): Student[] {
    if (students.length === 0) return students;
    const classLevelById = new Map<string, string>();
    for (const edit of classEdits) {
        if (edit.class_id && edit.level) {
            classLevelById.set(edit.class_id, edit.level);
        }
    }
    const studentLevelByKey = new Map<string, string>();
    for (const edit of enrolmentEdits) {
        if (edit.class_id && edit.enrolment_id && edit.level) {
            studentLevelByKey.set(`${edit.class_id}:${edit.enrolment_id}`, edit.level);
        }
    }
    let changed = false;
    const next = students.map((student) => {
        const classId = student.class_id;
        const enrolmentId = student.enrolment_id;
        const classLevel = classId ? classLevelById.get(classId) : undefined;
        const enrolmentLevel =
            classId && enrolmentId
                ? studentLevelByKey.get(`${classId}:${enrolmentId}`)
                : undefined;
        // An individual edit overrides a class edit. Keep the uploaded level
        // underneath both so removing an edit restores the original value.
        const registeredLevel = student.registered_level || student.level || student.service_name;
        const resolvedLevel = enrolmentLevel ?? classLevel ?? registeredLevel;
        if (
            student.level === resolvedLevel &&
            student.class_level === classLevel &&
            student.registered_level === registeredLevel
        ) {
            return student;
        }
        changed = true;
        return {
            ...student,
            level: resolvedLevel,
            registered_level: registeredLevel,
            class_level: classLevel,
        };
    });
    return changed ? next : students;
}
