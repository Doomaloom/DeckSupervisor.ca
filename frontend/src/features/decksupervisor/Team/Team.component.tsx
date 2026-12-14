import TeamMemberView from "./TeamMemberView.component";

import TeamOwnerView from "./TeamOwnerView.component";

import TeamSignInPrompt from "./TeamSignInPrompt.component";
import { useTeamLogic } from "./Team.logic";
function TeamPage() {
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
