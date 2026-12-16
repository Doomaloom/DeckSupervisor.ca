import { onNotesDataWritten } from "../../../lib/notesDataEvents";
import { fetchRequestAssignments } from "../../../lib/serverApi";
import { type LoaderScope, sessionReadKey, sharedRead } from "../sessions/sessionsLoader";

/**
 * Instructor request assignments (event, term, location, instructor name), read through the shared loader outside
 * Redux. Key: generation, user, filters (term, location), write epoch bumped by `invalidateAssignments()` after a
 * successful create, update or delete.
 */
let epoch = 0;
export const invalidateAssignments = () => {
    epoch += 1;
};
export const assignmentsEpoch = () => epoch;

onNotesDataWritten((kind) => {
    if (kind === "assignments") {
        invalidateAssignments();
    }
});

export const loadRequestAssignments = (scope: LoaderScope, filters?: { term?: string; location?: string }) =>
    sharedRead(
        sessionReadKey(scope, "assignments", filters?.term ?? "", filters?.location ?? "", epoch),
        () => (filters === undefined ? fetchRequestAssignments() : fetchRequestAssignments(filters)),
    );
