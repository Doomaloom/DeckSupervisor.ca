import { request } from "../http/request";
import { notifySessionDataWritten } from "../sessionDataEvents";
import type { AccountProfile } from "./teams";

export function fetchCurrentSession(sessionId: string) {
    return request<{
        session: {
            id: string;
            team_id: string | null;
            created_by: string;
            session_day: string;
            session_season: string | null;
            session_year: number | null;
            start_date: string | null;
            end_date: string | null;
            location: string | null;
            source_locations: string[];
            session_start_time24: string | null;
            session_end_time24: string | null;
            instructors: { id?: string; name: string }[];
        } | null;
        access: {
            mode: "guest" | "owner" | "shared" | "none";
            allowRosterEdits: boolean;
            shareDate?: string;
        };
    }>(`/api/sessions/current/${encodeURIComponent(sessionId)}`);
}
export function fetchMySessions() {
    return request<{ sessions: any[] }>("/api/sessions/mine");
}
export function createSession(body: Record<string, unknown>) {
    return request<{ session: any }>("/api/sessions", { method: "POST", body }).then((
        response,
    ) => {
        notifySessionDataWritten("session");
        return response;
    });
}
export function updateSession(
    sessionId: string,
    body: Record<string, unknown>,
) {
    return request<{ session: any }>(
        `/api/sessions/${encodeURIComponent(sessionId)}`,
        {
            method: "PATCH",
            body,
        },
    ).then((response) => {
        notifySessionDataWritten("session");
        return response;
    });
}
export function deleteSession(sessionId: string) {
    return request<void>(`/api/sessions/${encodeURIComponent(sessionId)}`, {
        method: "DELETE",
    }).then((response) => {
        notifySessionDataWritten("session");
        return response;
    });
}
export function fetchSharedSessionsToday() {
    return request<{ sharedSessions: any[] }>("/api/session-shares/today");
}
export function fetchTeamSessions(teamId: string, select?: string) {
    const params = new URLSearchParams();
    if (select) {
        params.set("select", select);
    }
    return request<{ sessions: any[] }>(
        `/api/teams/${
            encodeURIComponent(teamId)
        }/sessions?${params.toString()}`,
    );
}
export function createSessionShare(body: Record<string, unknown>) {
    return request<void>("/api/session-shares", { method: "POST", body }).then((
        response,
    ) => {
        notifySessionDataWritten("share");
        return response;
    });
}
export function searchLinkableProfiles(sessionId: string, query: string) {
    const params = new URLSearchParams({ q: query });
    return request<{ results: AccountProfile[] }>(
        `/api/sessions/${
            encodeURIComponent(sessionId)
        }/linkable-profiles?${params}`,
    );
}
export type SessionInstructor = {
    id: string;
    name: string;
    account_id: string | null;
    account: AccountProfile | null;
    class_count: number;
};
export function fetchSessionInstructors(sessionId: string) {
    return request<{ instructors: SessionInstructor[] }>(
        `/api/sessions/${encodeURIComponent(sessionId)}/instructors`,
    );
}
