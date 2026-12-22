import {
    fetchCurrentTeams,
    fetchMemberTeams,
    fetchOwnedTeams,
    fetchSwimmingTeamPage,
    fetchTeamDetails,
    fetchTeamMembers,
} from "../../../lib/serverApi";
import { invalidateShared, onSharedInvalidated, sharedKey, sharedRead, type SharedReadOptions } from "../accounts/accountLoader";

/**
 * Team reads: current teams (the working set of every page), owned teams, member teams, one team's
 * invitations and members, one team's member list for sharing.
 *
 * Classification (plan F3 "Allowed data", F5 row 1): NONE of these goes into Redux.
 * - Team metadata in the responses is `id`, `name`, `available_locations` (and, for details and members,
 *   `profiles` with first name, last name and email). The server sends no count, role flag or timestamp
 *   that is not already inside those rows, so there is no metadata-only projection worth caching.
 * - A team name and the location list are user-entered text and can hold a person's name (a team named
 *   after its owner is common). The plan lists "names, contacts, membership details" under private
 *   services and allows RTK Query only for reviewed ids, counts, timestamps and flags.
 * So the complete responses sit in the shared loader (accountLoader.ts): concurrent identical reads are one
 * request, nothing is kept once a read settles, a read of one account is never joined by another account.
 */
export const TEAMS_RESOURCES = {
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
