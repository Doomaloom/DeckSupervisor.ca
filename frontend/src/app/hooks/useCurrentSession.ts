import { useEffect, useRef, useState } from "react";
import { useAuth } from "../providers/AuthContext";
import { sessionsApi, type SessionPage, type SwimmingSessionDetail } from "../../lib/serverApi";
import { isSupersededRead, loadCurrentSession } from "../../state/api/sessions/sessionsLoader";
import { useSessionStoreView } from "../../state/api/sessions/sessionsScope";
import {
    getCurrentSessionId,
    loadSessions,
    onCurrentSessionChanged,
} from "../../lib/storage/sessionStorage";
import { onStorageScopeChanged } from "../../lib/storage/storageScope";

export type SessionRecord = {
    id: string;
    team_id: string | null;
    created_by: string;
    session_day: string;
    session_season: string | null;
    session_year: number | null;
    start_date: string | null;
    end_date: string | null;
    location: string | null;
    source_locations: string[];
    session_start_time24: string | null;
    session_end_time24: string | null;
    instructors: { id?: string; name: string }[];
};

export type SessionAccess = {
    mode: "guest" | "owner" | "shared" | "none" | "responsible" | "oversight" | "linked" | "covering";
    allowRosterEdits: boolean;
    shareDate?: string;
};

const identityOf = (generation: number, userId: string) => `${generation}:${userId.toLowerCase()}`;

type ResultsOpening = SwimmingSessionDetail["results"];
type Detail = Omit<SwimmingSessionDetail, "results"> & { takeResults?: () => ResultsOpening };

// Keep the private results out of the reusable session fields. Only the
// first live Results reader may take them, even when StrictMode remounts.
function sessionFields({ results, ...detail }: SwimmingSessionDetail): Detail {
    if (!results || detail.access.mode !== "responsible" || detail.session.archived_at) return detail;
    return { ...detail, takeResults: () => {
        const opening = results;
        results = undefined;
        return opening;
    } };
}

export function useCurrentSession(options?: { enabled?: boolean; reload?: number; include?: SessionPage }) {
    const include = options?.include;
    const enabled = options?.enabled ?? true;
    const { isGuest, user, capabilities, loading: authLoading } = useAuth();
    const [detail, setDetail] = useState<Detail | null>(null);
    const [session, setSession] = useState<SessionRecord | null>(null);
    const [access, setAccess] = useState<SessionAccess>({
        mode: "guest",
        allowRosterEdits: false,
    });
    const [loading, setLoading] = useState(true);
    const [facadeSessionId, setSessionId] = useState(() => getCurrentSessionId());
    const [refreshKey, setRefreshKey] = useState(0);
    // Readers of the session channel go through the store selection once it is ready (identity resolved and the
    // storage scope's selections read). Until then, and whenever the store cannot represent the selection
    // (none, unrepresentable), the facade's own value serves, as before. The store follows the same two events
    // the facade listens to, so the values agree; the refresh trigger stays the facade's counter, bumped by the
    // same events (a same-id reselection included). A trigger taken from the store's revision would also fire
    // at the unloaded to loaded steps of a sign-in, which never started a read.
    const store = useSessionStoreView();
    const sessionId = store.ready && store.session.kind === "selected" ? store.session.id : facadeSessionId;
    // The identity (generation and user) the record in state was read under; null while it did not come from the server.
    const [recordIdentity, setRecordIdentity] = useState<string | null>(null);
    const [recordSessionId, setRecordSessionId] = useState("");
    const detailGeneration = capabilities ? store.generation : undefined;
    const generationRef = useRef(store.generation);
    generationRef.current = store.generation;

    useEffect(() => {
        const unsubscribe = onCurrentSessionChanged((id) => {
            setSessionId(id);
            setRefreshKey((value) => value + 1);
        });
        const scopeUnsubscribe = onStorageScopeChanged(() => {
            setSessionId(getCurrentSessionId());
            setRefreshKey((value) => value + 1);
        });
        return () => {
            unsubscribe();
            scopeUnsubscribe();
        };
    }, []);

    useEffect(() => {
        let active = true;
        const controller = new AbortController();
        const load = async () => {
            setDetail(null);
            if (!enabled) {
                if (active) {
                    setRecordIdentity(null);
                    setSession(null);
                    setAccess({
                        mode: isGuest ? "guest" : "none",
                        allowRosterEdits: false,
                    });
                    setLoading(false);
                }
                return;
            }
            setLoading(true);
            if (authLoading) { setSession(null); setAccess({ mode: "none", allowRosterEdits: false }); return; }
            if (!sessionId) {
                if (active) {
                    setRecordIdentity(null);
                    setSession(null);
                    setAccess({
                        mode: isGuest ? "guest" : "none",
                        allowRosterEdits: false,
                    });
                    setLoading(false);
                }
                return;
            }

            if (isGuest || !user) {
                const localSessions = loadSessions();
                const local = localSessions.find((item) =>
                    item.id === sessionId
                );
                if (active) {
                    setRecordIdentity(null);
                    setSession(
                        local
                            ? {
                                id: local.id,
                                team_id: null,
                                created_by: "",
                                session_day: local.sessionDay,
                                session_season: local.sessionSeason ?? null,
                                session_year: local.sessionYear ??
                                    (local.startDate
                                        ? new Date(local.startDate)
                                            .getFullYear()
                                        : null),
                                start_date: local.startDate ?? null,
                                end_date: local.endDate ?? null,
                                location: local.location ?? null,
                                source_locations: local.sourceLocations ??
                                    (local.location ? [local.location] : []),
                                session_start_time24:
                                    local.sessionStartTime24 ?? null,
                                session_end_time24: local.sessionEndTime24 ??
                                    null,
                                instructors: local.instructors ?? [],
                            }
                            : null,
                    );
                    setAccess({ mode: "guest", allowRosterEdits: false });
                    setLoading(false);
                }
                return;
            }

            // A record that was read under another identity (an earlier generation or user) is never shown for this
            // one: it is dropped when the read for the new identity starts, not when its answer arrives.
            const scope = { generation: generationRef.current, userId: user.id };
            const identity = identityOf(scope.generation, scope.userId);
            try {
                if (capabilities !== undefined) {
                    // Skip a superseded mount (including StrictMode's first effect)
                    // before dispatching a potentially large page read.
                    await Promise.resolve();
                    if (!active || generationRef.current !== scope.generation) return;
                    const data = await sessionsApi.current(sessionId, controller.signal, include);
                    if (!active || generationRef.current !== scope.generation) return;
                    const row = data.session;
                    if (row.id !== sessionId) throw new Error("Session changed.");
                    setDetail(include === "results" ? sessionFields(data) : data);
                    const mode = ["responsible", "oversight", "linked", "covering"].includes(data.access.mode)
                        ? data.access.mode as SessionAccess["mode"] : "none";
                    setRecordIdentity(identity);
                    setRecordSessionId(sessionId);
                    setSession({ id: row.id, team_id: row.team_id, created_by: "", session_day: ["", "Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"][row.weekday] ?? "", session_season: row.season, session_year: row.year, start_date: row.start_date, end_date: row.end_date, location: row.centre_name ?? null, source_locations: [], session_start_time24: row.start_time, session_end_time24: row.end_time, instructors: (data.instructors ?? []).map((item) => ({ id: item.id, name: item.display_name })) });
                    setAccess({ mode, allowRosterEdits: mode === "responsible" || mode === "oversight" || mode === "covering" });
                    setLoading(false);
                    return;
                }
                const data = await loadCurrentSession(scope, sessionId);
                if (!active) {
                    return;
                }
                if (!data.session) {
                    setRecordIdentity(null);
                    setSession(null);
                    setAccess({ mode: "none", allowRosterEdits: false });
                    setLoading(false);
                    return;
                }
                setRecordIdentity(identity);
                setRecordSessionId(sessionId);
                setSession(data.session as SessionRecord);
                setAccess(data.access);
                setLoading(false);
                return;
            } catch (error) {
                // Superseded by an identity change: the effect re-runs for the new identity; nothing is shown meanwhile (masked).
                if (!active || isSupersededRead(error)) return;
                setRecordIdentity(null);
                setDetail(null);
                setSession(null);
                setAccess({ mode: "none", allowRosterEdits: false });
                setLoading(false);
                return;
            }
        };

        void load();
        return () => {
            active = false;
            controller.abort();
        };
    }, [enabled, isGuest, refreshKey, sessionId, user, capabilities, authLoading, detailGeneration, options?.reload, include]);

    // A record read under another identity is never shown for this one, not even for the render between the identity
    // change and the effect that starts the new read.
    const identityNow = user ? identityOf(store.generation, user.id) : null;
    const stale = (recordIdentity !== null && recordIdentity !== identityNow) || (recordIdentity !== null && recordSessionId !== sessionId) || authLoading;
    return {
        sessionId,
        session: stale ? null : session,
        // The class list, instructors and permissions came from this same read.
        // Keep them in component state only and mask them on any scope change.
        detail: enabled && !stale && !loading && !isGuest && user && capabilities?.accountId === user.id &&
            detail?.session.id === sessionId ? detail : null,
        access: stale ? { mode: "none" as const, allowRosterEdits: false } : access,
        loading: stale || loading,
    };
}
