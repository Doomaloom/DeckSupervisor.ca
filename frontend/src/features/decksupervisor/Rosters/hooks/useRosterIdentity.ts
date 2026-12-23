import { useAuth } from "../../../../app/providers/AuthContext";
import { usePrivateWorkspace } from "../../../../app/providers/PrivateWorkspaceContext";

// An account switch can leave either capabilities or the private workspace
// on the previous account for one render. Neither may authorize roster work.
export function useRosterIdentity() {
    const auth = useAuth();
    const workspace = usePrivateWorkspace();
    const { user, capabilities, loading } = auth;
    const isGuest = !loading && auth.isGuest && !user && !workspace.accountId;
    const matchingWorkspace = !workspace.accountId || workspace.accountId === user?.id;
    const accountId =
        !loading && !auth.isGuest && user && capabilities?.accountId === user.id && matchingWorkspace
            ? user.id
            : null;
    const locked = workspace.isLocked || (!isGuest && !accountId);
    return { auth, workspace, accountId, isGuest, locked };
}
