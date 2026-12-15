import { rosterToStudents } from "../../../../shared/rosters/rosterProcessing";
import type { ClassRoster, Student } from "../../../../types/app";

export function selectPrintStudents(input: {
    authorized: boolean;
    locked: boolean;
    day: string | null;
    sessionId?: string;
    sessionRoster: { sessionId: string; students: Student[] } | null;
    teamId: string;
    teamRoster: { teamId: string; sessionId: string; classes: ClassRoster[] } | null;
}): Student[] {
    if (!input.authorized || input.locked) return [];
    const students = input.teamId && input.sessionId && input.teamRoster?.teamId === input.teamId && input.teamRoster.sessionId === input.sessionId
        ? rosterToStudents(input.teamRoster.classes)
        : input.sessionId && input.sessionRoster?.sessionId === input.sessionId
        ? input.sessionRoster.students
        : [];
    return students.filter((student) => student.day === input.day);
}
