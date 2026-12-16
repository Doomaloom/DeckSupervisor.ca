import { createSelector } from "@reduxjs/toolkit";
import { fetchDeviceLessonPlans } from "../../../lib/serverApi";
import { registerIdentitySweeper } from "../../identityCleanup";
import {
    selectGeneration,
    selectIdentityAndSelectionReady,
    selectSessionSelection,
    type SelectionValue,
} from "../../selectors";
import type { RootState } from "../../types";
import { sharedKey, sharedRead } from "../accounts/accountLoader";

/**
 * Device Export read loader and store gate (plan F5 resource 5).
 *
 * Classification: NOTHING of Device Export goes into Redux. `GET /api/sessions/:id/device-lesson-plans`
 * returns instructor names and free-text lesson plan rows; `device-shares` requests and responses carry
 * swimmer names, instructor names, six-digit share codes, `hostToken`s, and export packages; the local
 * export registry holds swimmer names and SHA-256 identity signatures.
 *
 * All reads stay outside Redux (using `accountLoader.ts` for concurrent deduplication + `identityCleanup`
 * to drop superseded answers across identity changes).
 */

export type DeviceExportScope = {
    generation: number;
    userId: string;
};

export type DeviceExportGate =
    | { readonly ready: false; readonly authenticated: false; readonly generation: number; readonly session: SelectionValue }
    | { readonly ready: true; readonly authenticated: boolean; readonly generation: number; readonly session: SelectionValue };

export class SupersededDeviceExportError extends Error {
    constructor() {
        super("superseded");
        this.name = "SupersededDeviceExportError";
    }
}

export const isSupersededDeviceExport = (error: unknown): error is SupersededDeviceExportError =>
    error instanceof SupersededDeviceExportError;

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

const copyPlans = <T,>(value: T): T => {
    try {
        return structuredClone(value);
    } catch {
        return value;
    }
};

export function deviceLessonPlansKey(scope: DeviceExportScope, sessionId: string): string {
    return sharedKey(
        scope.userId.toLowerCase(),
        "device-lesson-plans",
        `${scope.generation}|${sessionId.toLowerCase()}`,
    );
}

/** Loads `device-lesson-plans` via the shared loader outside Redux and suppresses superseded answers. */
export async function loadDeviceLessonPlans(
    scope: DeviceExportScope,
    sessionId: string,
    signal?: AbortSignal,
) {
    const key = deviceLessonPlansKey(scope, sessionId);
    const startedIn = identityEpoch;
    try {
        const result = await sharedRead(
            key,
            () => (signal ? fetchDeviceLessonPlans(sessionId, signal) : fetchDeviceLessonPlans(sessionId)),
        );
        if (signal?.aborted || startedIn !== identityEpoch) {
            throw new SupersededDeviceExportError();
        }
        return copyPlans(result);
    } catch (error) {
        if (error instanceof SupersededDeviceExportError) {
            throw error;
        }
        if (signal?.aborted || startedIn !== identityEpoch) {
            throw new SupersededDeviceExportError();
        }
        throw error;
    }
}

/**
 * Gate selector for Device Export when a Redux store is present.
 * Requires `selectIdentityAndSelectionReady` and reads `selectSessionSelection`
 * (never raw `selection.sessionId`).
 */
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
