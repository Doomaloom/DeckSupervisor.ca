import { request } from "../../http/request";
import { notifySessionDataWritten } from "../../sessionDataEvents";
import type { AccountProfile } from "../staffing/teams";
import type { InstructorSession } from "../staffing/instructor";
import type { CustomRosterGroupV2, RosterEditsV2 } from "../rosters/rosters";
import type { SchematicRecordV2 } from "../planning/schematicsV2";
import type { ResultsOpening } from "../results/results";
import type { SetupProgress } from "./setup";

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
    account_id?: string | null;
    account: AccountProfile | null;
    class_count: number;
};
export function fetchSessionInstructors(sessionId: string) {
    return request<{ instructors: SessionInstructor[] }>(
        `/api/sessions/${encodeURIComponent(sessionId)}/instructors`,
    );
}

export type SwimmingCentre = { id: string; name: string };
export type SwimmingPool = { id: string; name: string };

export type SwimmingSessionAccessSources = {
    linked?: boolean;
    supervisorWindowEnd?: string;
    instructorWindowEnd?: string;
    windowEnd?: string | null;
};

export type SwimmingSession = SwimmingSessionAccessSources & {
    finalLessonEnd?: string;
    id: string;
    program_id: string;
    centre_id: string;
    centre_name?: string | null;
    team_id: string | null;
    team_name?: string | null;
    season: string | null;
    year: number | null;
    weekday: number;
    start_date: string;
    end_date: string;
    start_time: string;
    end_time: string;
    archived_at?: string | null;
    revision: number;
    access?: string;
};

export type SwimmingSessionAccess = SwimmingSessionAccessSources & {
    mode: string;
};

export type SwimmingSessionInstructor = {
    id: string;
    session_id?: string;
    display_name: string;
    position: number;
    active: boolean;
    account_id: string | null;
    linked_at?: string | null;
};

export type SwimmingClass = {
    id?: string;
    session_id?: string;
    code: string;
    level: string;
    pool_id?: string | null;
    session_instructor_id: string;
    start_time: string;
    end_time: string;
    active?: boolean;
    assigned?: boolean;
    supervisor_covered?: boolean;
};

export type SwimmingSessionCreateInput = (
    | { csv?: boolean; centre_id: string; csv_facility?: never }
    | { csv: true; csv_facility: string; centre_id?: never }
) & {
    initial_schedule?: { classes: SwimmingClassInput[]; new_slots: number; centre_name: string };
    program_id: string;
    team_id?: string | null;
    season?: string | null;
    year?: number | null;
    weekday: number;
    start_date: string;
    end_date: string;
    start_time: string;
    end_time: string;
};

export type SwimmingSessionUpdateInput = {
    centre_id?: string;
    team_id?: string | null;
    season?: string | null;
    year?: number | null;
    weekday?: number;
    start_date?: string;
    end_date?: string;
    start_time?: string;
    end_time?: string;
    expected_revision: number;
};

export type SwimmingInstructorRosterEntry = {
    id?: string;
    display_name: string;
    position?: number;
};

export type SwimmingClassInput = {
    code: string;
    level: string;
    pool_id?: string | null;
    session_instructor_id: string;
    start_time: string;
    end_time: string;
};

export type SessionLinkAccount = {
    id: string;
    display_name: string | null;
};

const notifySessionWrite = <T>(promise: Promise<T>): Promise<T> =>
    promise.then((response) => {
        notifySessionDataWritten("session");
        return response;
    });

export type SessionPage = "rosters" | "print" | "report-cards" | "results";

export type ReportCardSnapshot = {
    revision: number;
    counts: { sessionInstructorId: string; count: number }[];
};

export type SwimmingSessionDetail = {
    session: SwimmingSession;
    // Creation only. IDs follow the CSV's new-N numbering, even if the
    // server returns the classes in a different order.
    initial_slots?: string[];
    access: SwimmingSessionAccess;
    instructors: SwimmingSessionInstructor[];
    classes: SwimmingClass[];
    pools: SwimmingPool[];
    // Page-specific reads may return a bare detail for legacy servers and
    // accounts outside the scope of the additional data.
    results?: ResultsOpening;
    edits?: RosterEditsV2;
    groups?: CustomRosterGroupV2[];
    print?: {
        progress: SetupProgress;
        record: SchematicRecordV2 | null;
        pending_updates: number;
    };
    report_cards?: {
        snapshot: ReportCardSnapshot;
        record: SchematicRecordV2 | null;
    };
};

export type SwimmingSessionLibrary = {
    sessions: SwimmingSession[];
    centres: SwimmingCentre[];
    assignments?: InstructorSession[];
};

export const sessionsApi = {
    mine: (signal?: AbortSignal, include?: "instructor") =>
        request<SwimmingSessionLibrary>(
            include === "instructor" ? "/api/sessions/mine?include=instructor" : "/api/sessions/mine",
            signal ? { signal } : undefined,
        ),
    current: (sessionId: string, signal?: AbortSignal, include?: SessionPage) =>
        request<SwimmingSessionDetail>(
            `/api/sessions/current/${encodeURIComponent(sessionId)}${include ? "?include=" + include : ""}`,
            signal ? { signal } : undefined,
        ),
    create: (body: SwimmingSessionCreateInput) =>
        notifySessionWrite(
            request<SwimmingSessionDetail | { session: SwimmingSession }>("/api/sessions", {
                method: "POST",
                body,
            }),
        ),
    update: (sessionId: string, body: SwimmingSessionUpdateInput) =>
        notifySessionWrite(
            request<{ session: SwimmingSession }>(
                `/api/sessions/${encodeURIComponent(sessionId)}`,
                {
                    method: "PATCH",
                    body,
                },
            ),
        ),
    archive: (sessionId: string) =>
        notifySessionWrite(
            request<void>(`/api/sessions/${encodeURIComponent(sessionId)}`, {
                method: "DELETE",
            }),
        ),
    csvLessons: (sessionId: string, expectedRevision: number) =>
        request<{ ok: true }>(`/api/sessions/${encodeURIComponent(sessionId)}/csv-lessons`, {
            method: "POST", body: { expected_revision: expectedRevision },
        }),
    saveCsvSchedule: (sessionId: string, classes: SwimmingClassInput[], newSlots: number, expectedRevision: number) =>
        notifySessionWrite(
            request<{ classes: SwimmingClass[]; slot_ids: string[]; revision: number }>(
                `/api/sessions/${encodeURIComponent(sessionId)}/csv-schedule`,
                { method: "PUT", body: { classes, new_slots: newSlots, expected_revision: expectedRevision } },
            ),
        ),
    async replaceInstructors(
        sessionId: string,
        roster: SwimmingInstructorRosterEntry[],
        expectedRevision: number,
        setupStep?: "instructors" | "schematic",
    ) {
        const path = `/api/sessions/${encodeURIComponent(sessionId)}/instructors`;
        const saved = await request<{
            instructors: SwimmingSessionInstructor[];
            revision?: number;
            progress?: SetupProgress;
        }>(setupStep ? path + "?setup=" + setupStep : path, {
            method: "PUT",
            body: { roster, expected_revision: expectedRevision },
        });
        notifySessionDataWritten("session", saved.progress ? { instructorSetupId: sessionId } : undefined);
        return saved;
    },
    linkInstructor: (
        sessionId: string,
        instructorId: string,
        accountId: string | null,
    ) =>
        notifySessionWrite(
            request<{ instructor?: SwimmingSessionInstructor }>(
                `/api/sessions/${encodeURIComponent(sessionId)}/instructors/${
                    encodeURIComponent(instructorId)
                }/link`,
                {
                    method: "PUT",
                    body: { account_id: accountId },
                },
            ),
        ),
    replaceClasses: (sessionId: string, classes: SwimmingClassInput[], expectedRevision: number) =>
        notifySessionWrite(
            request<{ classes: SwimmingClass[]; revision: number }>(
                `/api/sessions/${encodeURIComponent(sessionId)}/classes`,
                {
                    method: "PUT",
                    body: { classes, expected_revision: expectedRevision },
                },
            ),
        ),
    lookupLinkAccount: (sessionId: string, email: string) => {
        const params = new URLSearchParams({
            purpose: "session_link",
            context: sessionId,
            email,
        });
        return request<{ account: SessionLinkAccount }>(
            `/api/accounts/lookup?${params}`,
        );
    },
};
