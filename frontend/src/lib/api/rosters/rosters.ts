import type { SwimmingCentre, SwimmingSession, SwimmingSessionAccessSources, SwimmingSessionDetail } from "../sessions/sessions";
import type { SetupSnapshot } from "../sessions/setup";
import { request } from "../../http/request";
import type { PrintBaselineClass } from "./printUpdates";

export type MatchedSessionSummary = {
    id: string;
    program_id: string;
    centre_id: string;
    centre_name?: string | null;
    team_id?: string | null;
    season?: string | null;
    year?: number | null;
    weekday: number;
    start_date: string;
    end_date: string;
    start_time: string;
    end_time: string;
    archived_at?: string | null;
    revision?: number;
    classes?: Array<{
        id: string;
        session_id?: string;
        code: string;
        level: string;
        pool_id?: string | null;
        session_instructor_id: string;
        start_time: string;
        end_time: string;
        active?: boolean;
    }>;
    instructors?: Array<{
        id: string;
        display_name: string;
        position?: number;
        active?: boolean;
        account_id?: string | null;
    }>;
};

export type SessionMatchQuery = {
    programId: string;
    centreId?: string;
    season?: string;
    year?: number;
};

export type CsvSchedule = Omit<MatchedSessionSummary, "classes"> & SwimmingSessionAccessSources & {
    access?: string;
    classes?: { id: string; code: string; active?: boolean }[];
};

export type ImportBlock = { weekday?: number; start_date?: string; end_date?: string };

export const sessionMatchApi = {
    options: (blocks: ImportBlock[], signal?: AbortSignal, targetId?: string) => {
        const path = "/api/sessions/import-options";
        return request<{
            sessions: (SwimmingSession & { classes: { id: string; code: string }[] })[];
            centres: SwimmingCentre[];
            known_centres?: SwimmingCentre[];
            initial_schedule?: boolean;
            target?: SwimmingSessionDetail;
        }>(targetId ? path + "?target=" + encodeURIComponent(targetId) : path, {
            method: "POST", body: { blocks }, signal,
        });
    },
    match: (params: SessionMatchQuery) => {
        const search = new URLSearchParams({ programId: params.programId });
        if (params.centreId) search.set("centreId", params.centreId);
        if (params.season) search.set("season", params.season);
        if (params.year !== undefined) search.set("year", String(params.year));
        return request<{ sessions: MatchedSessionSummary[] }>(
            `/api/sessions/match?${search.toString()}`,
        );
    },
};

export type EnrolmentRegistrationItem = {
    match_key: string;
    enrolment_id: string;
};

export type EnrolmentReviewItem = {
    match_key: string;
    reason: string;
};

type SessionKeys = { class_id: string; match_keys: string[] };
export type SessionEnrolments = {
    class_id: string;
    revision: number | null;
    // Positions correspond to the submitted match keys, including unresolved swimmers.
    enrolment_ids: (string | null)[];
};

type RosterBatchResponse = {
    classes: SessionEnrolments[];
    revisions?: Record<string, string>;
    setup?: SetupSnapshot;
};

export type RosterImportCommit = {
    booked_indices: number[][];
    baselines: PrintBaselineClass[];
    empty_hash: string;
    repair_lessons: boolean;
};

export const enrolmentsApi = {
    resolveBatch: (
        sessionId: string,
        classes: SessionKeys[],
        matchOnly: boolean,
        sessionRevision: number,
        commit?: RosterImportCommit,
        includeSetup = false,
    ) => {
        const path = `/api/sessions/${encodeURIComponent(sessionId)}/enrolments`;
        if (matchOnly) {
            return request<RosterBatchResponse>(
                path + "/match", { method: "POST", body: { classes } },
            );
        }
        return request<RosterBatchResponse>(
            includeSetup ? path + "?include=setup" : path,
            { method: "POST", body: { classes, expected_revision: sessionRevision, commit } },
        );
    },
    /** Resolve existing identities without registering anyone or replacing a results roster. */
    match: (classId: string, matchKeys: string[]) =>
        request<{
            enrolments: EnrolmentRegistrationItem[];
            review: EnrolmentReviewItem[];
        }>(`/api/classes/${encodeURIComponent(classId)}/enrolments/match`, {
            method: "POST",
            body: { match_keys: matchKeys },
        }),
    register: (classId: string, matchKeys: string[]) =>
        request<{
            enrolments: EnrolmentRegistrationItem[];
            review: EnrolmentReviewItem[];
        }>(`/api/classes/${encodeURIComponent(classId)}/enrolments`, {
            method: "POST",
            body: { match_keys: matchKeys },
        }),
};

/** Confirm the complete booked enrolment list used for results. */
export const resultRosterApi = {
    saveBatch: (
        sessionId: string, expectedRevision: number,
        rosters: { class_id: string; expected_revision: number; enrolment_ids: string[] }[],
        baselines: PrintBaselineClass[], emptyHash: string,
    ) => request<{ revisions: Record<string, string> }>(
        `/api/sessions/${encodeURIComponent(sessionId)}/result-rosters`,
        { method: "PUT", body: { expected_revision: expectedRevision, rosters, baselines, empty_hash: emptyHash } },
    ),
    get: (classId: string) => request<{ revision: number; enrolmentIds: string[] }>(`/api/classes/${encodeURIComponent(classId)}/result-roster`),
    replace: (classId: string, expectedRevision: number, enrolmentIds: string[]) => request<{ revision: number }>(`/api/classes/${encodeURIComponent(classId)}/result-roster`, {
        method: 'PUT', body: { expectedRevision, enrolmentIds },
    }),
};
