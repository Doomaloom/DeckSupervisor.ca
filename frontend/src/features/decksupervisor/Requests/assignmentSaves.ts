import {
    requestAssignmentsApi,
    type CreateRequestAssignment,
    type RequestAssignmentRecord,
} from "../../../lib/serverApi";
import { SWIMMING } from "../../../state/api/accounts/accountCapabilities";
import type { RequestAssignment } from "../../../types/app";
import type { AssignmentDraft } from "./requestsTypes";

export type Candidate = Omit<AssignmentDraft, "id" | "updatedAt"> & { schedule?: { weekday:number; start_time:string; end_time:string } };
type CentreIndex = {
    ids: Map<string, string | null>;
    names: Map<string, string>;
};
type ScopedAssignment = { candidate: Candidate; input: CreateRequestAssignment };
const BATCH_SIZE = 100;

export function mapAssignment(row: RequestAssignmentRecord, names: Map<string, string>): RequestAssignment {
    return {
        id: row.id,
        eventId: row.event_id,
        term: row.term,
        location: names.get(row.centre_id) ?? row.centre_id,
        instructor: row.instructor_label,
        createdAt: row.created_at ?? "",
        updatedAt: row.updated_at ?? "",
    };
}

async function saveScopedBatch(batch: ScopedAssignment[]) {
    if (batch.length === 1) {
        const { assignment } = await requestAssignmentsApi.create(batch[0].input);
        return [assignment];
    }
    const { assignments } = await requestAssignmentsApi.createBatch(batch.map(row => row.input));
    // Every input keeps its slot. A refused or duplicate row has a null result.
    if (assignments.length !== batch.length) throw new Error("Incomplete assignment response");
    return assignments;
}

export async function saveMissingAssignments(
    candidates: Candidate[],
    centres: CentreIndex,
    active: () => boolean,
) {
    const created: RequestAssignment[] = [];
    const failures: Candidate[] = [];
    const skipped: Candidate[] = [];
    const scoped: ScopedAssignment[] = [];
    for (const candidate of candidates) {
        const centreId = centres.ids.get(candidate.location.trim().toLowerCase());
        if (!centreId) {
            skipped.push(candidate);
            continue;
        }
        scoped.push({
            candidate,
            input: {
                program_id: SWIMMING,
                centre_id: centreId,
                event_id: candidate.eventId,
                term: candidate.term,
                instructor_label: candidate.instructor,
                ...candidate.schedule,
            },
        });
    }

    for (let start = 0; start < scoped.length; start += BATCH_SIZE) {
        if (!active()) return;
        const batch = scoped.slice(start, start + BATCH_SIZE);
        try {
            const rows = await saveScopedBatch(batch);
            if (!active()) return;
            rows.forEach((row, index) => {
                if (row) created.push(mapAssignment(row, centres.names));
                else failures.push(batch[index].candidate);
            });
        } catch {
            // The server may have committed even when the response was lost.
            // Do not resubmit these events as individual writes.
            failures.push(...batch.map(row => row.candidate));
        }
    }
    return { created, failures, skipped };
}

export function assignmentIssues(skipped: Candidate[], failures: Candidate[]) {
    const issues = [];
    if (skipped.length) {
        const events = skipped.map(row => `${row.eventId} (${row.location})`);
        issues.push(`Skipped assignments without a unique centre match — ${events.join(", ")}.`);
    }
    if (failures.length) {
        const events = failures.map(row => `${row.eventId} (${row.term} • ${row.location})`);
        const count = `${events.length} assignment${events.length === 1 ? "" : "s"}`;
        issues.push(`Failed to save ${count}: ${events.join(", ")}`);
    }
    return issues.join(" ");
}
