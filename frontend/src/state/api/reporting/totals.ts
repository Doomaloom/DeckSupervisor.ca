import { onNotesDataWritten } from "../../../lib/notesDataEvents";
import { fetchReportCardTotals } from "../../../lib/serverApi";
import { type LoaderScope, sessionReadKey, sharedRead } from "../sessions/sessionsLoader";

/**
 * Report-card totals per employee (plan F5, resource 4): instructor names with counts. Read through the shared loader
 * outside Redux. Key: generation, user, team id (lower case), term label, write epoch (`invalidateTotals()` after a
 * successful `syncReportCards`).
 */
let epoch = 0;
export const invalidateTotals = () => {
    epoch += 1;
};
export const totalsEpoch = () => epoch;

onNotesDataWritten((kind) => {
    if (kind === "totals") {
        invalidateTotals();
    }
});

export const loadReportCardTotals = (scope: LoaderScope, teamId: string, sessionLabel: string) =>
    sharedRead(
        sessionReadKey(scope, "totals", teamId.toLowerCase(), sessionLabel, epoch),
        () => fetchReportCardTotals(teamId, sessionLabel),
    );
