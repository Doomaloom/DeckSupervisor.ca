import { request } from "../../http/request";
import type { MatchedSessionSummary } from "../rosters/rosters";

type RequestTime = {
    weekday?: number;
    start_time?: string;
    end_time?: string;
};

export type RequestAssignmentRecord = RequestTime & {
    id: string;
    program_id: string;
    centre_id: string;
    event_id: string;
    term: string;
    instructor_label: string;
    created_by_account_id?: string;
    created_at?: string;
    updated_at?: string;
};

export type CreateRequestAssignment = RequestTime & Pick<
    RequestAssignmentRecord,
    "program_id" | "centre_id" | "event_id" | "term" | "instructor_label"
>;

// A write separates later reads from requests already in flight before the save.
let revision = 0;

export const requestAssignmentsApi = {
    revision: () => revision,
    list: (filters?: { programId?: string; centreId?: string; term?: string; includeCentres?: boolean }) => {
        const params = new URLSearchParams();
        if (filters?.programId) params.set("programId", filters.programId);
        if (filters?.centreId) params.set("centreId", filters.centreId);
        if (filters?.term) params.set("term", filters.term);
        if (filters?.includeCentres) params.set("include", "centres");
        const query = params.toString();
        return request<{
            assignments: RequestAssignmentRecord[];
            centres?: Array<Pick<MatchedSessionSummary, "centre_id" | "centre_name">>;
        }>(`/api/request-assignments${query ? `?${query}` : ""}`);
    },

    create: (body: CreateRequestAssignment) =>
        request<{ assignment: RequestAssignmentRecord }>("/api/request-assignments", {
            method: "POST",
            body,
        }).then((res) => {
            revision += 1;
            return res;
        }),

    createBatch: async (assignments: CreateRequestAssignment[]) => {
        const result = await request<{ assignments: Array<RequestAssignmentRecord | null> }>(
            "/api/request-assignments/batch",
            { method: "POST", body: { assignments } },
        );
        if (result.assignments.some(Boolean)) revision += 1;
        return result;
    },

    update: (
        id: string,
        body: RequestTime & { expected_updated_at: string; instructor_label?: string; term?: string; event_id?: string },
    ) =>
        request<{ assignment: RequestAssignmentRecord }>(
            `/api/request-assignments/${encodeURIComponent(id)}`,
            {
                method: "PATCH",
                body,
            },
        ).then((res) => {
            revision += 1;
            return res;
        }),

    remove: (id: string, updatedAt: string) =>
        request<void>(`/api/request-assignments/${encodeURIComponent(id)}`, {
            method: "DELETE",
            body: { expected_updated_at: updatedAt },
        }).then((res) => {
            revision += 1;
            return res;
        }),
};
