import { request } from "../../http/request";

export type CustomRosterGroup = {
    id: string;
    session_id: string;
    label: string;
    weekday?: number | null;
    session_instructor_id?: string | null;
    class_ids: string[];
    enrolment_ids: string[];
    revision: number;
    created_at?: string;
    updated_at?: string;
};

export type SaveCustomRosterGroupInput = {
    id: string;
    session_id: string;
    label: string;
    weekday?: number | null;
    session_instructor_id?: string | null;
    class_ids: string[];
    enrolment_ids: string[];
    expected_revision: number;
};

export const customRostersApi = {
    review: (sessionId: string, signal: AbortSignal) =>
        request<{ groups: CustomRosterGroup[] }>(
            `/api/sessions/current/${encodeURIComponent(sessionId)}?include=review-rosters`,
            { signal },
        ),

    list: (sessionId: string) =>
        request<{ groups: CustomRosterGroup[] }>(
            `/api/sessions/${encodeURIComponent(sessionId)}/custom-rosters`,
        ),

    save: (group: SaveCustomRosterGroupInput) =>
        request<{ group: CustomRosterGroup }>("/api/custom-rosters", {
            method: "POST",
            body: {
                id: group.id,
                session_id: group.session_id,
                label: group.label,
                ...(group.weekday !== undefined ? { weekday: group.weekday } : {}),
                ...(group.session_instructor_id !== undefined
                    ? { session_instructor_id: group.session_instructor_id }
                    : {}),
                class_ids: group.class_ids,
                enrolment_ids: group.enrolment_ids,
                expected_revision: group.expected_revision,
            },
        }),

    remove: (id: string, expected_revision: number) =>
        request<void>(
            `/api/custom-rosters/${encodeURIComponent(id)}?expected_revision=${encodeURIComponent(String(expected_revision))}`,
            { method: "DELETE" },
        ),
};
