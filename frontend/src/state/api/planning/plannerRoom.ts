// Room snapshots contain participant contact data. Only the mounted planner holds them.
// This coordinator orders requests and never stores a roster or call record.
import { isTransportFailure } from "../../../lib/http/request";
import { removeStoredItem } from "../../../lib/storage/browserStorage";
import { registerIdentitySweeper } from "../../identityCleanup";

const ROOM_POLL_INTERVAL_MS = 4000;
const ROOM_POLL_MAX_BACKOFF_MS = 32000;

function isTransientRoomFailure(error: unknown): boolean {
    if (isTransportFailure(error)) return true;
    const status = (error as { status?: unknown } | null)?.status;
    if (typeof status === "number") {
        return status === 429 || (status >= 500 && status < 600);
    }
    return false;
}

function getRoomPollBackoffMs(consecutiveFailures: number): number {
    if (consecutiveFailures <= 0) {
        return ROOM_POLL_INTERVAL_MS;
    }
    return Math.min(
        ROOM_POLL_MAX_BACKOFF_MS,
        ROOM_POLL_INTERVAL_MS * 2 ** consecutiveFailures,
    );
}

type GenerationState = {
    readSequence: number;
    writeSequence: number;
    activeWrites: number;
    confirmedWriteVersion: number;
    writeQueue: Promise<void>;
};

function newGeneration(): GenerationState {
    return {
        readSequence: 0,
        writeSequence: 0,
        activeWrites: 0,
        confirmedWriteVersion: 0,
        writeQueue: Promise.resolve(),
    };
}

// Each change of room, participant or account retires the whole queue. In-flight requests
// can finish, but their results and errors belong to the retired view.
export function createRoomSyncCoordinator() {
    let current = newGeneration();

    return {
        next() {
            current = newGeneration();
        },
        capture() {
            const target = current;
            return () => current === target;
        },
        captureRead() {
            const target = current;
            const sequence = ++target.readSequence;
            const writes = target.writeSequence;
            const startedDuringWrite = target.activeWrites > 0;
            // Manual sync and automatic polls share an ordering. At equal versions the newest
            // request can have fresher membership, and edits must invalidate overlapping reads.
            return () => current === target && sequence === target.readSequence &&
                !startedDuringWrite && target.activeWrites === 0 && writes === target.writeSequence;
        },
        async runWrite<T extends { version: number }>(
            task: (version: number) => Promise<T>,
            renderVersion: number,
        ): Promise<T | null> {
            const target = current;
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
                    if (target !== current) return null;
                }
                // Only our own confirmed edits may advance a queued intent past its render.
                const result = await task(Math.max(renderVersion, target.confirmedWriteVersion));
                if (target !== current) return null;
                target.confirmedWriteVersion = result.version;
                return result;
            } catch (error) {
                if (target !== current) return null;
                throw error;
            } finally {
                target.activeWrites -= 1;
                releaseQueue();
            }
        },
    };
}

type RoomPollHandlers<T> = {
    coordinator: ReturnType<typeof createRoomSyncCoordinator>;
    read: () => Promise<T>;
    onResult: (result: T) => void;
    onFailure: (error: unknown, transient: boolean) => void;
};

export function startRoomPoll<T>({
    coordinator,
    read,
    onResult,
    onFailure,
}: RoomPollHandlers<T>): () => void {
    const isCurrent = coordinator.capture();
    let active = true;
    let inFlight = false;
    let consecutiveFailures = 0;
    let timerId: number | null = null;

    const stop = () => {
        active = false;
        if (timerId !== null) window.clearTimeout(timerId);
    };

    const scheduleNext = (delayMs: number) => {
        if (timerId !== null) window.clearTimeout(timerId);
        timerId = window.setTimeout(() => {
            if (!active || !isCurrent()) return;
            // Keep the four-second cadence even if a slow response makes us skip a tick.
            scheduleNext(ROOM_POLL_INTERVAL_MS);
            void sync();
        }, delayMs);
    };

    const sync = async () => {
        if (inFlight) return;
        inFlight = true;
        const canApply = coordinator.captureRead();
        try {
            const result = await read();
            if (!active || !canApply()) return;
            onResult(result);
            consecutiveFailures = 0;
        } catch (error) {
            if (!active || !canApply()) return;
            const transient = isTransientRoomFailure(error);
            if (transient) {
                scheduleNext(getRoomPollBackoffMs(++consecutiveFailures));
            } else {
                stop();
            }
            onFailure(error, transient);
        } finally {
            inFlight = false;
        }
    };
    scheduleNext(ROOM_POLL_INTERVAL_MS);
    void sync();
    return stop;
}

const PARTICIPANT_KEY_PREFIX = "plannerShareParticipant:";

// The identity sweeper clears memberships for every room, including rooms with no mounted view.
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
