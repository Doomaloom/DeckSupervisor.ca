import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { useAuth } from "../../../app/providers/AuthContext";

import { useCurrentTeam } from "../../../app/hooks/useCurrentTeam";

import { createTermKey, formatTermLabel, useCurrentTerm, } from "../../../app/hooks/useCurrentTerm";

import { readSchematicMakerCsv } from "./schematicCsv";

import { getYearFromDate } from "../../../shared/session/sessionLabels";

import { managesSwimming } from "../../../state/api/accounts/accountCapabilities";

import { isSupersededRead, loadTeamSessions } from "../../../state/api/sessions/sessionsLoader";

import { useSessionGeneration, useSessionLoaderScope } from "../../../state/api/sessions/sessionsScope";

import { generateSchematicDownload, OversizedArchiveError, OversizedClassError } from "./schematicDownload";

import { showAppNotice } from "../../../lib/browser/appNotice";

type TeamSessionRow = {
    id: string;
    season: string | null;
    year: number | null;
    start_date: string | null;
};

type SessionTermOption = {
    key: string;
    season: string;
    year: number;
    label: string;
    sessionCount: number;
};

const seasonRank: Record<string, number> = {
    winter: 0,
    spring: 1,
    summer: 2,
    fall: 3,
};

export const seasonOptions = ["Winter", "Spring", "Summer", "Fall"];

function toTitleCase(value: string) {
    if (!value) {
        return "";
    }
    return value.slice(0, 1).toUpperCase() + value.slice(1).toLowerCase();
}

export { parseSchematicMakerCsv } from "./schematicCsv";

export function useFullTimerToolsLogic() {
    const { user, capabilities, workflowCapabilities } = useAuth();
    const canUseFullTimerTools = Boolean(
        user && capabilities?.accountId === user.id &&
        (managesSwimming(capabilities) || workflowCapabilities?.supervisor),
    );
    const {
        teams,
        currentTeam,
        currentTeamId,
        loading: teamsLoading,
        setCurrentTeamId,
    } = useCurrentTeam(canUseFullTimerTools);
    const { currentTermKey, setCurrentTermKey, clearCurrentTerm } =
        useCurrentTerm();
    const [selectedFile, selectFile] = useState<File | null>(null);
    const [isGenerating, setIsGenerating] = useState(false);
    const [lastFilename, setLastFilename] = useState<string | null>(null);
    const userId = canUseFullTimerTools ? user?.id : undefined;
    const scopeOf = useSessionLoaderScope(userId);
    const generation = useSessionGeneration();
    const pending = useRef<AbortController | null>(null);

    const setSelectedFile = (file: File | null) => {
        pending.current?.abort();
        pending.current = null;
        setIsGenerating(false);
        setLastFilename(null);
        selectFile(file);
    };

    useLayoutEffect(() => {
        setSelectedFile(null);
        return () => pending.current?.abort();
    }, [userId, generation]);

    const [loaded, setLoaded] = useState<{
        teamId: string;
        userId: string;
        generation: number;
        sessions: TeamSessionRow[];
    } | null>(null);
    const teamSessions = loaded?.teamId === currentTeamId && loaded.userId === userId && loaded.generation === generation
        ? loaded.sessions
        : null;
    const [sessionsLoading, setSessionsLoading] = useState(false);

    useEffect(() => {
        setLoaded(null);
        // The auth client can switch before React has the new account's
        // permissions. A saved team ID can be identical for both users.
        const scope = scopeOf();
        if (!currentTeamId || !userId || scope.userId !== userId) {
            setSessionsLoading(false);
            return;
        }
        let active = true;
        const load = async () => {
            setSessionsLoading(true);
            try {
                const response = await loadTeamSessions(scope, currentTeamId);
                if (!active) {
                    return;
                }
                setLoaded({
                    teamId: currentTeamId,
                    userId,
                    generation,
                    sessions: response.sessions,
                });
            } catch (error) {
                if (active && !isSupersededRead(error)) {
                    console.error("Failed to load team sessions", error);
                }
            } finally {
                if (active) setSessionsLoading(false);
            }
        };
        void load();
        return () => {
            active = false;
        };
    }, [currentTeamId, generation, scopeOf, userId]);

    const sessionTerms = useMemo(() => {
        const grouped = new Map<string, SessionTermOption>();
        teamSessions?.forEach((session) => {
            const season = session.season?.trim() ?? "";
            const year = session.year ??
                getYearFromDate(session.start_date);
            if (!season || !year) {
                return;
            }
            const normalizedSeason = season.toLowerCase();
            const key = createTermKey(normalizedSeason, year);
            if (!key) {
                return;
            }
            const existing = grouped.get(key);
            if (existing) {
                grouped.set(key, {
                    ...existing,
                    sessionCount: existing.sessionCount + 1,
                });
                return;
            }
            grouped.set(key, {
                key,
                season: normalizedSeason,
                year,
                label: formatTermLabel(season, year) ||
                    `${toTitleCase(season)} ${year}`,
                sessionCount: 1,
            });
        });
        return Array.from(grouped.values()).sort((a, b) => {
            if (a.year !== b.year) {
                return b.year - a.year;
            }
            const rankA = seasonRank[a.season] ?? 99;
            const rankB = seasonRank[b.season] ?? 99;
            if (rankA !== rankB) {
                return rankA - rankB;
            }
            return a.label.localeCompare(b.label);
        });
    }, [teamSessions]);

    const sessionTermYears = useMemo(() => {
        const years = new Set<number>();
        sessionTerms.forEach((term) => years.add(term.year));
        return Array.from(years).sort((a, b) => b - a);
    }, [sessionTerms]);

    useEffect(() => {
        if (!teamSessions) return;
        if (sessionTerms.length === 0) {
            clearCurrentTerm();
            return;
        }
        const hasSelected = sessionTerms.some((term) =>
            term.key === currentTermKey
        );
        if (!hasSelected) {
            setCurrentTermKey(sessionTerms[0].key);
        }
    }, [
        clearCurrentTerm,
        teamSessions,
        currentTermKey,
        sessionTerms,
        setCurrentTermKey,
    ]);

    const selectedTerm = useMemo(
        () => sessionTerms.find((term) => term.key === currentTermKey) ?? null,
        [currentTermKey, sessionTerms],
    );

    const selectedTermYear = selectedTerm?.year ?? null;

    const sessionTermsForSelectedYear = useMemo(() => {
        if (!selectedTermYear) {
            return [];
        }
        return sessionTerms.filter((term) => term.year === selectedTermYear);
    }, [selectedTermYear, sessionTerms]);

    const handleSelectTermYear = (yearInput: string) => {
        if (!yearInput) {
            clearCurrentTerm();
            return;
        }
        const parsedYear = Number.parseInt(yearInput, 10);
        if (!Number.isFinite(parsedYear) || parsedYear <= 0) {
            return;
        }
        const nextTerm = sessionTerms.find((term) => term.year === parsedYear);
        if (!nextTerm) {
            clearCurrentTerm();
            return;
        }
        setCurrentTermKey(nextTerm.key);
    };

    const handleSelectTermSeason = (season: string) => {
        if (!season) {
            clearCurrentTerm();
            return;
        }
        if (!selectedTermYear) {
            return;
        }
        const nextKey = createTermKey(season, selectedTermYear);
        if (!nextKey || !sessionTerms.some((term) => term.key === nextKey)) {
            return;
        }
        setCurrentTermKey(nextKey);
    };

    const handleGenerate = async () => {
        if (!canUseFullTimerTools) {
            showAppNotice(
                "Full-Timer Tools are restricted to supervisors and swimming programmers.",
                "error",
            );
            return;
        }
        if (!selectedFile) {
            showAppNotice(
                "Please upload the schematic maker CSV file.",
                "error",
            );
            return;
        }

        if (pending.current) return;
        const controller = new AbortController();
        pending.current = controller;
        const { signal } = controller;
        const checkCurrent = () => {
            const scope = scopeOf();
            if (scope.userId !== userId || scope.generation !== generation) controller.abort();
            signal.throwIfAborted();
        };
        setIsGenerating(true);
        setLastFilename(null);
        let reading = true;
        try {
            // Only the validated schedule fields belong in the workbook request.
            checkCurrent();
            const classes = await readSchematicMakerCsv(selectedFile, signal);
            reading = false;
            const { blob, filename } = await generateSchematicDownload(classes, signal, checkCurrent);
            checkCurrent();

            const blobUrl = window.URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = blobUrl;
            link.download = filename;
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(blobUrl);
            setLastFilename(filename);
        } catch (error) {
            if (signal.aborted) return;
            let reason = "Please try again.";
            if (reading) {
                reason = "Check that the CSV has the required columns and valid class rows.";
            } else if (error instanceof OversizedClassError) {
                reason = "One class exceeds the request size limit. Check for unusually long fields.";
            } else if (error instanceof OversizedArchiveError) {
                reason = "The workbooks exceed the ZIP format limits. Generate smaller groups of facilities.";
            }
            showAppNotice(`Unable to generate the schematic maker output. ${reason}`, "error");
        } finally {
            if (pending.current === controller) {
                pending.current = null;
                setIsGenerating(false);
            }
        }
    };

    return {
        view: "ready" as const,
        canUseFullTimerTools,
        currentTeamId,
        setCurrentTeamId,
        clearCurrentTerm,
        teamsLoading,
        teams,
        selectedTermYear,
        handleSelectTermYear,
        sessionsLoading,
        sessionTermYears,
        selectedTerm,
        handleSelectTermSeason,
        sessionTermsForSelectedYear,
        sessionTerms,
        currentTeam,
        selectedFile,
        setSelectedFile,
        handleGenerate,
        isGenerating,
        lastFilename,
    };

}
