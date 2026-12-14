import type { UnknownAction } from "@reduxjs/toolkit";
import {
    getCurrentSession,
    onAuthSessionChanged,
} from "../../lib/auth/authClient";
import { getSelectedDay } from "../../lib/storage/storage";
import {
    getCurrentSessionId,
    onCurrentSessionChanged,
} from "../../lib/storage/sessionStorage";
import { getStorageScope, onStorageScopeChanged } from "../../lib/storage/storageScope";
import {
    getCurrentTeamId,
    onCurrentTeamChanged,
} from "../../lib/storage/teamStorage";
import {
    getCurrentTermKey,
    onCurrentTermChanged,
} from "../../lib/storage/termStorage";
import { authResolved, identityChanged } from "../actions";
import { instructorDraftDirtyChanged } from "../slices/dirtySlice";
import {
    scopeSelectionsLoaded,
    sessionSelected,
    teamSelected,
    termSelected,
} from "../slices/selectionSlice";
import type { RootState } from "../types";

/** What the bridge needs from the store. Both `dispatch` and `getState` are only called, never subscribed. */
export type BridgeStore = {
    dispatch: (action: UnknownAction) => unknown;
    getState: () => RootState;
};

type Unsubscribe = () => void;

/**
 * The browser-side sources the bridge listens to, injectable so tests can count subscriptions.
 * Every `on*` returns its unsubscribe function. All reads are read-only: the bridge has no
 * writer. Redux never writes back into storage, events or the auth client.
 */
export type BridgeSources = {
    currentAuthUserId: () => string | null;
    onAuthUserChanged: (listener: (userId: string | null) => void) => Unsubscribe;
    onScopeChanged: (listener: () => void) => Unsubscribe;
    onSessionChanged: (listener: (id: string) => void) => Unsubscribe;
    onTeamChanged: (listener: (id: string) => void) => Unsubscribe;
    onTermChanged: (listener: (key: string) => void) => Unsubscribe;
    onInstructorDraft: (listener: (dirty: boolean) => void) => Unsubscribe;
    /** The storage scope in force ("guest" or the user id). Used to tell whether a restart may read selections. */
    currentScope: () => string;
    readSelections: () => {
        sessionId: string;
        teamId: string;
        termKey: string;
        day: string;
    };
};

export const browserBridgeSources: BridgeSources = {
    currentAuthUserId: () => getCurrentSession()?.user.id ?? null,
    onAuthUserChanged: (listener) =>
        onAuthSessionChanged((session) => listener(session?.user.id ?? null)),
    onScopeChanged: (listener) => onStorageScopeChanged(() => listener()),
    onSessionChanged: onCurrentSessionChanged,
    onTeamChanged: onCurrentTeamChanged,
    onTermChanged: onCurrentTermChanged,
    onInstructorDraft: (listener) => {
        if (typeof window === "undefined") return () => {};
        const handler = (event: Event) =>
            listener((event as CustomEvent<unknown>).detail === true);
        window.addEventListener("instructor-draft", handler);
        return () => window.removeEventListener("instructor-draft", handler);
    },
    currentScope: getStorageScope,
    readSelections: () => ({
        sessionId: getCurrentSessionId(),
        teamId: getCurrentTeamId(),
        termKey: getCurrentTermKey(),
        day: getSelectedDay(),
    }),
};

export type BridgeHandle = {
    stop: () => void;
    /** Events ignored because they arrived while the bridge itself was dispatching. Must stay 0. */
    suppressedReentrantEvents: () => number;
    /** Callbacks that threw and were contained. Debug counter only: nothing about the error is kept or printed. */
    containedFaults: () => number;
};

type Entry = { owners: number; stop: () => void; suppressed: () => number; faults: () => number };
const active = new WeakMap<object, Entry>();
/** The last user id a bridge saw for a store (null: guest). Kept here, outside the store, so a restart can compare. */
const lastSeenUser = new WeakMap<object, string | null>();

const noopHandle = (): BridgeHandle => ({
    stop: () => {},
    suppressedReentrantEvents: () => 0,
    containedFaults: () => 0,
});

/**
 * Starts the one-way mirror from the existing setters' events into the store.
 *
 * - Isolation: nothing the bridge does may break its host. Every listener, every start-up read and
 *   every dispatch is wrapped; a throw is counted (`containedFaults`) and otherwise ignored: no
 *   error text, no value, no console output, and the store stays as it was. A throwing listener
 *   therefore cannot abort `authClient`'s notify loop or a layout effect.
 * - One bridge per store: starting again for the same store shares the running one (reference
 *   counted); the listeners are removed when the last owner stops. React StrictMode's
 *   mount, unmount, mount therefore ends with exactly one set of listeners.
 * - The identity (user id) is held outside the store. A change of that id, including guest to
 *   account and back, dispatches `identityChanged` once. The first answer dispatches
 *   `authResolved`. A refresh for the same user dispatches nothing.
 * - Restart: the last seen user id of that store is compared with the client's current one. Any
 *   difference (A to B, A to guest to B while stopped) is one identity change. Selections are
 *   re-read only when the storage scope already matches the new identity; otherwise the scope
 *   event that follows loads them.
 * - The bridge never writes: no storage setter, no event, no auth call.
 * - Selections are re-read from storage on every scope event.
 */
export function startStoreBridge(
    store: BridgeStore,
    sources: BridgeSources = browserBridgeSources,
): BridgeHandle {
    try {
        return start(store, sources);
    } catch {
        return noopHandle();
    }
}

function start(store: BridgeStore, sources: BridgeSources): BridgeHandle {
    const existing = active.get(store);
    if (existing) {
        existing.owners += 1;
        return makeHandle(store, existing);
    }

    let dispatching = false;
    let suppressed = 0;
    let faults = 0;
    const contain = (fn: () => void) => {
        try {
            fn();
        } catch {
            faults += 1;
        }
    };
    const emit = (action: UnknownAction) => {
        if (dispatching) {
            suppressed += 1;
            return;
        }
        dispatching = true;
        try {
            store.dispatch(action);
        } catch {
            faults += 1;
        } finally {
            dispatching = false;
        }
    };
    const guarded = <A extends unknown[]>(fn: (...args: A) => void) =>
    (...args: A) => {
        if (dispatching) {
            suppressed += 1;
            return;
        }
        contain(() => fn(...args));
    };

    // undefined: no answer yet. null: guest. string: the signed-in user's id (kept out of the store).
    let identity: string | null | undefined;
    const applyAuth = (userId: string | null) => {
        const status = userId ? "authenticated" : "guest";
        if (identity === undefined) {
            identity = userId;
            lastSeenUser.set(store, userId);
            emit(authResolved(status));
            return;
        }
        if (identity === userId) return;
        identity = userId;
        lastSeenUser.set(store, userId);
        emit(identityChanged(status));
    };

    const loadSelections = () =>
        emit(scopeSelectionsLoaded(sources.readSelections()));

    const unsubscribers: Array<() => void> = [];
    const subscribe = (register: () => () => void) =>
        contain(() => {
            unsubscribers.push(register());
        });
    subscribe(() => sources.onAuthUserChanged(guarded(applyAuth)));
    subscribe(() => sources.onScopeChanged(guarded(loadSelections)));
    subscribe(() => sources.onSessionChanged(guarded((id: string) => emit(sessionSelected(id)))));
    subscribe(() => sources.onTeamChanged(guarded((id: string) => emit(teamSelected(id)))));
    subscribe(() => sources.onTermChanged(guarded((key: string) => emit(termSelected(key)))));
    subscribe(() =>
        sources.onInstructorDraft(guarded((dirty: boolean) => emit(instructorDraftDirtyChanged(dirty))))
    );

    // Catch up with what already happened before the bridge started. A restart on a store that an
    // earlier run already filled (React StrictMode, remount) must not repeat what the store knows.
    contain(() => {
        const initialUser = sources.currentAuthUserId();
        const known = store.getState().auth.status;
        const seen = lastSeenUser.get(store);
        let changed = false;
        if (known === "unresolved") {
            if (initialUser) applyAuth(initialUser);
        } else {
            identity = initialUser;
            lastSeenUser.set(store, initialUser);
            const differs = seen === undefined
                ? (known === "authenticated") !== Boolean(initialUser)
                : seen !== initialUser;
            if (differs) {
                changed = true;
                emit(identityChanged(initialUser ? "authenticated" : "guest"));
            }
        }
        // After an identity change the selections are blank: read them only if the scope already
        // belongs to the new identity, otherwise the scope event that follows does it.
        if (changed && sources.currentScope() !== (initialUser ?? "guest")) return;
        const action = scopeSelectionsLoaded(sources.readSelections());
        const p = action.payload;
        const mirrored = store.getState().selection;
        if (
            mirrored.status !== "loaded" ||
            mirrored.sessionId !== p.sessionId ||
            mirrored.teamId !== p.teamId ||
            mirrored.termKey !== p.termKey ||
            mirrored.day !== p.day ||
            mirrored.unrepresentable.session !== p.unrepresentable.session ||
            mirrored.unrepresentable.team !== p.unrepresentable.team ||
            mirrored.unrepresentable.term !== p.unrepresentable.term ||
            mirrored.unrepresentable.day !== p.unrepresentable.day
        ) {
            emit(action);
        }
    });

    const entry: Entry = {
        owners: 1,
        suppressed: () => suppressed,
        faults: () => faults,
        stop: () => {
            for (const unsubscribe of unsubscribers) contain(unsubscribe);
        },
    };
    active.set(store, entry);
    return makeHandle(store, entry);
}

function makeHandle(store: object, entry: Entry): BridgeHandle {
    let stopped = false;
    return {
        suppressedReentrantEvents: entry.suppressed,
        containedFaults: entry.faults,
        stop: () => {
            if (stopped) return;
            stopped = true;
            entry.owners -= 1;
            if (entry.owners === 0) {
                try {
                    entry.stop();
                } catch {
                    // contained
                }
                active.delete(store);
            }
        },
    };
}
