import { request } from "../http/request";
import type { RequestAssignment } from "../../types/app";

export function fetchRequestAssignments(
    filters?: { term?: string; location?: string },
) {
    const params = new URLSearchParams();
    if (filters?.term) {
        params.set("term", filters.term);
    }
    if (filters?.location) {
        params.set("location", filters.location);
    }
    const query = params.toString();
    return request<{ assignments: RequestAssignment[] }>(
        `/api/request-assignments${query ? `?${query}` : ""}`,
    );
}
export function createRequestAssignment(body: {
    eventId: string;
    term: string;
    location: string;
    instructor: string;
}) {
    return request<{ assignment: RequestAssignment }>(
        "/api/request-assignments",
        {
            method: "POST",
            body,
        },
    );
}
export function updateRequestAssignment(
    id: string,
    body: {
        eventId?: string;
        term?: string;
        location?: string;
        instructor?: string;
    },
) {
    return request<{ assignment: RequestAssignment }>(
        `/api/request-assignments/${encodeURIComponent(id)}`,
        {
            method: "PATCH",
            body,
        },
    );
}
export function deleteRequestAssignment(id: string) {
    return request<void>(`/api/request-assignments/${encodeURIComponent(id)}`, {
        method: "DELETE",
    });
}
