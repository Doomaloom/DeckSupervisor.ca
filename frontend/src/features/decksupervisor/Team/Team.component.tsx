import TeamMemberView from "./TeamMemberView.component";

import TeamOwnerView from "./TeamOwnerView.component";

import TeamSignInPrompt from "./TeamSignInPrompt.component";
import { useTeamLogic } from "./Team.logic";
import { useAuth } from "../../../app/providers/AuthContext";
import { managesSwimming } from "../../../state/api/accounts/accountCapabilities";
import SwimmingTeams from "./SwimmingTeams";

function TeamPage() {
    const { user, capabilities, loading, accountType } = useAuth();
    if (loading || (user && accountType === null && !capabilities)) return <p role="status">Loading teams…</p>;
    if (user && capabilities) {
        return <SwimmingTeams key={user.id} userId={user.id} canManage={managesSwimming(capabilities)} />;
    }
    return <LegacyTeamPage />;
}

function LegacyTeamPage() {
    const viewModel = useTeamLogic();
    if (viewModel.view === "hidden") {
        return <TeamSignInPrompt />;
    }
    if (viewModel.view === "ready") {
        return <TeamMemberView viewModel={viewModel} />;
    }
    return <TeamOwnerView viewModel={viewModel} />;
}

export default TeamPage;
