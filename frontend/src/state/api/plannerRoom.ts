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

export const ROOM_POLL_INTERVAL_MS = 4000;

export type RoomPollHandlers<T> = {
    read: () => Promise<T>;
    onResult: (result: T) => void;
    onFailure: (error: unknown) => void;
};

export function startRoomPoll<T>({ read, onResult, onFailure }: RoomPollHandlers<T>): () => void {
    let active = true;
    const sync = async () => {
        try {
            const result = await read();
            if (!active) {
                return;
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
