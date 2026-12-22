import { useEffect, useMemo, useState } from "react";
import { useDay } from "../providers/DayContext";
import { useAuth } from "../providers/AuthContext";
import { useCurrentSession } from "../hooks/useCurrentSession";
import { useCurrentTeam } from "../hooks/useCurrentTeam";
import { useCurrentTerm } from "../hooks/useCurrentTerm";
import { formatSessionDisplayName } from "../../shared/session/sessionLabels";
import { resolveCustomRosters } from "../../lib/api/rosters/customRosters";
import { cleanupLegacyInstructorPdfCache } from "../../lib/cache/migrations/legacyInstructorPdfCacheCleanup";
import { isSupersededRead } from "../../state/api/sessions/sessionsLoader";
import { loadSchematic } from "../../state/api/planning/schematicsLoader";
import { useSessionLoaderScope } from "../../state/api/sessions/sessionsScope";
import { onStorageScopeChanged } from "../../lib/storage/storageScope";
import {
    getCustomRosterDayKey,
    getCustomRostersForDay,
    getStudentsForDay,
    setCustomRostersForDay,
} from "../../lib/storage/storage";
import { prefetchSchematicPdfs } from "../../features/decksupervisor/Print/services/printCachePrefetch";
import type { StoredCourseLayout } from "../../features/decksupervisor/Schematic/utils/layout";

const attemptedPrintPrefetches = new Set<string>();

// Keep the session subscriptions and legacy roster work alive while the
// navigation collapses, opens as a phone drawer or leaves for a popout.
export function useLegacyLayoutSession(privateUnavailable: boolean) {
    const { selectedDay } = useDay();
    const { user, accountType, capabilities } = useAuth();
    const scopeOf = useSessionLoaderScope(user?.id);
    const { loading: currentSessionLoading, session: currentSession, sessionId: selectedSessionId } =
        useCurrentSession({ enabled: !capabilities && !privateUnavailable });
    const { currentTeam, loading: teamLoading } = useCurrentTeam(!capabilities && accountType != null);
    const { currentTerm } = useCurrentTerm();
    const [scopeVersion, setScopeVersion] = useState(0);
    const currentSessionName = useMemo(() => {
        if (accountType === "full_time") {
            return currentTerm?.label ?? "";
        }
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
    }, [accountType, currentSession, currentTerm, scopeVersion]);

    useEffect(() => {
        cleanupLegacyInstructorPdfCache();
    }, []);

    useEffect(() => {
        return onStorageScopeChanged(() => {
            setScopeVersion((version) => version + 1);
        });
    }, []);

    useEffect(() => {
        const sessionId = currentSession?.id;
        if (privateUnavailable || capabilities || !selectedDay || !user || !sessionId) {
            return;
        }
        const students = getStudentsForDay(selectedDay, sessionId);
        if (students.length === 0) {
            return;
        }
        const localKey = getCustomRosterDayKey(selectedDay, sessionId, false);
        let active = true;
        const sync = async () => {
            try {
                const resolved = await resolveCustomRosters(
                    selectedDay,
                    sessionId,
                    students,
                );
                if (!active) {
                    return;
                }
                if (
                    resolved.length > 0 ||
                    getCustomRostersForDay(localKey).length > 0
                ) {
                    setCustomRostersForDay(localKey, resolved);
                }
            } catch (error) {
                console.error("Failed to sync custom rosters", error);
            }
        };
        void sync();
        return () => {
            active = false;
        };
    }, [privateUnavailable, capabilities, currentSession?.id, selectedDay, user, scopeVersion]);

    useEffect(() => {
        const sessionId = currentSession?.id?.trim() ?? "";
        const targetDay = (selectedDay || currentSession?.session_day || "")
            .trim();
        if (
            privateUnavailable || capabilities || currentSessionLoading || !currentSession || !sessionId || !targetDay
        ) {
            return;
        }
        const prefetchKey = `${sessionId}::${targetDay}`;
        if (attemptedPrintPrefetches.has(prefetchKey)) {
            return;
        }

        const students = getStudentsForDay(targetDay, sessionId);
        if (students.length === 0) {
            return;
        }
        attemptedPrintPrefetches.add(prefetchKey);

        let active = true;
        const prefetch = async () => {
            let customRosters = getCustomRostersForDay(
                getCustomRosterDayKey(targetDay, sessionId, !user),
            );
            if (user) {
                try {
                    customRosters = await resolveCustomRosters(
                        targetDay,
                        sessionId,
                        students,
                    );
                    if (!active) {
                        return;
                    }
                } catch (error) {
                    console.error(
                        "Failed to resolve custom rosters for schematic prefetch",
                        error,
                    );
                }
            }

            let storedLayout: StoredCourseLayout | null = null;
            if (user) {
                try {
                    const response = await loadSchematic(scopeOf(), sessionId);
                    if (!active) {
                        return;
                    }
                    const remote = response.schematic?.data;
                    if (remote?.codes?.length || remote?.instructors?.length) {
                        storedLayout = {
                            codes: remote.codes ?? [],
                            instructors: remote.instructors ?? [],
                        };
                    }
                } catch (error) {
                    if (isSupersededRead(error)) {
                        // An identity change ran while the read was in flight: no log, and the next attempt may run.
                        attemptedPrintPrefetches.delete(prefetchKey);
                        return;
                    }
                    console.error(
                        "Failed to load schematic for print prefetch",
                        error,
                    );
                }
            }

            await prefetchSchematicPdfs({
                day: targetDay,
                sessionId,
                session: currentSession,
                storedLayout,
                customRostersOverride: customRosters,
            });
        };

        void prefetch().catch((error) => {
            attemptedPrintPrefetches.delete(prefetchKey);
            console.error("Failed to prefetch print PDFs", error);
        });

        return () => {
            active = false;
        };
    }, [
        capabilities,
        privateUnavailable,
        currentSession,
        currentSessionLoading,
        selectedDay,
        user,
        scopeVersion,
    ]);

    const showRosterUpload = !privateUnavailable && !currentSession && !(selectedSessionId && currentSessionLoading);
    const teamName = currentTeam?.name || (teamLoading ? "Loading teams..." : "No team selected");
    return { selectedSessionId, currentSessionName, showRosterUpload, teamName };
}
