import { loadSessions } from "../../../lib/storage/sessionStorage";
import { getStorageScope } from "../../../lib/storage/storageScope";
import { useCurrentSessionScopeSync } from "../session-management/hooks/useCurrentSessionScopeSync";

export function useManageSessionsLogic() {
    const scope = useCurrentSessionScopeSync();
    const sessions = getStorageScope() === "guest" ? loadSessions() : [];
    const currentSession = sessions.find((session) => session.id === scope.currentSessionId);
    return { currentSession, scope };
}
