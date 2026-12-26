import type { Student } from "../../../types/app";
import type { RosterGroup } from "./types";

export type PrivateStudentActions = {
    busy: boolean;
    add: (roster: RosterGroup, name: string, level: string) => Promise<void>;
    remove: (roster: RosterGroup, student: Student) => Promise<void>;
};

export { isPrivateLesson } from "../../../shared/rosters/privateStudents";
