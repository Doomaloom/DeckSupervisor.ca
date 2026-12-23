import { onNotesDataWritten } from "../../../lib/notesDataEvents";
import { requestAssignmentsApi } from "../../../lib/serverApi";
import { type LoaderScope, sessionReadKey, sharedRead } from "../sessions/sessionsLoader";

// A successful write must prevent a new read from joining an older in-flight request.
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

export function loadRequestAssignments(
    scope: LoaderScope,
    filters: Parameters<typeof requestAssignmentsApi.list>[0] = {},
) {
    const { programId, centreId, term, includeCentres } = filters;
    return sharedRead(
        sessionReadKey(scope, "assignments", programId ?? "", centreId ?? "", term ?? "", Number(!!includeCentres), epoch),
        () => requestAssignmentsApi.list(filters),
    );
}
