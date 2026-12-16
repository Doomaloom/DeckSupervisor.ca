import { registerIdentitySweeper } from "../../identityCleanup";

/**
 * Guards for the Results READS (plan F5 row 6: "guarded by account, role, session, dataset, assignment and class").
 *
 * Classification: NOTHING of this resource goes into Redux and there is no RTK Query endpoint, no tag type and no cache.
 * A complete Results response holds participant data (marks, attendance, enrollment ids, outcomes, conflicts, history,
 * and registry match keys derived from names). Not even an id, a count or a revision of it is needed by any consumer:
 * the page keeps what it reads in its own state, as before, and forgets it when it unmounts. This module therefore holds
 * no data at all, only counters and the ids of classes that are still assigned. It makes no request.
 *
 * The supervisor view and the assigned-instructor view never share anything: each mounted view owns one guard, and a
 * guard remembers nothing about records.
 *
 * What a guard decides, for one read that began under a ticket:
 *  - account: the F3 identity sweep (a real identity change) invalidates every ticket begun before it. In production the
 *    pages are also keyed by user id, which remounts the view; the sweep covers a change that does not remount.
 *  - role: a ticket belongs to the role (supervisor or assigned instructor) it began in.
 *  - dataset: of two loads of the same session, the one that began later wins; the older one never replaces what the
 *    newer one applied. A single-class re-read applies only to the dataset it began under.
 *  - assignment and class: an answer for a class that is no longer assigned, or that the registry no longer lists, is
 *    never applied.
 *
 * The session guard of a FULL load is the view's key (user and session), exactly as before: a view whose session prop
 * changes without a remount is pinned by Results.sync.characterization.test.tsx and is left alone (see the document).
 */

let identityEpoch = 0;
registerIdentitySweeper(() => {
    identityEpoch += 1;
});

/** For tests. */
export const currentResultsIdentityEpoch = () => identityEpoch;

export type ResultsScope = { supervisor: boolean; sessionId: string };

export type LoadTicket = {
    readonly id: number;
    readonly epoch: number;
    readonly supervisor: boolean;
    readonly sessionId: string;
    /** The classes the view was limited to when the load began; null for a view with no limit. */
    readonly assigned: ReadonlySet<string> | null;
};

export type ClassTicket = {
    readonly epoch: number;
    readonly supervisor: boolean;
    readonly sessionId: string;
    readonly classId: string;
    readonly datasetId: string | undefined;
};

type Slice = { classId: string };
type SnapshotShape = { records: Slice[]; conflicts: { operation: Slice }[]; history: { record: Slice }[] };

export class ResultsReadGuard {
    private seq = 0;
    private appliedSeq = 0;
    private appliedSession: string | null = null;
    private scope: ResultsScope;
    private assigned: ReadonlySet<string> | null;

    constructor(scope: ResultsScope, assigned: readonly string[] | undefined) {
        this.scope = scope;
        this.assigned = assigned ? new Set(assigned) : null;
    }

    /** Called on every render with the latest props, so a check always compares with what the view is now. */
    configure(scope: ResultsScope, assigned: readonly string[] | undefined) {
        this.scope = scope;
        this.assigned = assigned ? new Set(assigned) : null;
    }

    /** One call per full load, before its first request. */
    begin(): LoadTicket {
        this.seq += 1;
        return { id: this.seq, epoch: identityEpoch, supervisor: this.scope.supervisor, sessionId: this.scope.sessionId, assigned: this.assigned };
    }

    /** A class is shown for the view as it is now (assigned, or the view has no limit). */
    admits(classId: string) {
        return this.assigned === null || this.assigned.has(classId);
    }

    /** False after an identity change or a role change since the ticket began. */
    private sameWorld(ticket: { epoch: number; supervisor: boolean }) {
        return ticket.epoch === identityEpoch && ticket.supervisor === this.scope.supervisor;
    }

    /** True when no newer full load has started since this ticket began. */
    isLatest(ticket: LoadTicket) {
        return ticket.id === this.seq;
    }

    /** May this load still show something now (before it is finished)? Does not consume the ticket. */
    live(ticket: LoadTicket) {
        return this.sameWorld(ticket) && !this.supersededBy(ticket);
    }

    /** A later load of the same session already applied its answer. */
    private supersededBy(ticket: LoadTicket) {
        return this.appliedSession === ticket.sessionId && this.appliedSeq > ticket.id;
    }

    /** The final apply of a load: true exactly once, and only when nothing newer was applied. Records the load as applied. */
    claim(ticket: LoadTicket) {
        if (!this.live(ticket)) return false;
        this.appliedSeq = ticket.id;
        this.appliedSession = ticket.sessionId;
        return true;
    }

    /** One call per single-class re-read, before its request. */
    beginClass(classId: string, datasetId: string | undefined): ClassTicket {
        return { epoch: identityEpoch, supervisor: this.scope.supervisor, sessionId: this.scope.sessionId, classId, datasetId };
    }

    /**
     * May the answer of a single-class re-read be merged? Same identity and role, same session, the dataset it began under
     * is still the one on screen, the registry still lists the class and the view still admits it.
     */
    admitsClassRead(ticket: ClassTicket, current: { datasetId: string; classIds: readonly string[] } | null) {
        return (
            this.sameWorld(ticket) &&
            ticket.sessionId === this.scope.sessionId &&
            current !== null &&
            current.datasetId === ticket.datasetId &&
            current.classIds.includes(ticket.classId) &&
            this.admits(ticket.classId)
        );
    }

    /** Classes of a finished load that were assigned when it began and are not any more. */
    revoked(ticket: LoadTicket): Set<string> {
        const out = new Set<string>();
        if (ticket.assigned === null) return out;
        for (const id of ticket.assigned) if (!this.admits(id)) out.add(id);
        return out;
    }
}

/** The courses that stay, from a list that may hold revoked classes; the same array when nothing is removed. */
export function withoutClasses<T extends Slice>(courses: T[], drop: ReadonlySet<string>): T[] {
    if (!drop.size || !courses.some((c) => drop.has(c.classId))) return courses;
    return courses.filter((c) => !drop.has(c.classId));
}

/** A snapshot without the slices of some classes; the same object when nothing is removed. */
export function snapshotWithout<T extends SnapshotShape>(snapshot: T, drop: ReadonlySet<string>): T {
    if (!drop.size) return snapshot;
    const records = snapshot.records.filter((r) => !drop.has(r.classId));
    const conflicts = snapshot.conflicts.filter((c) => !drop.has(c.operation.classId));
    const history = snapshot.history.filter((h) => !drop.has(h.record.classId));
    if (records.length === snapshot.records.length && conflicts.length === snapshot.conflicts.length && history.length === snapshot.history.length) return snapshot;
    return { ...snapshot, records, conflicts, history };
}

/** A stable text for a list of assigned class ids, so a view can tell a changed assignment from a new array of the same ids. */
export const assignmentKey = (ids: readonly string[] | undefined) => (ids ? JSON.stringify([...new Set(ids)].sort()) : null);
