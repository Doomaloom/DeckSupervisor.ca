import { assignmentRevision } from "../../../lib/api/staffing/requestAssignments";
import { requestAssignmentsApi } from "../../../lib/serverApi";
import { type LoaderScope, sessionReadKey, sharedRead } from "../sessions/sessionsLoader";

export function loadRequestAssignments(
    scope: LoaderScope,
    filters: Parameters<typeof requestAssignmentsApi.list>[0] = {},
) {
    const { programId, centreId, term, includeCentres } = filters;
    return sharedRead(
        sessionReadKey(
            scope, "assignments", programId ?? "", centreId ?? "", term ?? "",
            Number(!!includeCentres), assignmentRevision(),
        ),
        () => requestAssignmentsApi.list(filters),
    );
}
