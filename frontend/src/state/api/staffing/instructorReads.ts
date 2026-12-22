import { fetchInstructorClasses, fetchInstructorSessions, type InstructorClass, type InstructorSchedule, type InstructorSession } from "../../../lib/serverApi";
import { createSelector } from "@reduxjs/toolkit";
import { registerIdentitySweeper } from "../../identityCleanup";
import { selectGeneration, selectIdentityAndSelectionReady } from "../../selectors";
import type { RootState } from "../../types";

/**
 * The instructor workspace reads (plan F5 resource 3). NOTHING of this resource is in Redux: the session
 * list carries `location`, a supervisor-typed free-text label (same class as `available_locations`, kept out
 * of the store by the teams and sessions resources), and every class row carries `instructor`, a person's
 * name. Both go through this one shared, account-scoped loader outside the store.
 *
 * - Key: identity generation (+ lower-cased session id for classes).
 * - Concurrent reads of one key share one request (the view and its StrictMode twin). Nothing is kept once
 *   the request settles, so every mount reads again, as before; a failure is never cached.
 * - Every caller gets its own deep copy of the answer.
 * - An identity change (the `identityCleanup` registry) forgets pending reads and makes reads still running
 *   answer with `StaleInstructorRead` instead of data. Callers ignore that marker: the view is re-keyed by
 *   the generation and starts again.
 * - The classes read is called without a signal on purpose: a shared request cannot be aborted by one caller.
 */
export class StaleInstructorRead extends Error {
    constructor() {
        super("The identity changed while this read was running");
        this.name = "StaleInstructorRead";
    }
}

const pending = new Map<string | symbol, Promise<unknown>>();
let epoch = 0;

registerIdentitySweeper(() => {
    epoch += 1;
    pending.clear();
});

function shared<T>(key: string | symbol, start: () => Promise<T>): Promise<T> {
    let read = pending.get(key) as Promise<T> | undefined;
    if (!read) {
        const startedIn = epoch;
        const started: Promise<T> = new Promise<T>((resolve) => resolve(start())).then(
            (answer) => {
                if (epoch !== startedIn) throw new StaleInstructorRead();
                return answer;
            },
            (cause) => {
                if (epoch !== startedIn) throw new StaleInstructorRead();
                throw cause;
            },
        );
        read = started;
        pending.set(key, started);
        const forget = () => {
            if (pending.get(key) === started) pending.delete(key);
        };
        started.then(forget, forget);
    }
    return read.then((answer) => structuredClone(answer));
}

export function loadInstructorClasses(generation: number, sessionId: string, accessRevision = 0): Promise<{ classes: InstructorClass[] }> {
    return shared(`classes:${generation}:${sessionId.toLowerCase()}:${accessRevision}`, () => fetchInstructorClasses(sessionId));
}

const MAX_SESSIONS = 500;
const MAX_WEEKS = 160;
const MAX_SHORT = 128;
const MAX_LOCATION = 512;

const text = (value: unknown, max: number, truncate = false): string | null | undefined => {
    if (value === null || value === undefined) return null;
    if (typeof value !== "string") return undefined;
    if (value.length <= max) return value;
    return truncate ? value.slice(0, max) : undefined;
};

/**
 * Copies the known fields out of an unknown response, field by field (nothing is spread), or returns null when
 * it does not have the shape. A `location` over the bound is truncated; it never fails the whole list.
 */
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
        const location = text(r.location, MAX_LOCATION, true);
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
        if (typeof r.windowEnd === "string" && r.windowEnd.length <= MAX_SHORT && Number.isFinite(Date.parse(r.windowEnd))) {
            row.windowEnd = r.windowEnd;
        }
        rows.push(row);
    }
    return rows;
}

/** Optionally include the remembered selection in the same caller snapshot.
 * The class rows live only in the mounted instructor view, outside Redux. */
export function loadInstructorSessions(generation: number, accessRevision = 0, classesFor = "", opening?: symbol): Promise<InstructorSchedule> {
    // A cancelled CSV opening must never supply a later visit, even if its
    // request is still in flight when the next page starts a normal read.
    return shared(opening ?? `sessions:${generation}:${accessRevision}:${classesFor}`, async () => {
        const response = await (classesFor ? fetchInstructorSessions(classesFor) : fetchInstructorSessions());
        const sessions = projectInstructorSessions(response);
        if (!sessions) throw new Error("Unable to load sessions");
        if (!classesFor || response.classes === undefined) return { sessions };
        if (!Array.isArray(response.classes) || response.classes.some(c => !c?.id || c.session_id !== classesFor)) {
            throw new Error("Unable to load classes");
        }
        const classes = response.classes.map(({ id, session_id, assignment_id, instructor, code, level, start_time, end_time }) =>
            ({ id, session_id, assignment_id, instructor, code, level, start_time, end_time }));
        return { sessions, classes };
    });
}

/** The gate: identity resolved, selections of the scope read, signed in. Anything else gives null. */
export const selectInstructorGeneration = createSelector(
    [selectIdentityAndSelectionReady, (state: RootState) => state.auth.status, selectGeneration],
    (ready, status, generation): number | null => (ready && status === "authenticated" ? generation : null),
);

/** Test and diagnostics only: how many reads are in flight. */
export const pendingInstructorReads = () => pending.size;
