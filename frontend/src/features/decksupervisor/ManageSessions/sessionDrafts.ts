import {
    type SwimmingCentre,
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
    savedName?: string;
    link_account_id?: string;
    choice?: { id?: string; detail: string };
    id?: string;
    display_name: string;
    account_id: string | null;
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

export function instructorDrafts(rows: SwimmingSessionInstructor[]): EditableInstructorRow[] {
    return rows
        .filter(row => row.active !== false)
        .sort((a, b) => a.position - b.position)
        .map(row => ({
            clientKey: `inst-${row.id}`,
            id: row.id,
            savedName: row.display_name,
            display_name: row.display_name,
            account_id: row.account_id ?? null,
        }));
}
