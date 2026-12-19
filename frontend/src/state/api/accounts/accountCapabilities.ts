import { useContext, useEffect } from "react";
import { ReactReduxContext } from "react-redux";
import { capabilitiesChanged } from "../../slices/authSlice";

import type { AccountCapabilities } from "../../../lib/serverApi";

// Screen visibility only. Each server operation still checks current grants.
export const SWIMMING = "00000000-0000-0000-0000-000000005001";
export function canCreateCsvSession(caps?: AccountCapabilities): boolean {
    return caps?.emailConfirmed === true;
}

export function managesSwimming(caps?: AccountCapabilities) {
    return caps?.emailConfirmed === true && Array.isArray(caps.roles) &&
        caps.roles.some(r => r?.role === "programmer" && r.programId === SWIMMING &&
            Array.isArray(r.scopes) && r.scopes.length > 0);
}

export function canManageStaff(caps?: AccountCapabilities) {
    return managesSwimming(caps) || (caps?.emailConfirmed === true && Array.isArray(caps.roles) &&
        caps.roles.some(r => r?.role === "central_admin" && r.programId === null));
}

export type WorkflowCapabilities = { instructor: boolean; supervisor: boolean };

export function deriveWorkflowCapabilities(
    user: { id: string } | null,
    profile: { account_type?: string; id?: string } | null | undefined,
    caps?: AccountCapabilities,
): WorkflowCapabilities {
    if (caps !== undefined) {
        if (!user || !profile || caps?.accountId !== user.id || profile.id !== user.id ||
            caps.emailConfirmed !== true || !Array.isArray(caps.roles) || !Array.isArray(caps.designations)) {
            return { instructor: false, supervisor: false };
        }
        return {
            instructor: caps.roles.some(r => r?.role === "instructor" && r.programId === null),
            supervisor: caps.designations.some(d => d?.programId === SWIMMING) ||
                managesSwimming(caps),
        };
    }
    // The compatibility service only supplies employment type.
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
