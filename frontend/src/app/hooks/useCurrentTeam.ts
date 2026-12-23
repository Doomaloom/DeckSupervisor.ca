import { useEffect, useState, useSyncExternalStore } from "react";
import { useAuth } from "../providers/AuthContext";
import type { CurrentTeam } from "../../lib/serverApi";
import { onCurrentTeamsInvalidated, readCurrentTeams } from "../../state/api/staffing/teams";
import {
    clearCurrentTeamId,
    getCurrentTeamId,
    onCurrentTeamChanged,
    setCurrentTeamId as saveCurrentTeamId,
} from "../../lib/storage/teamStorage";
import { getStorageScope, onStorageScopeChanged } from "../../lib/storage/storageScope";

function subscribeSelection(listener: () => void) {
    const stopTeam = onCurrentTeamChanged(listener);
    const stopScope = onStorageScopeChanged(listener);
    return () => {
        stopTeam();
        stopScope();
    };
}

function setCurrentTeamId(id: string) {
    if (id) saveCurrentTeamId(id);
    else clearCurrentTeamId();
}

export function useCurrentTeam(enabled = true) {
    const { isGuest, user, capabilities } = useAuth();
    const userId = enabled && !isGuest && user && capabilities?.accountId === user.id ? user.id : "";
    const selectedId = useSyncExternalStore(subscribeSelection, getCurrentTeamId);
    const [loaded, setLoaded] = useState<{ userId: string; teams: CurrentTeam[] }>();
    const [reload, setReload] = useState(0);

    useEffect(() => onCurrentTeamsInvalidated(() => setReload(n => n + 1)), []);

    useEffect(() => {
        setLoaded(undefined);
        if (!userId) return;
        let active = true;
        void readCurrentTeams(userId).then(data => {
            if (!active || getStorageScope() !== userId) return;
            const teams = data.teams ?? [];
            setLoaded({ userId, teams });

            // This endpoint returns every team. Reconcile the latest selection,
            // including changes made during the read, without fetching it again.
            const selected = getCurrentTeamId();
            if (!teams.some(team => team.id === selected)) {
                const fallback = teams[0]?.id ?? "";
                if (selected !== fallback) setCurrentTeamId(fallback);
            }
        }).catch(() => {
            if (!active) return;
            console.error("Failed to load teams");
            setLoaded({ userId, teams: [] });
        });
        return () => { active = false; };
    }, [userId, reload]);

    const current = loaded?.userId === userId ? loaded : undefined;
    const teams = current?.teams ?? [];
    const currentTeamId = enabled && (isGuest || userId) ? selectedId : "";
    return {
        teams,
        currentTeamId,
        currentTeam: teams.find(team => team.id === currentTeamId) ?? null,
        loading: !!userId && !current,
        setCurrentTeamId,
    };
}
