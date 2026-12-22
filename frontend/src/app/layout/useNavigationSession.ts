import type { NavigationSession } from "./GroupedNavigation";
import { createContext, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useAuth } from "../providers/AuthContext";
import { onSessionDataWritten } from "../../lib/sessionDataEvents";
import { sessionsApi, type AccountCapabilities, type SwimmingSession, type SwimmingSessionLibrary } from "../../lib/serverApi";
import { getSessionSetup, type SetupSnapshot } from "../../lib/api/sessions/setup";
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

type LibraryVisit = { key: string; selectedId?: string };
type NavigationData = {
    capabilities: AccountCapabilities;
    revision: number;
    sessions: SwimmingSession[];
    failed?: boolean;
    libraryVisit?: LibraryVisit;
    librarySelection?: string;
    library?: SwimmingSessionLibrary;
    // A setup read verifies access to this session alone.
    onlySessionId?: string;
    duplicateLabel?: boolean;
    setupHandoff?: { visit: string; snapshot: SetupSnapshot };
};
type NavigationState = {
    session?: NavigationSession;
    loading: boolean;
    retry?: () => void;
    library?: SwimmingSessionLibrary;
    rememberLabels?: (rows: SwimmingSession[]) => void;
    openingSetup?: SetupSnapshot;
    releaseSetup?: () => void;
};
export const NavigationSessionContext = createContext<NavigationState>({ loading: false });

type Visit = {
    setup?: string;
    library?: string;
    takeImportedSetup?: (sessionId: string, account: AccountCapabilities) => SetupSnapshot | undefined;
};

function matchesVisit(
    data: NavigationData, capabilities: AccountCapabilities, selected: string, libraryVisit?: LibraryVisit,
) {
    if (data.capabilities !== capabilities) return false;
    if (data.onlySessionId && data.onlySessionId !== selected) return false;
    if (!libraryVisit) return true;
    return data.libraryVisit === libraryVisit && data.librarySelection === selected;
}

export function useNavigationSessionState(enabled: boolean, selectedId?: string, visit?: Visit): NavigationState {
    const { user, capabilities, loading, workflowCapabilities, registerBeforeSignOut } = useAuth();
    const [loaded, setLoaded] = useState<NavigationData | null>(null);
    const [revision, setRevision] = useState(0);
    // Keep only the IDs that need disambiguation. Home rows never grant
    // access to a new page, even when the same session was just selected.
    const ambiguous = useRef(new Set<string>());
    useEffect(() => { ambiguous.current.clear(); }, [capabilities]);
    const rememberLabels = useCallback((rows: SwimmingSession[]) => {
        const first = new Map<string, string>();
        const ids = new Set<string>();
        for (const row of rows) {
            const label = sessionLabel(row);
            const other = first.get(label);
            if (other && other !== row.id) ids.add(other).add(row.id);
            else first.set(label, row.id);
        }
        ambiguous.current = ids;
    }, []);
    const current = useSyncExternalStore(enabled && selectedId === undefined ? onCurrentSessionChanged : noSubscription, getCurrentSessionId);
    const selected = selectedId ?? current;
    const setupVisit = visit?.setup;
    const takeImportedSetup = visit?.takeImportedSetup;
    // Manage Sessions and Staff Notes both require the full library. Give
    // each visit and selection its own read, even on browser Back.
    const libraryVisit = useMemo(() => visit?.library ? { key: visit.library, selectedId } : undefined,
        [visit?.library, selectedId]);
    const ready = enabled && !!user && capabilities?.accountId === user.id && !loading;
    const active = ready && loaded && matchesVisit(loaded, capabilities, selected, libraryVisit)
        ? loaded : null;
    useEffect(() => {
        if (!enabled) return;
        return onSessionDataWritten((kind, detail) => {
            // Saving instructor names just verified this editor's access and
            // cannot change its session label. Other pages still need fresh lists.
            if (setupVisit && !libraryVisit && selected && detail?.instructorSetupId === selected) return;
            if (kind === "session" || kind === "share") setRevision(value => value + 1);
        });
    }, [enabled, setupVisit, libraryVisit, selected]);
    // Entering from Home or CSV needs one fresh access decision. The setup
    // snapshot already contains it. Manual visits within a verified session
    // leave the normal reload to the page, including Exit setup.
    const openingId = !active && setupVisit ? selected : undefined;
    const openingVisit = openingId ? setupVisit : undefined;
    const needsRefresh = active?.revision !== revision;
    useEffect(() => {
        if (loaded && !active) setLoaded(null);
        else if (loaded?.setupHandoff && loaded.setupHandoff.visit !== setupVisit) {
            setLoaded({ ...loaded, setupHandoff: undefined });
        }
    }, [active, loaded, setupVisit]);
    useEffect(() => {
        if (!ready || !capabilities || !needsRefresh) return;
        const controller = new AbortController();
        const { signal } = controller;
        const cancel = () => controller.abort();
        const unregister = registerBeforeSignOut?.(cancel);
        const scope = { capabilities, revision, onlySessionId: openingId, libraryVisit };

        async function load(): Promise<NavigationData> {
            if (!openingId || !openingVisit) {
                // Keep the current editor mounted while refreshing after a write.
                const library = await sessionsApi.mine(signal);
                return { ...scope, sessions: library.sessions ?? [], library: libraryVisit ? library : undefined };
            }

            // StrictMode can cancel this effect immediately. Let only the live
            // visit take the single-use result of the last verified CSV write.
            await Promise.resolve();
            if (signal.aborted) throw new Error("Navigation cancelled");
            const snapshot = takeImportedSetup?.(openingId, scope.capabilities) ?? await getSessionSetup(openingId, signal);
            const { session, access } = snapshot.detail;
            if (session.id !== openingId) throw new Error("Session changed");
            const row = { ...session, ...access, access: access.mode };
            return {
                ...scope,
                sessions: [row],
                duplicateLabel: ambiguous.current.has(openingId),
                setupHandoff: getSessionRole(row) === "Supervisor" ? { visit: openingVisit, snapshot } : undefined,
            };
        }

        function finish(data: NavigationData) {
            if (signal.aborted) return;
            if (!libraryVisit) return setLoaded(data);
            // A create can change the stored selection during a read. The
            // library covers every session, so use the selection at completion.
            const librarySelection = libraryVisit.selectedId ?? getCurrentSessionId();
            setLoaded({ ...data, librarySelection });
        }

        void load().then(finish, () => finish({ ...scope, sessions: [], failed: true }));
        return () => {
            unregister?.();
            cancel();
        };
    }, [ready, capabilities, revision, needsRefresh, openingId, openingVisit, libraryVisit, takeImportedSetup, registerBeforeSignOut]);
    const rows = active?.sessions ?? [];
    const now = useSessionAccessTime(rows);
    if (!active || !capabilities) return { loading: true, rememberLabels };
    if (active.failed) return { loading: false, retry: () => {
        setLoaded(null);
        setRevision(value => value + 1);
    } };
    const row = rows.find(item => item.id === selected);
    if (!row) return { loading: false };
    const role = getSessionRole(row, now);
    if (!role) return { loading: false };
    // A CSV creator can be responsible for this session without a programme appointment.
    // Other supervisor and coverage routes still require the account-level workflow.
    const responsible = capabilities.emailConfirmed && row.access === "responsible";
    const allowed = role === "Instructor" ? workflowCapabilities.instructor : workflowCapabilities.supervisor || responsible;
    if (!allowed) return { loading: false };
    const label = sessionLabel(row);
    const duplicate = active.duplicateLabel || rows.some(item => item.id !== selected && sessionLabel(item) === label);
    const result: NavigationState = {
        loading: false,
        library: libraryVisit ? active.library : undefined,
        session: { role, id: selected, archived: !!row.archived_at, label: duplicate ? label + " · " + row.id : label },
    };
    const handoff = active.setupHandoff;
    if (!needsRefresh && role === "Supervisor" && handoff && handoff.visit === setupVisit) {
        result.openingSetup = handoff.snapshot;
        // A late release from the previous page must leave a newer handoff intact.
        result.releaseSetup = () => setLoaded(value => value === active ? { ...value, setupHandoff: undefined } : value);
    }
    return result;
}
