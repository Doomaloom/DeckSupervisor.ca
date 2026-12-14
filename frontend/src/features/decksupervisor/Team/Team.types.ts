export type TeamEntry = {
    id: string;
    name: string;
    available_locations?: string[];
};

export type ProfileResult = {
    id: string;
    first_name: string;
    last_name: string;
    email: string;
};

export type InviteEntry = {
    id: string;
    invitee_id: string;
    status: string;
    profiles?: { first_name: string; last_name: string; email: string } | null;
};

export type MemberEntry = {
    user_id: string;
    role: string;
    profiles?: { first_name: string; last_name: string; email: string } | null;
};

export type SessionEntry = {
    id: string;
    team_id: string | null;
    session_day: string;
    session_season: string | null;
    session_year: number | null;
    start_date: string | null;
    end_date: string | null;
    session_start_time24: string | null;
    session_end_time24: string | null;
};
