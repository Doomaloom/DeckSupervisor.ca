import { fetchInstructorClasses, type InstructorClass } from "../../lib/serverApi";
import { registerIdentitySweeper } from "../identityCleanup";

/**
 * The classes of one instructor session (plan F5 resource 3). Every row carries `instructor`, the name of
 * the assignment (a person's name), so a complete response is NOT eligible for Redux: this is the one shared,
 * account-scoped loader outside the store.
 *
 * - Key: identity generation + session id, compared in lower case. Another account, another session, another
 *   generation never share a read.
 * - Concurrent reads of one key share one request (the view and its StrictMode twin). Nothing is kept after
 *   the request settles: the next mount reads again, exactly as before. A failure is therefore never cached.
 * - Every caller gets its own copy of the answer (no shared mutable rows).
 * - An identity change (the registry in `identityCleanup.ts`) forgets every pending read and makes the ones
 *   still running answer with `StaleInstructorRead` instead of data: an answer of the previous identity is
 *   never delivered to a caller of the new one.
 */
export class StaleInstructorRead extends Error {
    constructor() {
        super("The identity changed while this read was running");
        this.name = "StaleInstructorRead";
    }
}

type Answer = { classes: InstructorClass[] };
const pending = new Map<string, Promise<Answer>>();
let epoch = 0;

registerIdentitySweeper(() => {
    epoch += 1;
    pending.clear();
});

const keyOf = (generation: number, sessionId: string) => `${generation}:${sessionId.toLowerCase()}`;

export function loadInstructorClasses(generation: number, sessionId: string): Promise<Answer> {
    const key = keyOf(generation, sessionId);
    let read = pending.get(key);
    if (!read) {
        const startedIn = epoch;
        const started: Promise<Answer> = new Promise<Answer>((resolve) => resolve(fetchInstructorClasses(sessionId))).then((answer) => {
            if (epoch !== startedIn) throw new StaleInstructorRead();
            return answer;
        });
        read = started;
        pending.set(key, started);
        const forget = () => {
            if (pending.get(key) === started) pending.delete(key);
        };
        started.then(forget, forget);
    }
    return read.then((answer) => structuredClone(answer));
}

/** Test and diagnostics only: how many reads are in flight. */
export const pendingInstructorClassReads = () => pending.size;
