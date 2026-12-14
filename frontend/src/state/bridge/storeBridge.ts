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
import { onStorageScopeChanged } from "../../lib/storage/storageScope";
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
};

type Entry = { owners: number; stop: () => void; suppressed: () => number };
const active = new WeakMap<object, Entry>();

/**
 * Starts the one-way mirror from the existing setters' events into the store.
 *
 * - One bridge per store: starting again for the same store shares the running one (reference
 *   counted); the listeners are removed when the last owner stops. React StrictMode's
 *   mount, unmount, mount therefore ends with exactly one set of listeners.
 * - The identity (user id) is held in a closure, never in the store. A change of that id,
 *   including guest to account and back, dispatches `identityChanged` once. The first answer
 *   dispatches `authResolved`. A refresh for the same user dispatches nothing.
 * - Starting on a store an earlier run already filled (StrictMode remount) dispatches only what
 *   differs from what the store holds. A user change while the bridge was stopped is not detectable
 *   beyond guest versus account.
 * - Selections are re-read from storage on every scope event. The mirrored events carry their
 *   value in the event detail, which is mirrored as is.
 */
export function startStoreBridge(
    store: BridgeStore,
    sources: BridgeSources = browserBridgeSources,
): BridgeHandle {
    const existing = active.get(store);
    if (existing) {
        existing.owners += 1;
        return makeHandle(store, existing);
    }

    let dispatching = false;
    let suppressed = 0;
    const emit = (action: UnknownAction) => {
        if (dispatching) {
            suppressed += 1;
            return;
        }
        dispatching = true;
        try {
            store.dispatch(action);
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
        fn(...args);
    };

    // undefined: no answer yet. null: guest. string: the signed-in user's id (kept out of the store).
    let identity: string | null | undefined;
    const applyAuth = (userId: string | null) => {
        const status = userId ? "authenticated" : "guest";
        if (identity === undefined) {
            identity = userId;
            emit(authResolved(status));
            return;
        }
        if (identity === userId) return;
        identity = userId;
        emit(identityChanged(status));
    };

    const loadSelections = () =>
        emit(scopeSelectionsLoaded(sources.readSelections()));

    const unsubscribers = [
        sources.onAuthUserChanged(guarded(applyAuth)),
        sources.onScopeChanged(guarded(loadSelections)),
        sources.onSessionChanged(guarded((id: string) => emit(sessionSelected(id)))),
        sources.onTeamChanged(guarded((id: string) => emit(teamSelected(id)))),
        sources.onTermChanged(guarded((key: string) => emit(termSelected(key)))),
        sources.onInstructorDraft(
            guarded((dirty: boolean) => emit(instructorDraftDirtyChanged(dirty))),
        ),
    ];

    // Catch up with what already happened before the bridge started. A restart on a store that an
    // earlier run already filled (React StrictMode, remount) must not repeat what the store knows.
    const initialUser = sources.currentAuthUserId();
    const known = store.getState().auth.status;
    if (known === "unresolved") {
        if (initialUser) applyAuth(initialUser);
    } else {
        identity = initialUser;
        if ((known === "authenticated") !== Boolean(initialUser)) {
            emit(identityChanged(initialUser ? "authenticated" : "guest"));
        }
    }
    const current = sources.readSelections();
    const mirrored = store.getState().selection;
    if (
        mirrored.status !== "loaded" ||
        mirrored.sessionId !== current.sessionId ||
        mirrored.teamId !== current.teamId ||
        mirrored.termKey !== current.termKey ||
        mirrored.day !== current.day
    ) {
        emit(scopeSelectionsLoaded(current));
    }

    const entry: Entry = {
        owners: 1,
        suppressed: () => suppressed,
        stop: () => {
            for (const unsubscribe of unsubscribers) unsubscribe();
        },
    };
    active.set(store, entry);
    return makeHandle(store, entry);
}

function makeHandle(store: object, entry: Entry): BridgeHandle {
    let stopped = false;
    return {
        suppressedReentrantEvents: entry.suppressed,
        stop: () => {
            if (stopped) return;
            stopped = true;
            entry.owners -= 1;
            if (entry.owners === 0) {
                entry.stop();
                active.delete(store);
            }
        },
    };
}
