import { createSelector } from "@reduxjs/toolkit";
import { fetchInstructorSessions, type InstructorSession } from "../../lib/serverApi";
import { selectGeneration, selectIdentityAndSelectionReady } from "../selectors";
import { registerIdentitySweeper } from "../identityCleanup";
import type { RootState } from "../types";
import { baseApi } from "./baseApi";

/**
 * The instructor's session list (plan F5 resource 3). `GET /api/instructor/sessions` runs the RPC
 * `instructor_sessions`, which returns session context only: id, day, season, year, venue label, dates,
 * the generated week list and the two title times. No instructor name, no roster, no free text of a
 * person. That is what may be cached; each field is copied and bounded, nothing else is kept.
 *
 * Classes (they carry the instructor's name) and lesson plans (free text) are NOT here: see
 * `instructorClasses.ts` and `lib/cache/lessonPlanCache.ts`.
 */

/** The whole cache key: the identity generation. The list belongs to the signed-in user and to nothing else. */
export type InstructorSessionsArg = { generation: number };

/** A fixed vocabulary. No provider text, no ids, no response content ever travels in an error. */
export type InstructorSessionsErrorCode = "request_failed" | "invalid_response" | "stale" | "aborted";

const MAX_SESSIONS = 500;
const MAX_WEEKS = 160;
const MAX_SHORT = 128;
const MAX_LOCATION = 512;

const text = (value: unknown, max: number): string | null | undefined => {
    if (value === null || value === undefined) return null;
    return typeof value === "string" && value.length <= max ? value : undefined;
};

/** Copies the reviewed fields out of an unknown response, or returns null when it does not have the shape. */
export function projectInstructorSessions(response: unknown): InstructorSession[] | null {
    if (typeof response !== "object" || response === null) return null;
    const list = (response as { sessions?: unknown }).sessions;
    if (!Array.isArray(list) || list.length > MAX_SESSIONS) return null;
    const rows: InstructorSession[] = [];
    for (const raw of list) {
        if (typeof raw !== "object" || raw === null) return null;
        const r = raw as Record<string, unknown>;
        if (typeof r.id !== "string" || r.id.length === 0 || r.id.length > MAX_SHORT) return null;
        if (typeof r.session_day !== "string" || r.session_day.length > MAX_SHORT) return null;
        const season = text(r.session_season, MAX_SHORT);
        const location = text(r.location, MAX_LOCATION);
        const start = text(r.start_date, MAX_SHORT);
        const end = text(r.end_date, MAX_SHORT);
        if (season === undefined || location === undefined || start === undefined || end === undefined) return null;
        const year = r.session_year ?? null;
        if (year !== null && (typeof year !== "number" || !Number.isFinite(year))) return null;
        if (!Array.isArray(r.weeks) || r.weeks.length > MAX_WEEKS) return null;
        const weeks: string[] = [];
        for (const week of r.weeks) {
            if (typeof week !== "string" || week.length > MAX_SHORT) return null;
            weeks.push(week);
        }
        const row: InstructorSession = {
            id: r.id, session_day: r.session_day, session_season: season, session_year: year as number | null,
            location, start_date: start, end_date: end, weeks,
        };
        for (const field of ["session_start_time24", "session_end_time24"] as const) {
            if (r[field] === undefined) continue;
            const value = text(r[field], MAX_SHORT);
            if (value === undefined) return null;
            row[field] = value;
        }
        rows.push(row);
    }
    return rows;
}

export const instructorSessionsKey = (arg: InstructorSessionsArg) => `${arg.generation}`;

// The text a failed read has always shown ("Unauthorized", "Unable to load sessions", the browser's
// "Failed to fetch") lives here, in module memory, outside the store: the store only gets a code. Kept
// only while a mounted provider of that generation retains it, never recorded for a read that is no longer
// current, dropped when the key is read again, and emptied on an identity change.
const failureTexts = new Map<string, string | null>();
const viewers = new Map<string, number>();

/** The user-facing text of the last failed read of this generation. null: not an Error (use the default text). */
export function instructorSessionsFailureText(arg: InstructorSessionsArg): string | null | undefined {
    return failureTexts.get(instructorSessionsKey(arg));
}
/** A mounted view of this key. Returns the release function; the text goes when the last view is gone. */
export function retainInstructorSessionsFailureText(arg: InstructorSessionsArg): () => void {
    const key = instructorSessionsKey(arg);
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
export function clearInstructorSessionsFailureTexts() {
    failureTexts.clear();
}
registerIdentitySweeper(clearInstructorSessionsFailureTexts);

const stillCurrent = (state: RootState, arg: InstructorSessionsArg) =>
    selectIdentityAndSelectionReady(state) && state.auth.status === "authenticated" && selectGeneration(state) === arg.generation;

export const instructorSessionsApi = baseApi.injectEndpoints({
    endpoints: (build) => ({
        instructorSessionList: build.query<InstructorSession[], InstructorSessionsArg>({
            queryFn: async (arg, api) => {
                const key = instructorSessionsKey(arg);
                failureTexts.delete(key);
                for (const other of failureTexts.keys()) if (other !== key) failureTexts.delete(other);
                let response: unknown;
                try {
                    response = await fetchInstructorSessions(api.signal);
                } catch (cause) {
                    if (api.signal.aborted) return { error: { code: "aborted" satisfies InstructorSessionsErrorCode } };
                    if (!viewers.has(key) || !stillCurrent(api.getState() as RootState, arg)) {
                        return { error: { code: "stale" satisfies InstructorSessionsErrorCode } };
                    }
                    failureTexts.set(key, cause instanceof Error ? cause.message : null);
                    return { error: { code: "request_failed" satisfies InstructorSessionsErrorCode } };
                }
                // An answer that arrives after the identity moved on is never data of the new key.
                if (api.signal.aborted || !stillCurrent(api.getState() as RootState, arg)) {
                    return { error: { code: "stale" satisfies InstructorSessionsErrorCode } };
                }
                const rows = projectInstructorSessions(response);
                if (!rows) return { error: { code: "invalid_response" satisfies InstructorSessionsErrorCode } };
                return { data: rows };
            },
            providesTags: (_result, _error, arg) => [{ type: "InstructorSessions", id: instructorSessionsKey(arg) }],
        }),
    }),
});

/** The gate: identity resolved, selections of the scope read, signed in. Anything else gives null. */
export const selectInstructorSessionsArg = createSelector(
    [selectIdentityAndSelectionReady, (state: RootState) => state.auth.status, selectGeneration],
    (ready, status, generation): InstructorSessionsArg | null =>
        ready && status === "authenticated" ? { generation } : null,
);
