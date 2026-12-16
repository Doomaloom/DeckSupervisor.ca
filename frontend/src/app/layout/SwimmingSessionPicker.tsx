import { useEffect, useState } from "react";
import { useAuth } from "../providers/AuthContext";
import { useDay } from "../providers/DayContext";
import { onSessionDataWritten } from "../../lib/sessionDataEvents";
import { sessionsApi, type SwimmingSession } from "../../lib/serverApi";
import { getCurrentSessionId, onCurrentSessionChanged, setCurrentSessionId } from "../../lib/storage/sessionStorage";
import { getSessionAccess, useSessionAccessTime } from "../../shared/session/sessionAccess";

export function SwimmingSessionPicker() {
    const { user, capabilities, loading } = useAuth();
    const { setSelectedDay } = useDay();
    const [loaded, setLoaded] = useState<{ userId: string; sessions: SwimmingSession[] } | null>(null);
    const [revision, setRevision] = useState(0);
    useEffect(() => onSessionDataWritten((kind) => { if (kind === "session" || kind === "share") setRevision((value) => value + 1); }), []);
    const [selected, setSelected] = useState(getCurrentSessionId);
    useEffect(() => onCurrentSessionChanged(setSelected), []);
    useEffect(() => {
        if (!user || !capabilities || loading) { setLoaded(null); return; }
        let active = true;
        setLoaded(null);
        void sessionsApi.mine().then((data) => {
            if (active) setLoaded({ userId: user.id, sessions: data.sessions ?? [] });
        }).catch(() => { if (active) setLoaded({ userId: user.id, sessions: [] }); });
        return () => { active = false; };
    }, [user?.id, capabilities, loading, revision]);
    const rows = loaded && loaded.userId === user?.id ? loaded.sessions : [];
    const now = useSessionAccessTime(rows);
    if (!user || !capabilities || loading) return null;
    const sessions = rows.filter((row) => !row.archived_at && getSessionAccess(row, now).mode);
    return <label className="mb-4 flex flex-wrap items-center gap-2 text-sm font-medium">
        Current session
        <select aria-label="Current session" className="rounded border border-secondary/30 bg-accent px-3 py-2 text-secondary" value={sessions.some((row) => row.id === selected) ? selected : ""} onChange={(event) => {
            const row = sessions.find((item) => item.id === event.target.value);
            setCurrentSessionId(row?.id ?? "");
            setSelectedDay(row ? (["", "Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"][row.weekday] ?? "") : "");
        }}>
            <option value="">Select a session</option>
            {sessions.map((row) => <option key={row.id} value={row.id}>{[row.centre_name, row.season, row.year, row.start_date].filter(Boolean).join(" · ") || row.id}</option>)}
        </select>
    </label>;
}
