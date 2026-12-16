import { onNotesDataWritten } from "../../../lib/notesDataEvents";
import { fetchSessionReports, type StaffEntryScope } from "../../../lib/serverApi";
import { staffScopeArgs } from "../staffing/notes";
import { type LoaderScope, sessionReadKey, sharedRead } from "../sessions/sessionsLoader";

/**
 * Session reports (plan F5, resource 4), read through the shared loader outside Redux (free text, author names).
 * Same identity rules as `notes.ts`: generation, user, scoping arguments, a write epoch bumped after a successful
 * create, save or delete by `invalidateReports()`.
 */
let epoch = 0;
export const invalidateReports = () => {
    epoch += 1;
};
export const reportsEpoch = () => epoch;

onNotesDataWritten((kind) => {
    if (kind === "reports") {
        invalidateReports();
    }
});

export const loadSessionReports = (scope: LoaderScope, entry: StaffEntryScope) =>
    sharedRead(sessionReadKey(scope, "reports", ...staffScopeArgs(entry), epoch), () => fetchSessionReports(entry));
