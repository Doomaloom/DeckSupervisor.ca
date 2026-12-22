import {
    createRequestAssignment,
    requestAssignmentsV2Api,
    type CreateRequestAssignmentV2,
    type RequestAssignmentV2,
} from "../../../lib/serverApi";
import { SWIMMING } from "../../../state/api/accounts/accountCapabilities";
import { invalidateAssignments } from "../../../state/api/rosters/rosterEditsAssignments";
import type { RequestAssignment } from "../../../types/app";
import type { AssignmentDraft } from "./requestsTypes";

type Candidate = Omit<AssignmentDraft, "id">;
type CentreIndex = {
    ids: Map<string, string | null>;
    names: Map<string, string>;
};
type ScopedAssignment = { candidate: Candidate; input: CreateRequestAssignmentV2 };
const BATCH_SIZE = 100;

export function mapAssignmentV2(row: RequestAssignmentV2, names: Map<string, string>): RequestAssignment {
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
        const { assignment } = await requestAssignmentsV2Api.create(batch[0].input);
        return [assignment];
    }
    const { assignments } = await requestAssignmentsV2Api.createBatch(batch.map(row => row.input));
    // Every input keeps its slot. A refused or duplicate row has a null result.
    if (assignments.length !== batch.length) throw new Error("Incomplete assignment response");
    return assignments;
}

export async function saveMissingAssignments(
    candidates: Candidate[],
    centres: CentreIndex | undefined,
    active: () => boolean,
    batchAvailable: boolean,
) {
    const created: RequestAssignment[] = [];
    const failures: Candidate[] = [];
    const skipped: Candidate[] = [];
    if (!centres) {
        // The original API accepts location names and writes one event at a time.
        for (const candidate of candidates) {
            if (!active()) return;
            try {
                const response = await createRequestAssignment(candidate);
                invalidateAssignments();
                created.push(response.assignment);
            } catch {
                failures.push(candidate);
            }
        }
        return { created, failures, skipped };
    }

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
            },
        });
    }

    // Servers without the centre projection may also predate batch writes.
    // Pick the write path before sending anything, never after a failed POST.
    const size = batchAvailable ? BATCH_SIZE : 1;
    for (let start = 0; start < scoped.length; start += size) {
        if (!active()) return;
        const batch = scoped.slice(start, start + size);
        try {
            const rows = await saveScopedBatch(batch);
            if (!active()) return;
            rows.forEach((row, index) => {
                if (row) created.push(mapAssignmentV2(row, centres.names));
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
