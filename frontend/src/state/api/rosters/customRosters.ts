import { createSelector } from "@reduxjs/toolkit";
import { registerIdentitySweeper } from "../../identityCleanup";
import {
    selectGeneration,
    selectIdentityAndSelectionReady,
    selectSessionSelection,
    type SelectionValue,
} from "../../selectors";
import type { RootState } from "../../types";

export type CustomRosterGate =
    | { readonly ready: false; readonly authenticated: false; readonly generation: number; readonly session: SelectionValue }
    | { readonly ready: true; readonly authenticated: boolean; readonly generation: number; readonly session: SelectionValue };

let identityEpoch = 0;

registerIdentitySweeper(() => {
    identityEpoch += 1;
});

export const currentCustomRosterIdentityEpoch = () => identityEpoch;

/**
 * Gate selector for custom-roster reads when a Redux store is present.
 * Requires `selectIdentityAndSelectionReady`, authenticated status, and reads `selectSessionSelection`
 * (never the raw `selection.sessionId`).
 */
export const selectCustomRosterGate = createSelector(
    [
        selectIdentityAndSelectionReady,
        (state: RootState) => state.auth.status,
        selectGeneration,
        selectSessionSelection,
    ],
    (ready, status, generation, session): CustomRosterGate =>
        ready
            ? { ready: true, authenticated: status === "authenticated", generation, session }
            : { ready: false, authenticated: false, generation, session },
);
