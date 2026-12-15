import { useEffect, useRef, useState } from "react";
import { useAuth } from "./AuthContext";
import { isSupersededRead, loadCurrentSession } from "../state/api/sessionsLoader";
import { useSessionStoreView } from "../state/api/sessionsScope";
import {
    getCurrentSessionId,
    loadSessions,
    onCurrentSessionChanged,
} from "../lib/storage/sessionStorage";
import { onStorageScopeChanged } from "../lib/storage/storageScope";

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
    mode: "guest" | "owner" | "shared" | "none";
    allowRosterEdits: boolean;
    shareDate?: string;
};

const identityOf = (generation: number, userId: string) => `${generation}:${userId.toLowerCase()}`;

export function useCurrentSession(options?: { enabled?: boolean }) {
    const enabled = options?.enabled ?? true;
    const { isGuest, user } = useAuth();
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
        const load = async () => {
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
                const data = await loadCurrentSession(scope, sessionId);
                if (!active) {
                    return;
                }
                if (!data.session) {
                    setSession(null);
                    setAccess({ mode: "none", allowRosterEdits: false });
                    setLoading(false);
                    return;
                }
                setRecordIdentity(identity);
                setSession(data.session as SessionRecord);
                setAccess(data.access);
                setLoading(false);
                return;
            } catch (error) {
                // Superseded by an identity change: the effect re-runs for the new identity; nothing is shown meanwhile (masked).
                if (isSupersededRead(error)) {
                    return;
                }
                setSession(null);
                setAccess({ mode: "none", allowRosterEdits: false });
                setLoading(false);
                return;
            }
        };

        void load();
        return () => {
            active = false;
        };
    }, [enabled, isGuest, refreshKey, sessionId, user]);

    // A record read under another identity is never shown for this one, not even for the render between the identity
    // change and the effect that starts the new read.
    const identityNow = user ? identityOf(store.generation, user.id) : null;
    const stale = recordIdentity !== null && recordIdentity !== identityNow;
    return {
        sessionId,
        session: stale ? null : session,
        access: stale ? { mode: "none" as const, allowRosterEdits: false } : access,
        loading: stale || loading,
    };
}
