import { useContext, useEffect } from "react";
import { ReactReduxContext } from "react-redux";
import { capabilitiesChanged } from "../slices/authSlice";

/**
 * The capability flags and where they come from.
 *
 * `auth.capabilities.{instructor,supervisor}` in the store (F3) had no source: the flags derive from
 * the profile, which must not enter the store. The derivation below is the one `AuthContext` has always
 * used for `workflowCapabilities` (and the server's `workflow_capabilities` agrees): both workspaces
 * are open to a signed-in user whose profile is loaded and whose account type is `part_time` or
 * `full_time`. Nothing else is derived, so no new rule exists.
 */
export type WorkflowCapabilities = { instructor: boolean; supervisor: boolean };

export function deriveWorkflowCapabilities(
    user: unknown,
    profile: { account_type?: string } | null | undefined,
): WorkflowCapabilities {
    const open = Boolean(
        user && profile && ["part_time", "full_time"].includes(profile.account_type ?? ""),
    );
    return { instructor: open, supervisor: open };
}

/**
 * Mirrors the two booleans into the store (and nothing else: no profile, no id, no email).
 * - Never dispatched while the store is not `authenticated` (the reducer would force false anyway,
 *   and a retry on every store change would loop). The hook re-checks on each store change, so an
 *   answer that arrives before the auth status does is applied as soon as the status is known.
 * - Flags belong to the identity (generation) that was current when they were derived. After a real
 *   identity change the hook does NOT re-apply them: the store has just cleared them, and the provider
 *   still holds the previous account's profile for a moment. The flags are applied again only when the
 *   provider derives new ones (it empties the profile first, then loads the next account's).
 * - Cleared on identity change by the reducer. Without a Provider (isolated tests of `AuthProvider`)
 *   it does nothing. A failing dispatch is contained.
 */
export function useCapabilitySync(flags: WorkflowCapabilities) {
    const context = useContext(ReactReduxContext);
    const store = context?.store;
    const { instructor, supervisor } = flags;
    useEffect(() => {
        if (!store) return;
        const generation = (store.getState() as { auth: { generation: number } }).auth.generation;
        const sync = () => {
            try {
                const state = store.getState() as {
                    auth: { status: string; generation: number; capabilities: WorkflowCapabilities };
                };
                if (state.auth.status !== "authenticated") return;
                if (state.auth.generation !== generation) return;
                const held = state.auth.capabilities;
                if (held.instructor === instructor && held.supervisor === supervisor) return;
                store.dispatch(capabilitiesChanged({ instructor, supervisor }));
            } catch {
                // contained: capability mirroring never breaks the provider
            }
        };
        sync();
        return store.subscribe(sync);
    }, [store, instructor, supervisor]);
}
