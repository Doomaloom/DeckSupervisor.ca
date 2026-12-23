import { useAuth } from "../../../app/providers/AuthContext";
import { managesSwimming } from "../../../state/api/accounts/accountCapabilities";
import SwimmingTeams from "./SwimmingTeams";
import TeamSignInPrompt from "./TeamSignInPrompt.component";

export default function TeamPage() {
    const { user, profile, capabilities, loading, profileLoadFailed } = useAuth();
    if (loading || (user && !profile && !capabilities && !profileLoadFailed)) {
        return <p role="status">Loading teams…</p>;
    }
    if (!user) return <TeamSignInPrompt />;
    if (capabilities?.accountId !== user.id) {
        return <p role="status">Teams are unavailable for this account.</p>;
    }
    return <SwimmingTeams userId={user.id} canManage={managesSwimming(capabilities)} />;
}
