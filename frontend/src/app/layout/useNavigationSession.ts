import type { NavigationSession } from "./GroupedNavigation";
import { createContext, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useAuth } from "../providers/AuthContext";
import { onSessionDataWritten } from "../../lib/sessionDataEvents";
import { sessionsApi, type AccountCapabilities, type SwimmingSession, type SwimmingSessionLibrary } from "../../lib/serverApi";
import { getSessionSetup } from "../../lib/api/sessions/setup";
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

type SetupSnapshot = Awaited<ReturnType<typeof getSessionSetup>>;
type LibraryVisit = { key: string; selectedId?: string };
type Loaded = {
    capabilities: AccountCapabilities;
    revision: number;
    sessions: SwimmingSession[];
    failed?: boolean;
    libraryVisit?: LibraryVisit;
    librarySelection?: string;
    library?: SwimmingSessionLibrary;
    // The setup endpoint verifies a single session, not the whole library.
    only?: string;
    duplicateLabel?: boolean;
    opening?: { visit: string; snapshot: SetupSnapshot };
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

export function useNavigationSessionState(enabled: boolean, selectedId?: string, visit?: Visit): NavigationState {
    const { user, capabilities, loading, workflowCapabilities, registerBeforeSignOut } = useAuth();
    const [loaded, setLoaded] = useState<Loaded | null>(null);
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
    useEffect(() => {
        if (!enabled) return;
        return onSessionDataWritten((kind) => {
            if (kind === "session" || kind === "share") setRevision(value => value + 1);
        });
    }, [enabled]);
    const current = useSyncExternalStore(enabled && selectedId === undefined ? onCurrentSessionChanged : noSubscription, getCurrentSessionId);
    const selected = selectedId ?? current;
    const setupVisit = visit?.setup;
    const takeImportedSetup = visit?.takeImportedSetup;
    // Manage Sessions and Staff Notes both require the full library. Give
    // each visit and selection its own read, even on browser Back.
    const libraryVisit = useMemo(() => visit?.library ? { key: visit.library, selectedId } : undefined,
        [visit?.library, selectedId]);
    const ready = enabled && !!user && capabilities?.accountId === user.id && !loading;
    const active = ready && loaded && loaded.capabilities === capabilities && (!loaded.only || loaded.only === selected) &&
        (!libraryVisit || (loaded.libraryVisit === libraryVisit && loaded.librarySelection === selected))
        ? loaded : null;
    // Entering from Home or CSV needs one fresh access decision. The setup
    // snapshot already contains it. Manual visits within a verified session
    // leave the normal reload to the page, including Exit setup.
    const openingId = !active && setupVisit ? selected : undefined;
    const openingVisit = openingId ? setupVisit : undefined;
    const refresh = active?.revision !== revision;
    useEffect(() => {
        if (loaded && !active) setLoaded(null);
        else if (loaded?.opening && loaded.opening.visit !== setupVisit) setLoaded({ ...loaded, opening: undefined });
    }, [active, loaded, setupVisit]);
    useEffect(() => {
        if (!ready || !capabilities || !refresh) return;
        const controller = new AbortController();
        const cancel = () => controller.abort();
        const unregister = registerBeforeSignOut?.(cancel);
        const scope = { capabilities, revision, only: openingId, libraryVisit };
        async function load(): Promise<Loaded> {
            if (openingId && openingVisit) {
                // The import has already checked this account and revision
                // after the last write. Hand it off only to this live visit.
                await Promise.resolve();
                if (controller.signal.aborted) throw new Error("Navigation cancelled");
                const snapshot = takeImportedSetup?.(openingId, scope.capabilities) ??
                    await getSessionSetup(openingId, controller.signal);
                const { session, access } = snapshot.detail;
                if (session.id !== openingId) throw new Error("Session changed");
                const row = { ...session, ...access, access: access.mode };
                const opening = getSessionRole(row) === "Supervisor" ? { visit: openingVisit, snapshot } : undefined;
                return { ...scope, sessions: [row], duplicateLabel: ambiguous.current.has(openingId), opening };
            }
            // Keep the current editor mounted while refreshing after a write.
            const data = await sessionsApi.mine(controller.signal);
            return { ...scope, sessions: data.sessions ?? [], library: libraryVisit ? data : undefined };
        }
        // /mine covers every selection. A create may change the selection
        // while the post-write read is in flight, so share that same read.
        function finish(data: Loaded) {
            if (!controller.signal.aborted) setLoaded(libraryVisit
                ? { ...data, librarySelection: libraryVisit.selectedId ?? getCurrentSessionId() }
                : data);
        }
        void load().then(finish, () => finish({ ...scope, sessions: [], failed: true }));
        return () => {
            unregister?.();
            cancel();
        };
    }, [ready, capabilities, revision, refresh, openingId, openingVisit, libraryVisit, takeImportedSetup, registerBeforeSignOut]);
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
    // A CSV creator can be responsible for this session without a programme appointment.
    // Other supervisor and coverage routes still require the account-level workflow.
    const responsible = capabilities.emailConfirmed && row.access === "responsible";
    if (!role || !(role === "Instructor" ? workflowCapabilities.instructor : workflowCapabilities.supervisor || responsible)) {
        return { loading: false };
    }
    const label = sessionLabel(row);
    const duplicate = active.duplicateLabel || rows.some(item => item.id !== selected && sessionLabel(item) === label);
    const result: NavigationState = {
        loading: false,
        library: libraryVisit ? active.library : undefined,
        session: { role, id: selected, archived: !!row.archived_at, label: duplicate ? label + " · " + row.id : label },
    };
    if (!refresh && role === "Supervisor" && active.opening && active.opening.visit === setupVisit) {
        result.openingSetup = active.opening.snapshot;
        result.releaseSetup = () => setLoaded(value => value === active ? { ...value, opening: undefined } : value);
    }
    return result;
}
