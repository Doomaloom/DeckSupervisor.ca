import {
    fetchCurrentTeams,
    fetchMemberTeams,
    fetchOwnedTeams,
    fetchSwimmingTeamPage,
    fetchTeamDetails,
    fetchTeamMembers,
} from "../../../lib/serverApi";
import { invalidateShared, onSharedInvalidated, sharedKey, sharedRead, type SharedReadOptions } from "../accounts/accountLoader";

// Names and membership stay out of Redux. Overlapping reads may share a
// request only for the same account, projection, management rights and team.
const TEAMS_RESOURCES = {
    current: "teams/current",
    owned: "teams/owned",
    member: "teams/member",
    details: "teams/details",
    members: "teams/members",
} as const;
export type TeamsResource = (typeof TEAMS_RESOURCES)[keyof typeof TEAMS_RESOURCES];

export const readCurrentTeams = (userId: string, options?: SharedReadOptions) =>
    sharedRead(sharedKey(userId, TEAMS_RESOURCES.current), () => fetchCurrentTeams(), options);
export const readSwimmingTeamPage = (userId: string, canManage: boolean, selected: string) =>
    sharedRead(
        sharedKey(userId, TEAMS_RESOURCES.current, JSON.stringify([canManage, selected])),
        () => fetchSwimmingTeamPage(canManage, selected),
    );

// Servers without the management projection return separate lists and panels.
export const readOwnedTeams = (userId: string, options?: SharedReadOptions) =>
    sharedRead(sharedKey(userId, TEAMS_RESOURCES.owned), () => fetchOwnedTeams(), options);
export const readMemberTeams = (userId: string, options?: SharedReadOptions) =>
    sharedRead(sharedKey(userId, TEAMS_RESOURCES.member), () => fetchMemberTeams(), options);
export const readTeamDetails = (userId: string, teamId: string, options?: SharedReadOptions) =>
    sharedRead(sharedKey(userId, TEAMS_RESOURCES.details, teamId), () => fetchTeamDetails(teamId), options);
export const readTeamMembers = (userId: string, teamId: string, options?: SharedReadOptions) =>
    sharedRead(sharedKey(userId, TEAMS_RESOURCES.members, teamId), () => fetchTeamMembers(teamId), options);

/**
 * A write changed team data: reads in flight for these resources are no longer joinable and mounted
 * readers (every `useCurrentTeam`) read the current teams again.
 */
export function invalidateTeams(userId: string, ...resources: TeamsResource[]) {
    for (const resource of resources) invalidateShared(userId, resource);
}

/** `useCurrentTeam` instances subscribe to reload their list when the current teams were invalidated. */
export const onCurrentTeamsInvalidated = (listener: () => void) =>
    onSharedInvalidated((resource) => {
        if (resource === TEAMS_RESOURCES.current) listener();
    });
