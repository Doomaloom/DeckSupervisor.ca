import { type ReactNode } from "react";

import { useAuth } from "../../../app/providers/AuthContext";

export function useInstructorLayoutLogic({ children }: { children: ReactNode }) {
    const { user, isGuest, loading, capabilities, workflowCapabilities } = useAuth();
    if (loading) {
        return { view: "loading" as const };
    }
    if (!user || isGuest) {
        return { view: "signedOut" as const };
    }
    if (capabilities?.accountId !== user.id || !workflowCapabilities.instructor) {
        return { view: "unavailable" as const };
    }
    return { view: "ready" as const, children };
}
