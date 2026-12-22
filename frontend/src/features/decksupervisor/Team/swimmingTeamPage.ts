import type { SwimmingTeam, SwimmingTeamPage } from "../../../lib/serverApi";
import { SWIMMING } from "../../../state/api/accounts/accountCapabilities";
import {
    readMemberTeams,
    readOwnedTeams,
    readSwimmingTeamPage,
    readTeamDetails,
    readTeamMembers,
} from "../../../state/api/staffing/teams";

export async function loadSwimmingTeamPage(
    userId: string,
    canManage: boolean,
    selected: string,
    active: () => boolean,
): Promise<SwimmingTeamPage | undefined> {
    const response = await readSwimmingTeamPage(userId, canManage, selected);
    if (!active()) return;

    if ("management" in response) {
        const page = response.management;
        const team = page.teams.find(t => t.id === selected) ?? page.teams[0];
        if (
            (page.can_manage && !canManage) ||
            (team?.owner && !page.can_manage) ||
            page.panel?.team_id !== team?.id ||
            (!team?.owner && page.panel?.invites.length)
        ) {
            throw new Error("Unexpected team access");
        }
        return page;
    }

    // Older servers ignore include=management and send a plain list. Only that
    // successful response should trigger the old reads. A denial must propagate.
    if (!Array.isArray(response.teams)) throw new Error("Missing teams");
    const [owned, joined] = await Promise.all([
        canManage ? readOwnedTeams(userId) : { teams: [], centres: [] },
        readMemberTeams(userId),
    ]);
    if (!active()) return;
    const choices = new Map<string, SwimmingTeamPage["teams"][number]>();
    function addTeams(rows: SwimmingTeam[], owner: boolean) {
        for (const { id, name, program_id } of rows) {
            if (program_id === SWIMMING && !choices.has(id)) choices.set(id, { id, name, owner });
        }
    }
    addTeams(owned.teams, true);
    addTeams(joined.teams, false);

    const teams = [...choices.values()];
    const team = choices.get(selected) ?? teams[0];
    const page = { can_manage: canManage, teams, centres: owned.centres ?? [] };
    if (!team) return { ...page, panel: null };
    const [people, details] = await Promise.all([
        readTeamMembers(userId, team.id),
        team.owner ? readTeamDetails(userId, team.id) : null,
    ]);
    return {
        ...page,
        panel: { team_id: team.id, members: people.members, invites: details?.invites ?? [] },
    };
}
