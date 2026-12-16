import { createSelector } from "@reduxjs/toolkit";
import { resolveCustomRosters } from "../../../lib/api/rosters/customRosters";
import type { CustomRoster, Student } from "../../../types/app";
import { registerIdentitySweeper } from "../../identityCleanup";
import {
    selectGeneration,
    selectIdentityAndSelectionReady,
    selectSessionSelection,
    type SelectionValue,
} from "../../selectors";
import type { RootState } from "../../types";
import { invalidateShared, sharedKey, sharedRead } from "../accounts/accountLoader";

/**
 * Custom rosters loader and store gate (plan F5 resource 5).
 *
 * Classification: NOTHING of custom rosters goes into Redux. Every request carries swimmer
 * names (`students: [{ id, name }]` on resolve, `studentNames` on save) and every response
 * carries `instructor` names and `serviceName`. Concurrent identical `resolveCustomRosters`
 * reads share one in-flight request via `accountLoader.ts` outside Redux, nothing is cached
 * after delivery, and reads started before an identity sweep reject with
 * `SupersededCustomRosterReadError`.
 */

export type CustomRosterScope = {
    generation: number;
    userId: string;
};

export type CustomRosterGate =
    | { readonly ready: false; readonly authenticated: false; readonly generation: number; readonly session: SelectionValue }
    | { readonly ready: true; readonly authenticated: boolean; readonly generation: number; readonly session: SelectionValue };

export class SupersededCustomRosterReadError extends Error {
    constructor() {
        super("superseded");
        this.name = "SupersededCustomRosterReadError";
    }
}

export const isSupersededCustomRosterRead = (error: unknown): error is SupersededCustomRosterReadError =>
    error instanceof SupersededCustomRosterReadError;

let identityEpoch = 0;
let writeEpoch = 0;

registerIdentitySweeper(() => {
    identityEpoch += 1;
});

export const currentCustomRosterIdentityEpoch = () => identityEpoch;

const copyRosters = (rosters: CustomRoster[]): CustomRoster[] => {
    try {
        return structuredClone(rosters);
    } catch {
        return rosters.map((roster) => ({
            ...roster,
            sourceCodes: [...roster.sourceCodes],
            studentIds: [...roster.studentIds],
        }));
    }
};

export function customRosterReadKey(
    scope: CustomRosterScope,
    day: string,
    sessionId: string,
    students: Student[],
): string {
    const arg = JSON.stringify([
        scope.generation,
        day,
        sessionId.toLowerCase(),
        writeEpoch,
        students.map((student) => [student.id, student.name]),
    ]);
    return sharedKey(scope.userId.toLowerCase(), "custom-rosters", arg);
}

/**
 * Shares an identical in-flight `resolveCustomRosters` read across concurrent callers (e.g. StrictMode),
 * returns an independent copy per caller, and drops any answer/error if an identity sweep ran.
 */
export async function loadCustomRosters(
    scope: CustomRosterScope,
    day: string,
    sessionId: string,
    students: Student[],
): Promise<CustomRoster[]> {
    const key = customRosterReadKey(scope, day, sessionId, students);
    const startedIn = identityEpoch;
    try {
        const rosters = await sharedRead(key, () => resolveCustomRosters(day, sessionId, students));
        if (startedIn !== identityEpoch) {
            throw new SupersededCustomRosterReadError();
        }
        return copyRosters(rosters);
    } catch (error) {
        if (error instanceof SupersededCustomRosterReadError) {
            throw error;
        }
        if (startedIn !== identityEpoch) {
            throw new SupersededCustomRosterReadError();
        }
        throw error;
    }
}

/** Ends joining for any in-flight custom-roster reads of `userId` after a successful write. */
export function invalidateCustomRosters(userId: string) {
    writeEpoch += 1;
    invalidateShared(userId.toLowerCase(), "custom-rosters");
}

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
