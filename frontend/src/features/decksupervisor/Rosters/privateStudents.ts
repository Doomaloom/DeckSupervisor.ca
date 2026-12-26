import type { Student } from "../../../types/app";
import type { RosterGroup } from "./types";

export type PrivateStudentActions = {
    busy: boolean;
    add: (roster: RosterGroup, name: string, level: string) => Promise<void>;
    remove: (roster: RosterGroup, student: Student) => Promise<void>;
};

export { isPrivateLesson } from "../../../shared/rosters/privateStudents";

// A supervisor's classes share a single encrypted session record. Hold the
// same lock across the read, validation and write, including CSV replacements.
const localWrites = new Map<string, Promise<unknown>>();
export async function withRosterWrite<T>(sessionId: string, write: () => Promise<T>): Promise<T> {
    if (navigator.locks) {
        return navigator.locks.request("roster-write:" + sessionId, { mode: "exclusive" }, write);
    }
    // Older browsers without Web Locks can still serialize writes in this tab.
    const previous = localWrites.get(sessionId) ?? Promise.resolve();
    const current = previous.then(write, write);
    localWrites.set(sessionId, current);
    try {
        return await current;
    } finally {
        if (localWrites.get(sessionId) === current) localWrites.delete(sessionId);
    }
}
