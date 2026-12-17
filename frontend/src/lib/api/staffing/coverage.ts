import { request } from "../../http/request";

export type CoverageRoleCode = "instructor" | "supervisor";

export type CoverageRequestStatus =
    | "pending"
    | "accepted"
    | "declined"
    | "cancelled"
    | "expired"
    | "replaced"
    | "revoked";

export type CoverageEventAction =
    | "offered"
    | "accepted"
    | "declined"
    | "cancelled"
    | "expired"
    | "replaced"
    | "revoked"
    | "replacement_offered";

export type CoverageActorCapacity =
    | "arranger"
    | "substitute"
    | "manager"
    | "system";

export type SessionShift = {
    can_cancel: boolean;
    affected_sessions?: number;
    affected_requests?: number;
    id: string;
    centre_id: string;
    program_id: string;
    starts_at: string;
    ends_at: string;
    created_by_account_id?: string;
    cancelled_at?: string | null;
    cancelled_by_account_id?: string | null;
    created_at?: string;
};

export type SessionMeeting = {
    id: string;
    class_id: string;
    program_id: string;
    centre_id: string;
    shift_id: string;
    lesson_date: string;
    starts_at: string;
    ends_at: string;
    created_at?: string;
    class_code?: string | null;
    class_level?: string | null;
    session_instructor_id?: string | null;
};

export type SessionDuty = {
    id: string;
    shift_id: string;
    role_code: CoverageRoleCode;
    session_instructor_id?: string | null;
    designation_id?: string | null;
    created_by_account_id?: string;
    cancelled_at?: string | null;
    created_at?: string;
    holder_account_id?: string | null;
    display_name?: string | null;
    can_offer?: boolean;
    can_manage?: boolean;
};

export type CoverageRequestItem = {
    id: string;
    duty_id: string;
    shift_id?: string;
    arranger_account_id: string;
    substitute_account_id: string;
    created_by_account_id?: string;
    status: CoverageRequestStatus;
    version: number;
    time_zone: string;
    shift_starts_at: string;
    shift_ends_at: string;
    offered_at?: string;
    expires_at: string;
    accepted_at?: string | null;
    access_start?: string | null;
    access_end?: string | null;
    ended_at?: string | null;
    replaces_id?: string | null;
};

export type CoverageSessionSummary = {
    id: string;
    season: string | null;
    year: number | null;
    weekday: number;
    start_date: string;
    end_date: string;
    start_time: string;
    end_time: string;
};

export type CoverageClassSummary = {
    id: string;
    session_id: string;
    code: string;
    level: string;
    start_time: string;
    end_time: string;
};

export type CoverageMineItem = CoverageRequestItem & {
    program_id?: string;
    centre_id?: string;
    centre_name?: string;
    program_name?: string;
    role_code?: CoverageRoleCode;
    in_window: boolean;
    meeting_ids: string[];
    sessions: CoverageSessionSummary[];
    classes: CoverageClassSummary[];
};

export type CoverageMeeting = {
    request_id: string;
    duty_id: string;
    meeting_id: string;
    holds: boolean;
};

export type CoverageFamily = { id: string; name: string };

export type CoverageHistoryEntry = {
    request_id: string;
    duty_id: string;
    shift_id: string;
    role_code: CoverageRoleCode;
    centre_id: string;
    program_id: string;
    arranger_account_id: string;
    substitute_account_id: string;
    status: CoverageRequestStatus;
    version: number;
    time_zone: string;
    shift_starts_at: string;
    shift_ends_at: string;
    expires_at: string;
    accepted_at?: string | null;
    access_start?: string | null;
    access_end?: string | null;
    ended_at?: string | null;
    replaces_id?: string | null;
    event_id: number;
    event_version: number;
    event_action: CoverageEventAction;
    actor_capacity: CoverageActorCapacity;
    actor_account_id?: string | null;
    event_at: string;
};

export type VacancyEntry = {
    duty_id: string;
    shift_id: string;
    role_code?: CoverageRoleCode;
    centre_name?: string;
    starts_at?: string;
    ends_at?: string;
    reason:
        | "entry_removed"
        | "instructor_unlinked"
        | "designation_revoked"
        | "supervisor_unavailable"
        | string;
};

export type SessionShiftsResponse = {
    shifts: SessionShift[];
    meetings: SessionMeeting[];
    duties: SessionDuty[];
    coverage_requests: CoverageRequestItem[];
    coverage_meetings: CoverageMeeting[];
};

export type MyCoverageResponse = {
    offers: CoverageMineItem[];
    active: CoverageMineItem[];
    arranged: CoverageMineItem[];
};

export type OfferCoverageInput = {
    substitute_account_id: string;
    meeting_ids?: string[];
    replaces_id?: string;
};

const enc = encodeURIComponent;

export const coverageApi = {
    materialiseShifts: (sessionId: string, dates: string[]) =>
        request<{ created: number }>(
            `/api/sessions/${enc(sessionId)}/shifts`,
            { method: "POST", body: { dates } },
        ),

    sessionShifts: (sessionId: string) =>
        request<SessionShiftsResponse>(
            `/api/sessions/${enc(sessionId)}/shifts`,
        ),

    cancelShift: (shiftId: string) =>
        request<void>(`/api/shifts/${enc(shiftId)}/cancel`, {
            method: "POST",
        }),

    mine: () => request<MyCoverageResponse>("/api/coverage/mine"),

    offer: (dutyId: string, input: OfferCoverageInput) =>
        request<{ coverage: CoverageRequestItem }>(
            `/api/duties/${enc(dutyId)}/coverage`,
            { method: "POST", body: input },
        ),

    accept: (requestId: string, expectedVersion: number) =>
        request<{ coverage: CoverageRequestItem }>(
            `/api/coverage/${enc(requestId)}/accept`,
            { method: "POST", body: { expected_version: expectedVersion } },
        ),

    decline: (requestId: string, expectedVersion: number) =>
        request<void>(`/api/coverage/${enc(requestId)}/decline`, {
            method: "POST",
            body: { expected_version: expectedVersion },
        }),

    cancel: (requestId: string, expectedVersion: number) =>
        request<void>(`/api/coverage/${enc(requestId)}/cancel`, {
            method: "POST",
            body: { expected_version: expectedVersion },
        }),

    revoke: (requestId: string, expectedVersion: number) =>
        request<void>(`/api/coverage/${enc(requestId)}/revoke`, {
            method: "POST",
            body: { expected_version: expectedVersion },
        }),

    history: (params: {
        programId: string;
        centreId?: string;
        familyId?: string;
        from?: string;
        to?: string;
    }) => {
        const query = new URLSearchParams({ programId: params.programId });
        if (params.centreId) query.set("centreId", params.centreId);
        if (params.familyId) query.set("familyId", params.familyId);
        if (params.from) query.set("from", params.from);
        if (params.to) query.set("to", params.to);
        return request<{ history: CoverageHistoryEntry[]; families: CoverageFamily[] }>(
            `/api/coverage/history?${query}`,
        );
    },

    vacancies: (programId: string, from?: string, to?: string) => {
        const query = new URLSearchParams({ programId });
        if (from) query.set("from", from);
        if (to) query.set("to", to);
        return request<{ vacancies: VacancyEntry[] }>(
            `/api/vacancies?${query}`,
        );
    },
};
