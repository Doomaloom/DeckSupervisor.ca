import { fetchTeamSessions, sessionsApi } from "../../../lib/serverApi";
import { onSessionDataWritten } from "../../../lib/sessionDataEvents";
import { getTorontoDate } from "../../../lib/torontoDate";
import { registerIdentitySweeper } from "../../identityCleanup";

// Share concurrent reads only. Instructor names and assignment details stay out
// of Redux, and the next read after delivery always rechecks server access.
export type LoaderScope = { generation: number; userId: string };

type Entry = { promise: Promise<unknown> };
const inflight = new Map<string, Entry>();
let identityEpoch = 0;
let writeEpoch = 0;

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

// Drop both the previous account's data and any identifying error text.
export class SupersededReadError extends Error {
    constructor() {
        super("superseded");
        this.name = "SupersededReadError";
    }
}
export const isSupersededRead = (error: unknown): error is SupersededReadError => error instanceof SupersededReadError;

// A successful write makes subsequent reads start fresh. Existing callers
// can still finish their read unless the account has changed.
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
    // Each screen can edit its own copy of the JSON response.
    return (entry.promise as Promise<T>).then(value => structuredClone(value));
}

// Coverage can change at midnight in Toronto, even within a single request.
export const loadCurrentSession = (scope: LoaderScope, sessionId: string) =>
    sharedRead(sessionReadKey(scope, "current", sessionId, getTorontoDate()), () => sessionsApi.current(sessionId));

export const loadTeamSessions = (scope: LoaderScope, teamId: string) =>
    sharedRead(sessionReadKey(scope, "team-sessions", teamId), () => fetchTeamSessions(teamId));
