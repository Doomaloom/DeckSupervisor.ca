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
    confirmedRoster: (classId: string) =>
        request<{ confirmed: boolean; revision: number; enrolmentIds: string[] }>(
            `/api/classes/${encodeURIComponent(classId)}/result-roster`,
        ),

    changeFamilyMember: (
        classId: string,
        expectedRevision: number,
        familyMember: { bookingId: string; enrolmentId: string } & ({ add: true; level: string } | { add: false }),
    ) => request<{ revision: number; level: string | null }>(
        `/api/classes/${encodeURIComponent(classId)}/result-roster`,
        { method: "PUT", body: { expectedRevision, familyMember } },
    ),

    registerStudent: (classId: string, matchKey: string) =>
        request<{ enrolments: { match_key: string; enrolment_id: string }[] }>(
            `/api/classes/${encodeURIComponent(classId)}/enrolments`,
            { method: "POST", body: { match_keys: [matchKey] } },
        ),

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
};
