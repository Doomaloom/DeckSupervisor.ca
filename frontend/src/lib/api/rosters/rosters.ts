import type { SwimmingCentre, SwimmingSession, SwimmingSessionAccessSources, SwimmingSessionDetail } from "../sessions/sessions";
import type { SetupSnapshot } from "../sessions/setup";
import { request } from "../../http/request";
import { notifyNotesDataWritten } from "../../notesDataEvents";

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
    baselines: PrintBaselineClassV2[];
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
        baselines: PrintBaselineClassV2[], emptyHash: string,
    ) => request<{ revisions: Record<string, string> }>(
        `/api/sessions/${encodeURIComponent(sessionId)}/result-rosters`,
        { method: "PUT", body: { expected_revision: expectedRevision, rosters, baselines, empty_hash: emptyHash } },
    ),
    get: (classId: string) => request<{ revision: number; enrolmentIds: string[] }>(`/api/classes/${encodeURIComponent(classId)}/result-roster`),
    replace: (classId: string, expectedRevision: number, enrolmentIds: string[]) => request<{ revision: number }>(`/api/classes/${encodeURIComponent(classId)}/result-roster`, {
        method: 'PUT', body: { expectedRevision, enrolmentIds },
    }),
};

export type RosterClassLevelEditV2 = {
    class_id: string;
    level: string;
};

export type RosterEnrolmentLevelEditV2 = {
    class_id: string;
    enrolment_id: string;
    level: string;
};

export type RosterEditsV2 = {
    classes: RosterClassLevelEditV2[];
    enrolments: RosterEnrolmentLevelEditV2[];
};

export const rosterEditsV2Api = {
    list: (sessionId: string) =>
        request<RosterEditsV2>(`/api/roster-edits?sessionId=${encodeURIComponent(sessionId)}`),

    setClassLevel: (class_id: string, level: string) =>
        request<void>("/api/roster-edits/level", {
            method: "POST",
            body: { class_id, level },
        }).then((res) => {
            notifyNotesDataWritten("roster-edits");
            return res;
        }),

    setStudentLevel: (class_id: string, enrolment_id: string, level: string) =>
        request<void>("/api/roster-edits/student", {
            method: "POST",
            body: { class_id, enrolment_id, level },
        }).then((res) => {
            notifyNotesDataWritten("roster-edits");
            return res;
        }),

    clearClass: (class_id: string) =>
        request<void>("/api/roster-edits/class", {
            method: "DELETE",
            body: { class_id },
        }).then((res) => {
            notifyNotesDataWritten("roster-edits");
            return res;
        }),

    clearStudent: (class_id: string, enrolment_id: string) =>
        request<void>("/api/roster-edits/student", {
            method: "DELETE",
            body: { class_id, enrolment_id },
        }).then((res) => {
            notifyNotesDataWritten("roster-edits");
            return res;
        }),
};

export type CustomRosterGroupV2 = {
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

export const customRostersV2Api = {
    list: (sessionId: string) =>
        request<{ groups: CustomRosterGroupV2[] }>(
            `/api/sessions/${encodeURIComponent(sessionId)}/custom-rosters`,
        ),

    save: (group: SaveCustomRosterGroupInput) =>
        request<{ group: CustomRosterGroupV2 }>("/api/custom-rosters", {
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

/** Allow-listed class details sent to `syncHashes`; never carries participant names, emails, or phones. */
export type PrintClassDetailsV2 = {
    code?: string;
    level?: string;
    pool?: string;
    weekday?: number;
    start_time?: string;
    end_time?: string;
    capacity?: number;
    registered?: number;
    waitlist?: number;
};

export type PrintBaselineClassV2 = {
    class_id: string;
    hash_version: number;
    roster_hash: string;
    class_details: PrintClassDetailsV2;
};

export type PrintUpdateV2 = {
    class_id: string;
    code: string;
    revision: string;
    changed_at: string;
};

const PRINT_DETAIL_TEXT_SAFE = /^[A-Za-z0-9 +/.-]{1,40}$/;
const PRINT_DETAIL_TIME_SAFE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

function safeClassDetailText(value: unknown): string | undefined {
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim();
    if (!trimmed || !PRINT_DETAIL_TEXT_SAFE.test(trimmed) || /[0-9]{7,}/.test(trimmed)) {
        return undefined;
    }
    return trimmed;
}

function safeClassDetailInt(value: unknown, min: number, max: number): number | undefined {
    if (typeof value !== "number" || !Number.isInteger(value)) return undefined;
    if (value < min || value > max) return undefined;
    return value;
}

export function sanitizePrintClassDetails(details: Record<string, unknown>): PrintClassDetailsV2 {
    const out: PrintClassDetailsV2 = {};
    const code = safeClassDetailText(details.code);
    if (code !== undefined) out.code = code;
    const level = safeClassDetailText(details.level);
    if (level !== undefined) out.level = level;
    const pool = safeClassDetailText(details.pool);
    if (pool !== undefined) out.pool = pool;
    const weekday = safeClassDetailInt(details.weekday, 1, 7);
    if (weekday !== undefined) out.weekday = weekday;
    if (typeof details.start_time === "string" && PRINT_DETAIL_TIME_SAFE.test(details.start_time)) {
        out.start_time = details.start_time;
    }
    if (typeof details.end_time === "string" && PRINT_DETAIL_TIME_SAFE.test(details.end_time)) {
        out.end_time = details.end_time;
    }
    const capacity = safeClassDetailInt(details.capacity, 0, 9999);
    if (capacity !== undefined) out.capacity = capacity;
    const registered = safeClassDetailInt(details.registered, 0, 9999);
    if (registered !== undefined) out.registered = registered;
    const waitlist = safeClassDetailInt(details.waitlist, 0, 9999);
    if (waitlist !== undefined) out.waitlist = waitlist;
    return out;
}

export const printUpdatesV2Api = {
    list: (sessionId: string, signal?: AbortSignal) =>
        request<{ updates: PrintUpdateV2[] }>(
            `/api/sessions/${encodeURIComponent(sessionId)}/print-updates`,
            signal ? { signal } : undefined,
        ),

    syncHashes: (sessionId: string, classes: PrintBaselineClassV2[], emptyHash?: string) =>
        request<{ revisions: Record<string, string> } | void>(
            `/api/sessions/${encodeURIComponent(sessionId)}/roster-hashes`,
            {
                method: "POST",
                body: {
                    include_revisions: true,
                    classes: classes.map((entry) => ({
                        class_id: entry.class_id,
                        hash_version: entry.hash_version,
                        roster_hash: entry.roster_hash,
                        class_details: sanitizePrintClassDetails(
                            entry.class_details as Record<string, unknown>,
                        ),
                    })),
                    ...(emptyHash !== undefined ? { empty_hash: emptyHash } : {}),
                },
            },
        ),

    resolve: (sessionId: string, updates: Array<{ class_id: string; revision: string }>) =>
        request<void>(
            `/api/sessions/${encodeURIComponent(sessionId)}/print-updates/resolve`,
            {
                method: "POST",
                body: {
                    updates: updates.map(({ class_id, revision }) => ({ class_id, revision })),
                },
            },
        ),
};

export type RequestAssignmentV2 = {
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

export type CreateRequestAssignmentV2 = Pick<
    RequestAssignmentV2,
    "program_id" | "centre_id" | "event_id" | "term" | "instructor_label"
>;

export const requestAssignmentsV2Api = {
    list: (filters?: { programId?: string; centreId?: string; term?: string; includeCentres?: boolean }) => {
        const params = new URLSearchParams();
        if (filters?.programId) params.set("programId", filters.programId);
        if (filters?.centreId) params.set("centreId", filters.centreId);
        if (filters?.term) params.set("term", filters.term);
        if (filters?.includeCentres) params.set("include", "centres");
        const query = params.toString();
        return request<{
            assignments: RequestAssignmentV2[];
            centres?: Array<Pick<MatchedSessionSummary, "centre_id" | "centre_name">>;
        }>(`/api/request-assignments${query ? `?${query}` : ""}`);
    },

    create: (body: CreateRequestAssignmentV2) =>
        request<{ assignment: RequestAssignmentV2 }>("/api/request-assignments", {
            method: "POST",
            body,
        }).then((res) => {
            notifyNotesDataWritten("assignments");
            return res;
        }),

    createBatch: async (assignments: CreateRequestAssignmentV2[]) => {
        const result = await request<{ assignments: Array<RequestAssignmentV2 | null> }>(
            "/api/request-assignments/batch",
            { method: "POST", body: { assignments } },
        );
        if (result.assignments.some(Boolean)) notifyNotesDataWritten("assignments");
        return result;
    },

    update: (
        id: string,
        body: { instructor_label?: string; term?: string; event_id?: string },
    ) =>
        request<{ assignment: RequestAssignmentV2 }>(
            `/api/request-assignments/${encodeURIComponent(id)}`,
            {
                method: "PATCH",
                body,
            },
        ).then((res) => {
            notifyNotesDataWritten("assignments");
            return res;
        }),

    remove: (id: string) =>
        request<void>(`/api/request-assignments/${encodeURIComponent(id)}`, {
            method: "DELETE",
        }).then((res) => {
            notifyNotesDataWritten("assignments");
            return res;
        }),
};
