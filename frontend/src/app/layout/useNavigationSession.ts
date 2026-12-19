import type { NavigationSession } from "./GroupedNavigation";
import { createContext, useEffect, useState, useSyncExternalStore } from "react";
import { useAuth } from "../providers/AuthContext";
import { onSessionDataWritten } from "../../lib/sessionDataEvents";
import { sessionsApi, type SwimmingSession } from "../../lib/serverApi";
import { getCurrentSessionId, onCurrentSessionChanged } from "../../lib/storage/sessionStorage";
import { getSessionRole, useSessionAccessTime } from "../../shared/session/sessionAccess";
import { formatSessionTimeRange } from "../../shared/session/sessionLabels";
import { getWeekdayLabel, normalizeTimeInput } from "../../features/decksupervisor/session-management/utils/swimmingSessions";

function sessionLabel(row: SwimmingSession) {
    const hours = formatSessionTimeRange(normalizeTimeInput(row.start_time), normalizeTimeInput(row.end_time));
    return [row.centre_name, row.season, row.year, row.start_date, getWeekdayLabel(row.weekday), hours, row.team_name]
        .filter(Boolean).join(" · ") || row.id;
}

const noSubscription = () => () => {};

export function useNavigationSession(enabled: boolean): NavigationSession | undefined {
    return useNavigationSessionState(enabled).session;
}

type NavigationState = { session?: NavigationSession; loading: boolean; retry?: () => void };
export const NavigationSessionContext = createContext<NavigationState>({ loading: false });

export function useNavigationSessionState(enabled: boolean, selectedId?: string): NavigationState {
    const { user, capabilities, loading, workflowCapabilities, registerBeforeSignOut } = useAuth();
    const [loaded, setLoaded] = useState<{ userId: string; sessions: SwimmingSession[]; failed?: boolean } | null>(null);
    const [revision, setRevision] = useState(0);
    useEffect(() => {
        if (!enabled) return;
        return onSessionDataWritten((kind) => {
            if (kind === "session" || kind === "share") setRevision((value) => value + 1);
        });
    }, [enabled]);
    const current = useSyncExternalStore(enabled && selectedId === undefined ? onCurrentSessionChanged : noSubscription, getCurrentSessionId);
    const selected = selectedId ?? current;
    useEffect(() => {
        if (!enabled || !user || capabilities?.accountId !== user.id || loading) { setLoaded(null); return; }
        const controller = new AbortController();
        const cancel = () => controller.abort();
        const unregister = registerBeforeSignOut?.(cancel);
        // Keep the current editor mounted while refreshing after a write.
        void sessionsApi.mine(controller.signal).then((data) => {
            if (!controller.signal.aborted) setLoaded({ userId: user.id, sessions: data.sessions ?? [] });
        }).catch(() => { if (!controller.signal.aborted) setLoaded({ userId: user.id, sessions: [], failed: true }); });
        return () => {
            unregister?.();
            cancel();
        };
    }, [enabled, user?.id, capabilities, loading, revision, registerBeforeSignOut]);
    const rows = loaded && loaded.userId === user?.id ? loaded.sessions : [];
    const now = useSessionAccessTime(rows);
    if (!enabled || !user || capabilities?.accountId !== user.id || loading || loaded?.userId !== user.id) return { loading: true };
    if (loaded.failed) return { loading: false, retry: () => {
        setLoaded(null);
        setRevision(value => value + 1);
    } };
    const row = rows.find(item => item.id === selected);
    if (!row) return { loading: false };
    const role = getSessionRole(row, now);
    // A CSV creator can be responsible for this session without a programme appointment.
    // Other supervisor and coverage routes still require the account-level workflow.
    const responsible = capabilities.emailConfirmed && row.access === "responsible";
    if (!role || !(role === "Instructor" ? workflowCapabilities.instructor : workflowCapabilities.supervisor || responsible)) {
        return { loading: false };
    }
    const label = sessionLabel(row);
    const duplicate = rows.some(item => item.id !== selected && sessionLabel(item) === label);
    return { loading: false, session: { role, id: selected, archived: !!row.archived_at, label: duplicate ? label + " · " + row.id : label } };
}
