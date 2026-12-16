import { useCallback, useContext, useRef, useSyncExternalStore } from "react";
import { ReactReduxContext } from "react-redux";
import { selectGeneration, selectIdentityAndSelectionReady, selectSelection, selectSessionSelection } from "../../selectors";
import { getCurrentSession } from "../../../lib/auth/authClient";
import type { RootState } from "../../types";
import type { LoaderScope } from "./sessionsLoader";

const NO_SUBSCRIBE = () => () => {};

/** What a session reader needs from the store. Without a Provider (standalone fixtures) it reports `ready: false` and generation 0. */
export type SessionStoreView = {
    generation: number;
    /** `selectIdentityAndSelectionReady`: the only gate. Never read the selection without it. */
    ready: boolean;
    /** The session channel: "selected" with an id, or none/unrepresentable (the caller then falls back to the facade). */
    session: { kind: "none" | "unrepresentable" } | { kind: "selected"; id: string };
    /** Monotone: one step per session or scope event, a same-id reselection included. The refresh trigger. */
    revision: number;
};

const read = (state: RootState): [number, boolean, string, number] => {
    const session = selectSessionSelection(state);
    return [
        selectGeneration(state),
        selectIdentityAndSelectionReady(state),
        session.kind === "selected" ? `s:${session.id}` : session.kind,
        selectSelection(state).revisions.session + selectSelection(state).revisions.scope,
    ];
};

/** Reads the store optionally (no throw without a Provider) and re-renders only when generation, readiness, the session channel or its revision change. */
export function useSessionStoreView(): SessionStoreView {
    const store = useContext(ReactReduxContext)?.store;
    const snapshot = useSyncExternalStore(
        store ? store.subscribe : NO_SUBSCRIBE,
        () => (store ? JSON.stringify(read(store.getState() as RootState)) : ""),
    );
    if (!snapshot) return { generation: 0, ready: false, session: { kind: "none" }, revision: 0 };
    const [generation, ready, channel, revision] = JSON.parse(snapshot) as [number, boolean, string, number];
    return {
        generation,
        ready,
        session: channel.startsWith("s:") ? { kind: "selected", id: channel.slice(2) } : { kind: channel as "none" | "unrepresentable" },
        revision,
    };
}

/**
 * The scope of a read, taken when the read STARTS: the identity generation now (0 without a store) and the user id the
 * caller has (empty where the caller has none; the generation already separates accounts). Returns a stable getter so
 * an effect can call it without listing the generation as a dependency: an identity change alone must never start a
 * read (the auth context catches up a moment later and its own change does).
 */
export function useSessionLoaderScope(userId = ""): () => LoaderScope {
    const { generation } = useSessionStoreView();
    const current = useRef<LoaderScope>({ generation, userId });
    current.current = { generation, userId };
    return useCallback(() => ({ generation: current.current.generation, userId: clientUserId() || current.current.userId }), []);
}

/** The signed-in user's id as the auth client holds it right now (the same account the cookie belongs to); "" for a guest or when unavailable. */
function clientUserId(): string {
    try {
        return getCurrentSession()?.user?.id ?? "";
    } catch {
        return "";
    }
}

/** The identity generation, for an effect that must re-run for a new identity (and for nothing else). */
export function useSessionGeneration(): number {
    return useSessionStoreView().generation;
}
