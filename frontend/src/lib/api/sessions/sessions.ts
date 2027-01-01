import { request } from "../../http/request";
import { notifySessionDataWritten } from "../../sessionDataEvents";
import type { InstructorSession } from "../staffing/instructor";
import type { CustomRosterGroup } from "../rosters/customRosters";
import type { RosterEdits } from "../rosters/rosterEdits";
import type { SchematicRecord } from "../planning/schematics";
import type { ResultsOpening } from "../results/results";
import type { SetupProgress } from "./setup";

export function fetchTeamSessions(teamId: string) {
    return request<{ sessions: SwimmingSession[] }>(
        `/api/teams/${encodeURIComponent(teamId)}/sessions`,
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
    requested_instructor_label?: string;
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
    | { centre_id: string; csv_facility?: never }
    | { csv_facility: string; centre_id?: never }
) & {
    csv: true;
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
    link_account_id?: string;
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

export type InstructorQuery =
    | { names: string[]; name?: never; email?: never }
    | { name: string; names?: never; email?: never }
    | { email: string; names?: never; name?: never };

export type InstructorMatch = {
    id: string | null; // Missing when the visible details cannot disambiguate accounts.
    display_name: string;
    detail?: string;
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
    // Extra fields depend on the requested page and the caller’s access.
    results?: ResultsOpening;
    edits?: RosterEdits;
    groups?: CustomRosterGroup[];
    print?: {
        progress: SetupProgress;
        record: SchematicRecord | null;
        pending_updates: number;
    };
    report_cards?: {
        snapshot: ReportCardSnapshot;
        record: SchematicRecord | null;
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
    instructorMatches: (body: InstructorQuery, signal: AbortSignal) =>
        request<{ accounts: InstructorMatch[] }>("/api/accounts/instructor-matches", { method: "POST", body, signal }),
    searchInstructorAccounts: (sessionId: string, name: string, signal: AbortSignal) => {
        const params = new URLSearchParams({ purpose: "session_link", context: sessionId, name });
        return request<{ accounts: InstructorMatch[] }>(`/api/accounts/lookup?${params}`, { signal });
    },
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
