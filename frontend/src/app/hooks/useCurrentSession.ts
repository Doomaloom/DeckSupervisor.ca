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

function guestSession(id: string): SessionRecord | null {
    const local = loadSessions().find(item => item.id === id);
    if (!local) return null;
    return {
        id: local.id,
        team_id: null,
        created_by: "",
        session_day: local.sessionDay,
        session_season: local.sessionSeason ?? null,
        session_year: local.sessionYear ?? (local.startDate ? new Date(local.startDate).getFullYear() : null),
        start_date: local.startDate ?? null,
        end_date: local.endDate ?? null,
        location: local.location ?? null,
        source_locations: local.sourceLocations ?? (local.location ? [local.location] : []),
        session_start_time24: local.sessionStartTime24 ?? null,
        session_end_time24: local.sessionEndTime24 ?? null,
        instructors: local.instructors ?? [],
    };
}

function sessionRecord({ session, instructors }: SwimmingSessionDetail): SessionRecord {
    return {
        id: session.id,
        team_id: session.team_id,
        created_by: "",
        session_day: ["", "Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"][session.weekday] ?? "",
        session_season: session.season,
        session_year: session.year,
        start_date: session.start_date,
        end_date: session.end_date,
        location: session.centre_name ?? null,
        source_locations: [],
        session_start_time24: session.start_time,
        session_end_time24: session.end_time,
        instructors: (instructors ?? []).map(item => ({ id: item.id, name: item.display_name })),
    };
}

function sessionAccess(mode: string): SessionAccess {
    switch (mode) {
        case "responsible":
        case "oversight":
        case "covering":
            return { mode, allowRosterEdits: true };
        case "linked":
            return { mode, allowRosterEdits: false };
        default:
            return { mode: "none", allowRosterEdits: false };
    }
}

export function useCurrentSession(options?: { enabled?: boolean; reload?: number; include?: SessionPage }) {
    const include = options?.include;
    const enabled = options?.enabled ?? true;
    const { isGuest, user, capabilities, loading: authLoading, profileLoadFailed } = useAuth();
    const [detail, setDetail] = useState<Detail | null>(null);
    const [session, setSession] = useState<SessionRecord | null>(null);
    const [access, setAccess] = useState<SessionAccess>({
        mode: "guest",
        allowRosterEdits: false,
    });
    const [loading, setLoading] = useState(true);
    const [facadeSessionId, setSessionId] = useState(() => getCurrentSessionId());
    const [refreshKey, setRefreshKey] = useState(0);
    // The storage event also fires on reselecting the same session, which requests a refresh.
    const store = useSessionStoreView();
    const sessionId = store.ready && store.session.kind === "selected" ? store.session.id : facadeSessionId;
    // The identity (generation and user) the record in state was read under; null while it did not come from the server.
    const [recordIdentity, setRecordIdentity] = useState<string | null>(null);
    const [recordSessionId, setRecordSessionId] = useState("");
    const verified = Boolean(user && capabilities?.accountId === user.id);
    const checkingAccount = !isGuest && !!user && !verified && !profileLoadFailed;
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
        setDetail(null);
        if (!enabled || authLoading || !sessionId || !user || !verified || isGuest) {
            const local = enabled && !authLoading && isGuest && !user;
            setRecordIdentity(null);
            setSession(local ? guestSession(sessionId) : null);
            setAccess({ mode: local ? "guest" : "none", allowRosterEdits: false });
            setLoading(enabled && (authLoading || checkingAccount));
            return;
        }

        const scope = { generation: store.generation, userId: user.id };
        const controller = new AbortController();
        const stale = () => controller.signal.aborted || generationRef.current !== scope.generation;
        setLoading(true);
        async function load() {
            try {
                // Skip superseded mounts before starting a potentially large page read.
                await Promise.resolve();
                if (stale()) return;
                // Navigation readers can share an in-flight request. A page owns its
                // larger response and must be able to cancel it when the user leaves.
                const data = include
                    ? await sessionsApi.current(sessionId, controller.signal, include)
                    : await loadCurrentSession(scope, sessionId);
                if (stale()) return;
                if (data.session?.id !== sessionId) throw new Error("Session changed.");
                setRecordIdentity(identityOf(scope.generation, scope.userId));
                setRecordSessionId(sessionId);
                setSession(sessionRecord(data));
                setAccess(sessionAccess(data.access.mode));
                setDetail(include === "results" ? sessionFields(data) : data);
            } catch (error) {
                if (stale() || isSupersededRead(error)) return;
                setRecordIdentity(null);
                setSession(null);
                setAccess({ mode: "none", allowRosterEdits: false });
            } finally {
                if (!stale()) setLoading(false);
            }
        }
        void load();
        return () => controller.abort();
    }, [enabled, authLoading, isGuest, user, verified, checkingAccount, store.generation, refreshKey, sessionId, options?.reload, include]);

    // Mask a stale record during render, before the effect starts the replacement read.
    const identityNow = user ? identityOf(store.generation, user.id) : null;
    const stale = recordIdentity !== null && (recordIdentity !== identityNow || recordSessionId !== sessionId);
    const hidden = !enabled || stale || authLoading || (!isGuest && !verified);
    return {
        sessionId,
        session: hidden ? null : session,
        detail: !hidden && !loading && verified && detail?.session.id === sessionId ? detail : null,
        access: hidden ? { mode: "none" as const, allowRosterEdits: false } : access,
        loading: enabled && (stale || loading || authLoading || checkingAccount),
    };
}
