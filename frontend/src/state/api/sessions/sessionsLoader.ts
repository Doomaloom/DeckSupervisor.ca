import {
    fetchCurrentSession,
    fetchMySessions,
    fetchSessionInstructors,
    fetchSharedSessionsToday,
    fetchTeamSessions,
} from "../../../lib/serverApi";
import { onSessionDataWritten } from "../../../lib/sessionDataEvents";
import { getTorontoDate } from "../../../lib/torontoDate";
import { registerIdentitySweeper } from "../../identityCleanup";

/**
 * The shared, account-scoped loader for session reads (plan F5, resource 2). It lives OUTSIDE Redux.
 *
 * Why not the store: a complete session record holds instructor names, a schematic holds names inside its
 * layout, the sharing rows hold people's names and emails, instructor rows hold accounts. None of that may
 * enter Redux, so nothing from these responses is cached anywhere. The loader only DEDUPLICATES reads that
 * are in flight at the same moment: a second caller asking for the same identity joins the first request
 * instead of sending another; once the answer arrived the entry is gone, so the next ask is a fresh read
 * (the access check on the server runs again, exactly as before).
 *
 * Identity of a read (the key): the identity generation, the user id (lower case), the kind of read and every
 * argument that scopes the answer (session, team, projection `select`, share date), plus a write epoch.
 * - generation: a new account (or guest) never joins a read of the old one;
 * - share date (Toronto today): a read started after midnight never joins one started before it, so dated
 *   sharing is rechecked at the date boundary by the next read exactly as it always was;
 * - write epoch: a read started after a successful write never joins an answer that was already in flight
 *   before it (it may predate the write). Readers that were waiting on the old read still get its answer.
 * Term and day do not change any of these requests, so they are not part of a key.
 *
 * Late answers: an answer that arrives after an identity change (the sweeper ran) is dropped: callers waiting on it get a
 * `SupersededReadError` (fixed, no text) instead of the data or the server's failure. Each caller also keeps its own `active` flag for session or argument changes.
 * Every caller receives its own copy of the answer, so one screen mutating its rows cannot change another's.
 */
export type LoaderScope = { generation: number; userId: string };

type Entry = { promise: Promise<unknown> };
const inflight = new Map<string, Entry>();
let identityEpoch = 0;
let writeEpoch = 0;

/** Counters for tests and the evidence. Nothing here holds data. */
export function sessionLoaderStats() {
    return { inflight: inflight.size, identityEpoch, writeEpoch };
}

export function clearSessionLoader() {
    identityEpoch += 1;
    inflight.clear();
}

registerIdentitySweeper(clearSessionLoader);
onSessionDataWritten(() => {
    writeEpoch += 1;
});

const copy = <T,>(value: T): T => {
    if (value === undefined || value === null) return value;
    try {
        return structuredClone(value);
    } catch {
        return value;
    }
};

/**
 * The one fixed error of a read that was superseded (an identity change ran while it was in flight). It carries no
 * text from the server and no id. Every caller ignores it: no log, no message, no error state; it clears its loading
 * flag and its data, or re-runs for the new identity.
 */
export class SupersededReadError extends Error {
    constructor() {
        super("superseded");
        this.name = "SupersededReadError";
    }
}
export const isSupersededRead = (error: unknown): error is SupersededReadError => error instanceof SupersededReadError;

export const sessionReadKey = (scope: LoaderScope, kind: string, ...args: Array<string | number | null | undefined>) =>
    JSON.stringify([scope.generation, scope.userId.toLowerCase(), kind, ...args.map((a) => a ?? null), writeEpoch]);

/** Runs `read` once for everyone who asks for the same key while it is in flight. */
export function sharedRead<T>(key: string, read: () => Promise<T>): Promise<T> {
    let entry = inflight.get(key);
    if (!entry) {
        const startedIn = identityEpoch;
        const created: Entry = { promise: Promise.resolve() };
        created.promise = read().then(
            (value) => {
                if (inflight.get(key) === created) inflight.delete(key);
                return startedIn === identityEpoch ? value : Promise.reject(new SupersededReadError());
            },
            (error: unknown) => {
                if (inflight.get(key) === created) inflight.delete(key);
                return Promise.reject(startedIn === identityEpoch ? error : new SupersededReadError());
            },
        );
        inflight.set(key, created);
        entry = created;
    }
    return (entry.promise as Promise<T>).then(copy);
}

export type CurrentSessionAnswer = Awaited<ReturnType<typeof fetchCurrentSession>>;

export const loadCurrentSession = (scope: LoaderScope, sessionId: string) =>
    sharedRead(sessionReadKey(scope, "current", sessionId, getTorontoDate()), () => fetchCurrentSession(sessionId));

export const loadMySessions = (scope: LoaderScope) =>
    sharedRead(sessionReadKey(scope, "mine"), () => fetchMySessions());

export const loadSharedSessionsToday = (scope: LoaderScope) =>
    sharedRead(sessionReadKey(scope, "shared-today", getTorontoDate()), () => fetchSharedSessionsToday());

export const loadTeamSessions = (scope: LoaderScope, teamId: string, select?: string) =>
    sharedRead(sessionReadKey(scope, "team-sessions", teamId, select ?? ""), () => fetchTeamSessions(teamId, select));

export const loadSessionInstructors = (scope: LoaderScope, sessionId: string) =>
    sharedRead(sessionReadKey(scope, "instructors", sessionId), () => fetchSessionInstructors(sessionId));
