import { request } from "../../http/request";

export type CurrentTeam = { id: string; name: string; available_locations: string[] };
type TeamMember = { account_id: string; first_name: string | null; last_name: string | null };
type TeamInvite = { id: string; invitee_account_id: string };
export type SwimmingTeam = { id: string; name: string; program_id: string; centres: string[] };
export type TeamCentre = { id: string; name: string };
export type TeamLookup = { id: string; display_name: string };
export type SwimmingTeamPage = {
    can_manage: boolean;
    teams: Array<{ id: string; name: string; owner: boolean }>;
    centres: TeamCentre[];
    panel: {
        team_id: string;
        members: TeamMember[];
        invites: TeamInvite[];
    } | null;
};

export function fetchCurrentTeams() {
    return request<{ teams: CurrentTeam[] }>("/api/teams/current");
}

export function fetchSwimmingTeamPage(canManage: boolean, selected: string) {
    const query = new URLSearchParams({ include: "management" });
    if (canManage) query.set("manage", "1");
    if (selected) query.set("selected", selected);
    return request<{ management: SwimmingTeamPage } | { teams: unknown[] }>(`/api/teams/current?${query}`);
}

export function lookupTeamAccount(teamId: string, email: string) {
    const params = new URLSearchParams({ purpose: "team_invite", context: teamId, email });
    return request<{ account: TeamLookup }>(`/api/accounts/lookup?${params}`);
}

export function fetchOwnedTeams() {
    return request<{ teams: SwimmingTeam[]; centres?: TeamCentre[] }>("/api/teams/owned");
}

export function fetchMemberTeams() {
    return request<{ teams: SwimmingTeam[] }>("/api/teams/member");
}

export function fetchTeamDetails(teamId: string) {
    return request<{ team: SwimmingTeam; invites: TeamInvite[] }>(
        `/api/teams/${encodeURIComponent(teamId)}/details`,
    );
}

export function createTeam(body: { name: string; program_id: string; centre_ids: string[] }) {
    return request<{ team: SwimmingTeam }>("/api/teams", { method: "POST", body });
}

export function updateTeam(teamId: string, body: { name: string }) {
    return request<{ team: SwimmingTeam }>(
        `/api/teams/${encodeURIComponent(teamId)}`,
        {
            method: "PATCH",
            body,
        },
    );
}

export function fetchTeamMembers(teamId: string) {
    return request<{ members: TeamMember[] }>(
        `/api/teams/${encodeURIComponent(teamId)}/members`,
    );
}

export function createTeamInvite(teamId: string, inviteeId: string) {
    return request<{ invite: TeamInvite }>(
        `/api/teams/${encodeURIComponent(teamId)}/invites`,
        {
            method: "POST",
            body: { invitee_id: inviteeId },
        },
    );
}

export function acceptTeamInvite(inviteId: string) {
    return request<void>(
        `/api/team-invites/${encodeURIComponent(inviteId)}/accept`,
        { method: "POST" },
    );
}

export function declineTeamInvite(inviteId: string) {
    return request<void>(
        `/api/team-invites/${encodeURIComponent(inviteId)}/decline`,
        { method: "POST" },
    );
}

export function revokeTeamInvite(inviteId: string) {
    return request<void>(
        `/api/team-invites/${encodeURIComponent(inviteId)}/revoke`,
        { method: "POST" },
    );
}

export function removeTeamMember(teamId: string, userId: string) {
    return request<void>(
        `/api/teams/${encodeURIComponent(teamId)}/members/${
            encodeURIComponent(userId)
        }`,
        { method: "DELETE" },
    );
}
