import { createSelector } from "@reduxjs/toolkit";
import { fetchRosterPrintUpdates } from "../../../lib/serverApi";
import {
    selectGeneration,
    selectIdentityAndSelectionReady,
    selectSessionSelection,
} from "../../selectors";
import { registerIdentitySweeper } from "../../identityCleanup";
import type { RootState } from "../../types";
import { baseApi } from "../baseApi";

/**
 * Print-update metadata (plan F4): the queue of classes whose roster changed since the last print.
 *
 * What may be cached: exactly the four fields the reviewed projection allows. The server response
 * is validated and copied field by field; nothing else from it is kept (no spread of the response).
 * The upload that carries full rosters (`syncRosterClassHashes`) and the resolve call stay in the
 * existing service and are not part of this endpoint.
 */
export type PrintUpdateRow = {
    code: string;
    roster_hash: string;
    revision: string;
    changed_at: string;
};

/** The whole cache key: the identity generation and the session id. Nothing else. */
export type PrintUpdateArg = { generation: number; sessionId: string };

/** A fixed vocabulary. No provider text, no ids, no response content ever travels in an error. */
export type PrintUpdateErrorCode = "request_failed" | "invalid_response" | "stale" | "aborted";

const MAX_FIELD = 256;
const FIELDS = ["code", "roster_hash", "revision", "changed_at"] as const;

/** Copies the reviewed fields out of an unknown response, or returns null when it does not have the shape. */
export function projectPrintUpdates(response: unknown): PrintUpdateRow[] | null {
    if (typeof response !== "object" || response === null) return null;
    const updates = (response as { updates?: unknown }).updates;
    if (!Array.isArray(updates)) return null;
    const rows: PrintUpdateRow[] = [];
    for (const raw of updates) {
        if (typeof raw !== "object" || raw === null) return null;
        const row = {} as Record<(typeof FIELDS)[number], string>;
        for (const field of FIELDS) {
            const value = (raw as Record<string, unknown>)[field];
            if (typeof value !== "string" || value.length > MAX_FIELD) return null;
            row[field] = value;
        }
        rows.push(row);
    }
    return rows;
}

export const printUpdateKey = (arg: PrintUpdateArg) => `${arg.generation}:${arg.sessionId}`;

// The text the user has always been shown for a failed read ("Queue unavailable", "Unauthorized", the
// browser's "Failed to fetch") lives here, in module memory, outside the store: the store only gets a code.
// A text is kept only while at least one view of its key is mounted (`retainPrintUpdateFailureText`), is
// never recorded for a read that is no longer current, is dropped when its key is read again and when
// another generation starts a read, and the whole map is emptied on an identity change.
const failureTexts = new Map<string, string | null>();
const viewers = new Map<string, number>();

/** The user-facing text of the last failed read for this key. null: the failure was not an Error (use the default text). */
export function printUpdateFailureText(arg: PrintUpdateArg): string | null | undefined {
    return failureTexts.get(printUpdateKey(arg));
}
/** A view of this key is mounted. Returns the release function; the text is deleted when the last view of the key is gone. */
export function retainPrintUpdateFailureText(arg: PrintUpdateArg): () => void {
    const key = printUpdateKey(arg);
    viewers.set(key, (viewers.get(key) ?? 0) + 1);
    let released = false;
    return () => {
        if (released) return;
        released = true;
        const left = (viewers.get(key) ?? 1) - 1;
        if (left > 0) {
            viewers.set(key, left);
        } else {
            viewers.delete(key);
            failureTexts.delete(key);
        }
    };
}
/** Empties every remembered text (an identity change). Views that are still mounted keep their own retain counts. */
export function clearPrintUpdateFailureTexts() {
    failureTexts.clear();
}

registerIdentitySweeper(clearPrintUpdateFailureTexts);

const stillCurrent = (state: RootState, arg: PrintUpdateArg) => {
    if (!selectIdentityAndSelectionReady(state)) return false;
    if (selectGeneration(state) !== arg.generation) return false;
    const session = selectSessionSelection(state);
    return session.kind === "selected" && session.id === arg.sessionId;
};

export const printUpdatesApi = baseApi.injectEndpoints({
    endpoints: (build) => ({
        printUpdateMetadata: build.query<PrintUpdateRow[], PrintUpdateArg>({
            queryFn: async (arg, api) => {
                const key = printUpdateKey(arg);
                failureTexts.delete(key);
                for (const other of failureTexts.keys()) {
                    if (!other.startsWith(`${arg.generation}:`)) failureTexts.delete(other);
                }
                let response: unknown;
                try {
                    response = await fetchRosterPrintUpdates(arg.sessionId, api.signal);
                } catch (cause) {
                    if (api.signal.aborted) return { error: { code: "aborted" satisfies PrintUpdateErrorCode } };
                    // A failure that arrives after the identity or session moved on, or after the last view of the key is gone, is nobody's: no text is kept.
                    if (!viewers.has(key) || !stillCurrent(api.getState() as RootState, arg)) return { error: { code: "stale" satisfies PrintUpdateErrorCode } };
                    failureTexts.set(key, cause instanceof Error ? cause.message : null);
                    return { error: { code: "request_failed" satisfies PrintUpdateErrorCode } };
                }
                // An answer that arrives after the identity or the session moved on is never data of the new key.
                if (api.signal.aborted || !stillCurrent(api.getState() as RootState, arg)) {
                    return { error: { code: "stale" satisfies PrintUpdateErrorCode } };
                }
                const rows = projectPrintUpdates(response);
                if (!rows) return { error: { code: "invalid_response" satisfies PrintUpdateErrorCode } };
                return { data: rows };
            },
            providesTags: (_result, _error, arg) => [{ type: "PrintUpdateMetadata", id: printUpdateKey(arg) }],
        }),
    }),
});

/**
 * The gate. The read may run only when identity is resolved, the user is signed in, the selections of
 * the storage scope were read and the session selection is `selected`. Selected-but-unrepresentable
 * and none both give null (the caller decides whether the facade serves the unrepresentable case).
 */
export const selectPrintUpdateArg = createSelector(
    [
        selectIdentityAndSelectionReady,
        (state: RootState) => state.auth.status,
        selectGeneration,
        selectSessionSelection,
    ],
    (ready, status, generation, session): PrintUpdateArg | null =>
        ready && status === "authenticated" && session.kind === "selected"
            ? { generation, sessionId: session.id }
            : null,
);
