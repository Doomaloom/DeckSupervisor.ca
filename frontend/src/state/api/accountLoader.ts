import { registerIdentitySweeper } from "../identityCleanup";

/**
 * The one shared loader for account-scoped reads whose COMPLETE response holds personal data
 * (profile and invitations, team names and locations, member lists with names and emails). Plan F5:
 * "Keep a single shared, account-scoped loader outside Redux where a complete response contains
 * personal data ... Preserve error handling, request deduplication and stale-response protection."
 *
 * What it does: while a read for a key is in flight, a second identical read joins it (one request).
 * Nothing else. It keeps no result after the read settles: the next read sends a new request, exactly
 * as before. It never touches Redux, never logs, never retries and never rewrites an error.
 *
 * Keys are `<userId>|<resource>[|<argument>]`. The user id keeps one account from ever joining
 * another account's read, with or without a store. The id lives only in this module's memory for the
 * life of the request. A real identity change (the F3 registry) empties the map and moves the epoch,
 * so callers can drop an answer that was started under an earlier identity.
 */

type Entry = { promise: Promise<unknown> };

const inFlight = new Map<string, Entry>();
let epoch = 0;
const invalidationListeners = new Set<(resource: string) => void>();

export type SharedReadOptions = {
    /**
     * Start a new request even when one is in flight. Use after a write: a read that began before the
     * write may carry the old state and must not be joined.
     */
    fresh?: boolean;
};

export const sharedKey = (userId: string, resource: string, argument?: string) =>
    argument === undefined ? `${userId}|${resource}` : `${userId}|${resource}|${argument}`;

/** Joins an identical in-flight read or starts one. The same value or the same error reaches every caller. */
export function sharedRead<T>(key: string, load: () => Promise<T>, options: SharedReadOptions = {}): Promise<T> {
    if (!options.fresh) {
        const joined = inFlight.get(key);
        if (joined) return joined.promise as Promise<T>;
    }
    const entry: Entry = { promise: undefined as unknown as Promise<unknown> };
    // The entry is removed BEFORE any caller continues, so a read started from a continuation is a new read.
    const forget = () => {
        if (inFlight.get(key) === entry) inFlight.delete(key);
    };
    let started: Promise<T>;
    try {
        started = load();
    } catch (cause) {
        started = Promise.reject(cause);
    }
    entry.promise = started.then(
        (value) => {
            forget();
            return value;
        },
        (cause) => {
            forget();
            throw cause;
        },
    );
    inFlight.set(key, entry);
    return entry.promise as Promise<T>;
}

/** Moves with every real identity change. A caller that captured it before a read compares it after. */
export const sharedEpoch = () => epoch;

/**
 * A write changed what `resource` of this account holds: reads that are in flight are no longer
 * joinable (they may carry the old state), and every mounted reader of the resource is told to read again.
 */
export function invalidateShared(userId: string, resource: string) {
    const prefix = sharedKey(userId, resource);
    for (const key of [...inFlight.keys()]) {
        if (key === prefix || key.startsWith(`${prefix}|`)) inFlight.delete(key);
    }
    for (const listener of [...invalidationListeners]) {
        try {
            listener(resource);
        } catch {
            // contained: one failing reader must not stop the others
        }
    }
}

export function onSharedInvalidated(listener: (resource: string) => void) {
    invalidationListeners.add(listener);
    return () => void invalidationListeners.delete(listener);
}

/** Test and identity hook: forget every in-flight read and move the epoch. Listeners stay (mounted views own them). */
export function resetSharedReads() {
    inFlight.clear();
    epoch += 1;
}

registerIdentitySweeper(resetSharedReads);

/** For tests: how many reads are in flight right now. */
export const sharedInFlightCount = () => inFlight.size;
