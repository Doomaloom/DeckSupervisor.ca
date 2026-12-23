import { useEffect, useMemo } from "react";
import { useDay } from "../providers/DayContext";
import { useCurrentSession } from "../hooks/useCurrentSession";
import { formatSessionDisplayName } from "../../shared/session/sessionLabels";
import { cleanupLegacyInstructorPdfCache } from "../../lib/cache/migrations/legacyInstructorPdfCacheCleanup";
import { getCustomRosterDayKey, getCustomRostersForDay, getStudentsForDay } from "../../lib/storage/storage";
import { prefetchSchematicPdfs } from "../../features/decksupervisor/Print/services/printCachePrefetch";

// A guest’s sidebar and print preview use local data. A signed-in visit
// already gets session details from the active page or its navigation.
const attempted = new Set<string>();

export function useGuestLayoutSession(enabled: boolean) {
    const { selectedDay } = useDay();
    const { loading, session: currentSession, sessionId: selectedSessionId } = useCurrentSession({ enabled });
    const currentSessionName = useMemo(() => {
        if (!currentSession) {
            return "";
        }
        const sessionDay = currentSession.session_day || "";
        const sessionSeason = currentSession.session_season ?? "";
        const startDate = currentSession.start_date ?? "";
        const sessionYear = currentSession.session_year ?? null;
        return formatSessionDisplayName({
            sessionDay,
            sessionSeason,
            sessionYear,
            startDate,
            sessionStartTime24: currentSession.session_start_time24 ?? null,
            sessionEndTime24: currentSession.session_end_time24 ?? null,
        });
    }, [currentSession]);

    useEffect(() => {
        cleanupLegacyInstructorPdfCache();
    }, []);

    useEffect(() => {
        if (!enabled) {
            attempted.clear();
            return;
        }
        if (!currentSession || loading) return;
        const sessionId = currentSession.id;
        const day = (selectedDay || currentSession.session_day || "").trim();
        const key = sessionId + "::" + day;
        if (!day || attempted.has(key) || !getStudentsForDay(day, sessionId).length) return;
        attempted.add(key);
        void prefetchSchematicPdfs({
            day, sessionId, session: currentSession, storedLayout: null,
            customRostersOverride: getCustomRostersForDay(getCustomRosterDayKey(day, sessionId, true)),
        }).catch(error => {
            attempted.delete(key);
            console.error("Failed to prefetch print PDFs", error);
        });
    }, [enabled, currentSession, loading, selectedDay]);

    const showRosterUpload = enabled && !currentSession && !(selectedSessionId && loading);
    return { selectedSessionId, currentSessionName, showRosterUpload };
}
