import { useCallback, useContext, useMemo, useSyncExternalStore } from "react";
import { ReactReduxContext } from "react-redux";
import type { InstructorClass, InstructorSession } from "../../../lib/serverApi";
import { fetchInstructorClasses, fetchInstructorSessions } from "../../../lib/serverApi";
import { loadInstructorClasses, StaleInstructorRead } from "../../../state/api/instructorClasses";
import {
    instructorSessionsApi,
    instructorSessionsFailureText,
    retainInstructorSessionsFailureText,
    selectInstructorSessionsArg,
} from "../../../state/api/instructorSessions";
import type { RootState } from "../../../state/types";
import type { AppStore } from "../../../app/store";

/** A read that no longer matters (the identity moved on, or the view is gone). The provider ignores it. */
export const isIgnorableRead = (cause: unknown) => cause instanceof StaleInstructorRead || (cause as { ignorable?: boolean } | null)?.ignorable === true;

export type InstructorReads = {
    /** Changes whenever the reads must start over (the identity generation, or the store becoming ready). "wait": not allowed to read yet. */
    key: string;
    sessions: () => { promise: Promise<InstructorSession[]>; release: () => void };
    classes: (sessionId: string) => Promise<InstructorClass[]>;
};

const NO_STORE = "no-store";
const WAIT = "wait";
const noSubscribe = () => () => {};

/**
 * The provider's two reads. Where the application store exists (always, in the running app) they go through
 * the instructor session endpoint (`state/api/instructorSessions.ts`) and the shared classes loader
 * (`state/api/instructorClasses.ts`), keyed by the identity generation, and wait until identity and selections
 * are resolved and the user is signed in. Where there is no store at all (a bare render with no Redux
 * provider, which is how the older tests mount the provider) they are the original direct calls. The
 * instructor's selected session is NOT in the store (`instructor-session:<userId>`); it stays with the provider.
 */
export function useInstructorReads(): InstructorReads {
    const store = (useContext(ReactReduxContext)?.store ?? null) as AppStore | null;
    const snapshot = useSyncExternalStore(
        store ? store.subscribe : noSubscribe,
        () => {
            if (!store) return NO_STORE;
            const arg = selectInstructorSessionsArg(store.getState() as RootState);
            return arg ? String(arg.generation) : WAIT;
        },
    );
    const sessions = useCallback(() => {
        if (snapshot === NO_STORE || !store) {
            return { promise: fetchInstructorSessions().then((r) => r.sessions), release: () => {} };
        }
        const arg = { generation: Number(snapshot) };
        const release = retainInstructorSessionsFailureText(arg);
        const subscription = store.dispatch(instructorSessionsApi.endpoints.instructorSessionList.initiate(arg, { forceRefetch: true, subscribe: true }));
        const promise = subscription.unwrap().catch((cause: unknown) => {
            const code = (cause as { code?: string } | null)?.code;
            if (code === "aborted" || code === "stale") throw ignorable();
            if (code === "request_failed") {
                const text = instructorSessionsFailureText(arg);
                throw new Error(typeof text === "string" ? text : "Unable to load sessions");
            }
            throw new Error("Unable to load sessions");
        });
        return {
            promise,
            release: () => {
                subscription.unsubscribe();
                release();
            },
        };
    }, [snapshot, store]);
    const classes = useCallback(
        (sessionId: string): Promise<InstructorClass[]> => {
            if (snapshot === NO_STORE) return fetchInstructorClasses(sessionId).then((r) => r.classes);
            return loadInstructorClasses(Number(snapshot), sessionId).then((r) => r.classes);
        },
        [snapshot],
    );
    return useMemo(() => ({ key: snapshot, sessions, classes }), [snapshot, sessions, classes]);
}

const ignorable = () => Object.assign(new Error("ignored read"), { ignorable: true });
