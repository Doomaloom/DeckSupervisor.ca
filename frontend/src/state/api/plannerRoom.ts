/**
 * Shared-planner room polling, kept outside Redux.
 *
 * A full planner snapshot holds participant names, phone numbers, call records and notes. None of it
 * belongs in the store or in the local planner dataset (`cob:<scope>:sessionPlannerDataset`); the hook
 * keeps it in component state only. No RTK Query endpoint exists for planner shares: the only consumers
 * need the whole snapshot, and no ids or flags are used elsewhere.
 *
 * `startRoomPoll` is the single poll loop of one room view: one request at once on mount and then one on
 * every interval tick (today with no guard against overlap). It is moved out of the hook unchanged.
 */

import { removeStoredItem } from "../../lib/storage/browserStorage";
import { registerIdentitySweeper } from "../identityCleanup";

export const ROOM_POLL_INTERVAL_MS = 4000;

export type RoomPollHandlers<T> = {
    read: () => Promise<T>;
    /**
     * Version of an answer. Polls overlap (no in-flight guard): an answer at the SAME version as one already
     * applied that belongs to an OLDER request is dropped, because the newer request has already shown
     * fresher participants, last-seen times and host rights at that version.
     */
    versionOf?: (result: T) => number | undefined;
    onResult: (result: T) => void;
    onFailure: (error: unknown) => void;
};

export function startRoomPoll<T>({ read, versionOf, onResult, onFailure }: RoomPollHandlers<T>): () => void {
    let active = true;
    let requestSequence = 0;
    let appliedSequence = 0;
    let appliedVersion: number | null = null;
    const sync = async () => {
        requestSequence += 1;
        const sequence = requestSequence;
        try {
            const result = await read();
            if (!active) {
                return;
            }
            if (versionOf) {
                const version = versionOf(result);
                if (typeof version === "number") {
                    if (appliedVersion === version && sequence < appliedSequence) {
                        return;
                    }
                    appliedVersion = version;
                    appliedSequence = Math.max(appliedSequence, sequence);
                }
            }
            onResult(result);
        } catch (error) {
            if (!active) {
                return;
            }
            onFailure(error);
        }
    };
    void sync();
    const intervalId = window.setInterval(() => {
        void sync();
    }, ROOM_POLL_INTERVAL_MS);
    return () => {
        active = false;
        window.clearInterval(intervalId);
    };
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
