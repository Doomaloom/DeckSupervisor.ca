import { useEffect, useState } from "react";
import { useAuth } from "../providers/AuthContext";
import { useDay } from "../providers/DayContext";
import { onSessionDataWritten } from "../../lib/sessionDataEvents";
import { sessionsApi, type SwimmingSession } from "../../lib/serverApi";
import { getCurrentSessionId, onCurrentSessionChanged, setCurrentSessionId } from "../../lib/storage/sessionStorage";
import { getSessionAccess, useSessionAccessTime } from "../../shared/session/sessionAccess";
import { formatSessionTimeRange } from "../../shared/session/sessionLabels";
import { getWeekdayLabel, normalizeTimeInput } from "../../features/decksupervisor/session-management/utils/swimmingSessions";

function sessionLabel(row: SwimmingSession) {
    const hours = formatSessionTimeRange(normalizeTimeInput(row.start_time), normalizeTimeInput(row.end_time));
    return [row.centre_name, row.season, row.year, row.start_date, getWeekdayLabel(row.weekday), hours, row.team_name]
        .filter(Boolean).join(" · ") || row.id;
}

export function SwimmingSessionPicker() {
    const { user, capabilities, loading, registerBeforeSignOut } = useAuth();
    const { setSelectedDay } = useDay();
    const [loaded, setLoaded] = useState<{ userId: string; sessions: SwimmingSession[] } | null>(null);
    const [revision, setRevision] = useState(0);
    useEffect(() => onSessionDataWritten((kind) => { if (kind === "session" || kind === "share") setRevision((value) => value + 1); }), []);
    const [selected, setSelected] = useState(getCurrentSessionId);
    useEffect(() => onCurrentSessionChanged(setSelected), []);
    useEffect(() => {
        if (!user || !capabilities || loading) { setLoaded(null); return; }
        const controller = new AbortController();
        const cancel = () => controller.abort();
        const unregister = registerBeforeSignOut?.(cancel);
        setLoaded(null);
        void sessionsApi.mine(controller.signal).then((data) => {
            if (!controller.signal.aborted) setLoaded({ userId: user.id, sessions: data.sessions ?? [] });
        }).catch(() => { if (!controller.signal.aborted) setLoaded({ userId: user.id, sessions: [] }); });
        return () => {
            unregister?.();
            cancel();
        };
    }, [user?.id, capabilities, loading, revision, registerBeforeSignOut]);
    const rows = loaded && loaded.userId === user?.id ? loaded.sessions : [];
    const now = useSessionAccessTime(rows);
    if (!user || !capabilities || loading) return null;
    const sessions = rows.filter((row) => !row.archived_at && getSessionAccess(row, now).mode);
    const labels = sessions.map(sessionLabel);
    const counts = new Map<string, number>();
    for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
    return <label className="mb-4 flex flex-wrap items-center gap-2 text-sm font-medium">
        Current session
        <select aria-label="Current session" className="rounded border border-secondary/30 bg-accent px-3 py-2 text-secondary" value={sessions.some((row) => row.id === selected) ? selected : ""} onChange={(event) => {
            const row = sessions.find((item) => item.id === event.target.value);
            setCurrentSessionId(row?.id ?? "");
            setSelectedDay(row ? (["", "Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"][row.weekday] ?? "") : "");
        }}>
            <option value="">Select a session</option>
            {sessions.map((row, index) => (
                <option key={row.id} value={row.id}>
                    {counts.get(labels[index]) === 1 ? labels[index] : `${labels[index]} · ${row.id}`}
                </option>
            ))}
        </select>
    </label>;
}
