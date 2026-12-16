import { onNotesDataWritten } from "../../../lib/notesDataEvents";
import { fetchSessionNotes, type StaffEntryScope } from "../../../lib/serverApi";
import { type LoaderScope, sessionReadKey, sharedRead } from "../sessions/sessionsLoader";

/**
 * Staff notes and todos (plan F5, resource 4), read through the shared loader outside Redux: a note is free text
 * written by a person and carries an author, so none of it is cached anywhere. Concurrent identical reads share
 * one request; the answer is gone once delivered.
 *
 * Key: generation, user (lower case), kind, every scoping argument of the request (session id, or team id + season + year),
 * and a write epoch. The tab is NOT part of the key: the request does not depend on it (the caller filters).
 * `invalidateNotes()` bumps the epoch after a SUCCESSFUL write, so a read started afterwards never joins an
 * answer that was already in flight before the write (it may predate it).
 */
let epoch = 0;
export const invalidateNotes = () => {
    epoch += 1;
};
export const notesEpoch = () => epoch;

onNotesDataWritten((kind) => {
    if (kind === "notes") {
        invalidateNotes();
    }
});

export const staffScopeArgs = (scope: StaffEntryScope): Array<string | number> =>
    "sessionId" in scope
        ? ["session", scope.sessionId.toLowerCase()]
        : ["team", scope.teamId.toLowerCase(), scope.season.toLowerCase(), scope.year];

export const loadSessionNotes = (scope: LoaderScope, entry: StaffEntryScope) =>
    sharedRead(sessionReadKey(scope, "notes", ...staffScopeArgs(entry), epoch), () => fetchSessionNotes(entry));
