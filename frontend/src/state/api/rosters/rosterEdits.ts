import { onNotesDataWritten, withActiveRosterEditsReader } from "../../../lib/notesDataEvents";
import { fetchRosterEdits } from "../../../lib/serverApi";
import { type LoaderScope, sessionReadKey, sharedRead } from "../sessions/sessionsLoader";

/**
 * Saved roster level edits of a session (class codes, levels and name HASHES of swimmers), read through the shared
 * loader outside Redux. Key: generation, user, session id (lower case), write epoch. `invalidateRosterEdits()` bumps
 * the epoch when a roster edit write starts and again when it settles (a write that failed may still have
 * committed), so a read that follows a write never joins one that began before it.
 */
let epoch = 0;
export const invalidateRosterEdits = () => {
    epoch += 1;
};
export const rosterEditsEpoch = () => epoch;

onNotesDataWritten((kind) => {
    if (kind === "roster-edits") {
        invalidateRosterEdits();
    }
});

export const loadRosterEdits = (scope: LoaderScope, sessionId: string) =>
    sharedRead(sessionReadKey(scope, "roster-edits", sessionId.toLowerCase(), epoch), () => fetchRosterEdits(sessionId));

export const withRosterEditsLoaderScope = <T,>(scope: LoaderScope, fn: () => T): T =>
    withActiveRosterEditsReader((sessionId) => loadRosterEdits(scope, sessionId), fn);
