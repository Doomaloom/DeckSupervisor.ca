import { request } from "../http/request";

export function fetchReportCardTotals(teamId: string, sessionLabel: string) {
    const params = new URLSearchParams({ session: sessionLabel, teamId });
    return request<{ totals: any[] }>(
        `/api/report-cards/totals?${params.toString()}`,
    );
}
export function syncReportCards(body: Record<string, unknown>) {
    return request<{ status: "synced" | "blocked_unassigned" | "empty" }>(
        "/api/report-cards/sync",
        {
            method: "POST",
            body,
        },
    );
}
