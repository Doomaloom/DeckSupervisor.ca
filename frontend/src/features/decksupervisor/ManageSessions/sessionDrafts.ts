import {
    type SwimmingCentre,
    type SwimmingClass,
    type SwimmingSession,
    type SwimmingSessionInstructor,
} from "../../../lib/serverApi";
import { normalizeTimeInput } from "../session-management/utils/swimmingSessions";

export type TeamOption = { id: string; name: string };

export type SessionDraft = {
    centre_id: string;
    team_id: string;
    season: string;
    year: string;
    weekday: string;
    start_date: string;
    end_date: string;
    start_time: string;
    end_time: string;
};

export type EditableInstructorRow = {
    clientKey: string;
    id?: string;
    display_name: string;
    account_id: string | null;
};

export type EditableClassRow = {
    original?: SwimmingClass;
    clientKey: string;
    code: string;
    level: string;
    session_instructor_id: string;
    start_time: string;
    end_time: string;
    pool_id: string;
};

export function emptyDraft(centres: SwimmingCentre[]): SessionDraft {
    return {
        centre_id: centres[0]?.id ?? "",
        team_id: "",
        season: "",
        year: "",
        weekday: "1",
        start_date: "",
        end_date: "",
        start_time: "09:00",
        end_time: "11:00",
    };
}

export function draftFromSession(session: SwimmingSession): SessionDraft {
    return {
        centre_id: session.centre_id,
        team_id: session.team_id ?? "",
        season: session.season ?? "",
        year: session.year ? String(session.year) : "",
        weekday: String(session.weekday || 1),
        start_date: session.start_date ?? "",
        end_date: session.end_date ?? "",
        start_time: normalizeTimeInput(session.start_time),
        end_time: normalizeTimeInput(session.end_time),
    };
}

// Both manual creation and editing translate blank fields the same way.
export function sessionFields(draft: SessionDraft) {
    return {
        centre_id: draft.centre_id,
        team_id: draft.team_id || null,
        season: draft.season || null,
        year: draft.year.trim() ? Number(draft.year) : null,
        weekday: Number(draft.weekday),
        start_date: draft.start_date,
        end_date: draft.end_date,
        start_time: draft.start_time,
        end_time: draft.end_time,
    };
}

export function instructorDraft(row: SwimmingSessionInstructor, index: number): EditableInstructorRow {
    return {
        clientKey: `inst-${index}-${row.id}`,
        id: row.id,
        display_name: row.display_name,
        account_id: row.account_id ?? null,
    };
}

export function classDraft(row: SwimmingClass, index: number): EditableClassRow {
    return {
        original: row,
        clientKey: `cls-${index}-${row.id ?? row.code}`,
        code: row.code,
        level: row.level,
        session_instructor_id: row.session_instructor_id,
        start_time: normalizeTimeInput(row.start_time),
        end_time: normalizeTimeInput(row.end_time),
        pool_id: row.pool_id ?? "",
    };
}
