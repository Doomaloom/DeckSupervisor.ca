import { createSelector } from "@reduxjs/toolkit";
import { registerIdentitySweeper } from "../../identityCleanup";
import {
    selectGeneration,
    selectIdentityAndSelectionReady,
    selectSessionSelection,
    type SelectionValue,
} from "../../selectors";
import type { RootState } from "../../types";

// Export data stays in memory. The store only tells us when it is safe to show it.
export type DeviceExportGate =
    | { readonly ready: false; readonly authenticated: false; readonly generation: number; readonly session: SelectionValue }
    | { readonly ready: true; readonly authenticated: boolean; readonly generation: number; readonly session: SelectionValue };

let identityEpoch = 0;
const sweepListeners = new Set<() => void>();

registerIdentitySweeper(() => {
    identityEpoch += 1;
    for (const listener of [...sweepListeners]) {
        try {
            listener();
        } catch {
            // contained: one failing listener must not stop other sweepers
        }
    }
});

export const currentDeviceExportEpoch = () => identityEpoch;

export function onDeviceExportIdentitySweep(listener: () => void): () => void {
    sweepListeners.add(listener);
    return () => void sweepListeners.delete(listener);
}

export const selectDeviceExportGate = createSelector(
    [
        selectIdentityAndSelectionReady,
        (state: RootState) => state.auth.status,
        selectGeneration,
        selectSessionSelection,
    ],
    (ready, status, generation, session): DeviceExportGate =>
        ready
            ? { ready: true, authenticated: status === "authenticated", generation, session }
            : { ready: false, authenticated: false, generation, session },
);
