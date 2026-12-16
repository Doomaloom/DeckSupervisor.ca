/**
 * Shared-planner room polling, kept outside Redux.
 *
 * A full planner snapshot holds participant names, phone numbers, call records and notes. None of it
 * belongs in the store or in the local planner dataset (`cob:<scope>:sessionPlannerDataset`); the hook
 * keeps it in component state only. No RTK Query endpoint exists for planner shares: the only consumers
 * need the whole snapshot, and no ids or flags are used elsewhere.
 *
 * `startRoomPoll` is the single poll loop of one room view: one active request at a time on a 4000 ms
 * cadence (ticks while a poll is in flight are skipped; revised plan line 156).
 */

import { removeStoredItem } from "../../../lib/storage/browserStorage";
import { registerIdentitySweeper } from "../../identityCleanup";

export const ROOM_POLL_INTERVAL_MS = 4000;
export const ROOM_POLL_MAX_BACKOFF_MS = 32000;

export class PlannerRoomRequestError extends Error {
    readonly status: number | undefined;
    readonly isNetworkError: boolean;

    constructor(causeError: unknown, status: number | undefined, isNetworkError: boolean) {
        const message = causeError instanceof Error
            ? causeError.message
            : "Failed to load shared planner.";
        super(message);
        this.name = "PlannerRoomRequestError";
        this.status = status;
        this.isNetworkError = isNetworkError;
    }
}

/**
 * Observes `globalThis.fetch` synchronously across `run()` so callers can distinguish HTTP 429/5xx
 * and network errors from 401/403/404 without altering shared transport helpers.
 */
export async function readWithHttpStatus<T>(run: () => Promise<T>): Promise<T> {
    const g = globalThis as { fetch?: typeof fetch };
    const originalFetch = g.fetch;
    if (typeof originalFetch !== "function") {
        return run();
    }
    let status: number | undefined;
    let isNetworkError = false;
    let observedFetchCall = false;
    const wrappedFetch: typeof fetch = (...args) => {
        observedFetchCall = true;
        try {
            return originalFetch(...args).then(
                (response) => {
                    status = response.status;
                    return response;
                },
                (fetchError) => {
                    isNetworkError = fetchError instanceof Error;
                    throw fetchError;
                },
            );
        } catch (syncError) {
            isNetworkError = syncError instanceof Error;
            throw syncError;
        }
    };
    g.fetch = wrappedFetch;
    let promise: Promise<T>;
    try {
        promise = run();
    } finally {
        if (g.fetch === wrappedFetch) {
            g.fetch = originalFetch;
        }
    }
    try {
        return await promise;
    } catch (error) {
        if (observedFetchCall) {
            throw new PlannerRoomRequestError(error, status, isNetworkError);
        }
        throw error;
    }
}

/**
 * Transient failures (network/fetch rejection, HTTP 429, HTTP 5xx) keep membership and trigger
 * bounded exponential backoff (revised plan line 160).
 */
export function isTransientRoomFailure(error: unknown): boolean {
    if (error instanceof PlannerRoomRequestError) {
        return (
            error.isNetworkError ||
            error.status === 429 ||
            (typeof error.status === "number" &&
                error.status >= 500 &&
                error.status < 600)
        );
    }
    const status = (error as { status?: unknown } | null)?.status;
    if (typeof status === "number") {
        return status === 429 || (status >= 500 && status < 600);
    }
    return false;
}

export function getRoomPollBackoffMs(consecutiveFailures: number): number {
    if (consecutiveFailures <= 0) {
        return ROOM_POLL_INTERVAL_MS;
    }
    return Math.min(
        ROOM_POLL_MAX_BACKOFF_MS,
        ROOM_POLL_INTERVAL_MS * 2 ** consecutiveFailures,
    );
}

export type RoomPollEpoch = {
    isCurrent: () => boolean;
    writeSequence: () => number;
    hasActiveWrites: () => boolean;
    appliedVersion: () => number | null;
    recordAppliedVersion: (version: number | undefined) => void;
};

export type RoomPollHandlers<T> = {
    read: () => Promise<T>;
    /**
     * Version of an answer. An answer at the SAME version as one already applied that belongs to an
     * OLDER request is dropped, because the newer request has already shown fresher participants,
     * last-seen times and host rights at that version.
     */
    versionOf?: (result: T) => number | undefined;
    epoch?: RoomPollEpoch;
    isTransientFailure?: (error: unknown) => boolean;
    onResult: (result: T) => void;
    onFailure: (error: unknown, info: { transient: boolean; retryDelayMs?: number }) => void;
};

export function startRoomPoll<T>({
    read,
    versionOf,
    epoch,
    isTransientFailure,
    onResult,
    onFailure,
}: RoomPollHandlers<T>): () => void {
    let active = true;
    let inFlight = false;
    let consecutiveFailures = 0;
    let timerId: number | null = null;
    let requestSequence = 0;
    let appliedSequence = 0;
    let appliedVersion: number | null = null;

    const scheduleNext = (delayMs: number) => {
        if (!active) {
            return;
        }
        if (timerId !== null) {
            window.clearTimeout(timerId);
        }
        timerId = window.setTimeout(() => {
            timerId = null;
            scheduleNext(ROOM_POLL_INTERVAL_MS);
            void sync();
        }, delayMs);
    };

    const stopTimer = () => {
        active = false;
        if (timerId !== null) {
            window.clearTimeout(timerId);
            timerId = null;
        }
    };

    const sync = async () => {
        if (!active || inFlight) {
            return;
        }
        if (epoch && !epoch.isCurrent()) {
            return;
        }
        inFlight = true;
        requestSequence += 1;
        const sequence = requestSequence;
        const writeSequenceAtStart = epoch ? epoch.writeSequence() : 0;
        const hadActiveWritesAtStart = epoch ? epoch.hasActiveWrites() : false;
        try {
            const result = await read();
            if (!active) {
                return;
            }
            if (epoch && !epoch.isCurrent()) {
                return;
            }
            // Drop any poll that overlapped a mutation (revised plan line 156).
            if (
                epoch &&
                (hadActiveWritesAtStart ||
                    epoch.hasActiveWrites() ||
                    epoch.writeSequence() !== writeSequenceAtStart)
            ) {
                return;
            }
            if (versionOf) {
                const version = versionOf(result);
                if (typeof version === "number") {
                    const currentAppliedVersion = epoch
                        ? epoch.appliedVersion()
                        : appliedVersion;
                    // Drop any lower-version poll in this room generation (revised plan line 157).
                    if (
                        currentAppliedVersion !== null &&
                        version < currentAppliedVersion
                    ) {
                        return;
                    }
                    if (
                        currentAppliedVersion === version &&
                        sequence < appliedSequence
                    ) {
                        return;
                    }
                    appliedVersion = version;
                    appliedSequence = Math.max(appliedSequence, sequence);
                    epoch?.recordAppliedVersion(version);
                }
            }
            consecutiveFailures = 0;
            onResult(result);
        } catch (error) {
            if (!active) {
                return;
            }
            if (epoch && !epoch.isCurrent()) {
                return;
            }
            if (
                epoch &&
                (hadActiveWritesAtStart ||
                    epoch.hasActiveWrites() ||
                    epoch.writeSequence() !== writeSequenceAtStart)
            ) {
                return;
            }
            const transient = isTransientFailure ? isTransientFailure(error) : false;
            if (transient) {
                consecutiveFailures += 1;
                const retryDelayMs = getRoomPollBackoffMs(consecutiveFailures);
                scheduleNext(retryDelayMs);
                onFailure(error, { transient: true, retryDelayMs });
                return;
            }
            stopTimer();
            onFailure(error, { transient: false });
        } finally {
            inFlight = false;
        }
    };
    scheduleNext(ROOM_POLL_INTERVAL_MS);
    void sync();
    return stopTimer;
}

/**
 * Generations. A generation names one (room code, participant) view of the room; entering, leaving,
 * closing, rejoining, a code change and an identity change each start a new one. A completion that
 * captured an older generation (a join, a write, a poll, an error) is stale and must change nothing.
 */
export function createGenerationCounter() {
    let value = 0;
    return {
        next: () => {
            value += 1;
            return value;
        },
        /** Capture the current generation; the returned function tells whether it is still current. */
        capture: () => {
            const captured = value;
            return () => value === captured;
        },
    };
}

type GenerationState = {
    isCurrent: () => boolean;
    writeSequence: number;
    activeWrites: number;
    appliedVersion: number | null;
    writeQueue: Promise<void>;
};

export type SharedWriteOutcome<T> =
    | { applied: true; value: T }
    | { applied: false };

/**
 * Per-room-view generation & write/poll coordinator (revised plan line 156):
 * - Serializes conflicting shared writes within a generation.
 * - Bumps `writeSequence` around every write so overlapping older polls are dropped.
 */
export function createRoomSyncCoordinator() {
    const generations = createGenerationCounter();
    const makeState = (): GenerationState => ({
        isCurrent: generations.capture(),
        writeSequence: 0,
        activeWrites: 0,
        appliedVersion: null,
        writeQueue: Promise.resolve(),
    });
    let state = makeState();

    const epochOf = (target: GenerationState): RoomPollEpoch => ({
        isCurrent: target.isCurrent,
        writeSequence: () => target.writeSequence,
        hasActiveWrites: () => target.activeWrites > 0,
        appliedVersion: () => target.appliedVersion,
        recordAppliedVersion: (version) => {
            if (!target.isCurrent() || typeof version !== "number") {
                return;
            }
            target.appliedVersion = target.appliedVersion === null
                ? version
                : Math.max(target.appliedVersion, version);
        },
    });

    return {
        next: () => {
            const generation = generations.next();
            state = makeState();
            return generation;
        },
        capture: () => state.isCurrent,
        currentEpoch: () => epochOf(state),
        recordAppliedVersion: (version: number | undefined) => {
            if (typeof version !== "number") {
                return;
            }
            state.appliedVersion = state.appliedVersion === null
                ? version
                : Math.max(state.appliedVersion, version);
        },
        runWrite: async <T,>(task: () => Promise<T>): Promise<SharedWriteOutcome<T>> => {
            const target = state;
            if (!target.isCurrent()) {
                return { applied: false };
            }
            const waitFor = target.activeWrites > 0 ? target.writeQueue : null;
            let releaseQueue!: () => void;
            target.writeQueue = new Promise<void>((resolve) => {
                releaseQueue = resolve;
            });
            target.activeWrites += 1;
            target.writeSequence += 1;
            try {
                if (waitFor) {
                    await waitFor;
                    if (!target.isCurrent()) {
                        return { applied: false };
                    }
                }
                const value = await task();
                if (!target.isCurrent()) {
                    return { applied: false };
                }
                return { applied: true, value };
            } catch (error) {
                if (!target.isCurrent()) {
                    return { applied: false };
                }
                throw error;
            } finally {
                target.activeWrites -= 1;
                target.writeSequence += 1;
                releaseQueue();
            }
        },
    };
}

const PARTICIPANT_KEY_PREFIX = "plannerShareParticipant:";

/**
 * Identity epoch. A real identity change (F3 registry) ends every room view: the stored participant ids
 * belong to the previous account and are removed, and mounted hooks reset their room state.
 */
let identityEpoch = 0;
const epochListeners = new Set<() => void>();

export function getRoomIdentityEpoch() {
    return identityEpoch;
}

export function subscribeRoomIdentityEpoch(listener: () => void) {
    epochListeners.add(listener);
    return () => {
        epochListeners.delete(listener);
    };
}

function clearStoredParticipantIds() {
    if (typeof window === "undefined") {
        return;
    }
    try {
        const storage = window.sessionStorage;
        const keys: string[] = [];
        for (let index = 0; index < storage.length; index += 1) {
            const key = storage.key(index);
            if (key?.startsWith(PARTICIPANT_KEY_PREFIX)) {
                keys.push(key);
            }
        }
        keys.forEach((key) => removeStoredItem(key));
    } catch {
        // storage unavailable or not enumerable: nothing to clear
    }
}

registerIdentitySweeper(() => {
    identityEpoch += 1;
    clearStoredParticipantIds();
    for (const listener of epochListeners) {
        listener();
    }
});
