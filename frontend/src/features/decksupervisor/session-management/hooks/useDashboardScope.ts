import { useEffect, useMemo, useState } from "react";
import type { TeamRecord } from "../../../../app/hooks/useCurrentTeam";
import type { CurrentTerm } from "../../../../app/hooks/useCurrentTerm";
import { createTermKey } from "../../../../app/hooks/useCurrentTerm";
import { isSupersededRead, loadTeamSessions as readTeamSessions } from "../../../../state/api/sessions/sessionsLoader";
import { useSessionGeneration, useSessionLoaderScope } from "../../../../state/api/sessions/sessionsScope";
import { getTorontoDate } from "../../../../lib/torontoDate";
import { SESSION_SEASON_OPTIONS, type TeamTermSessionRow } from "../types";
import { buildFullTimeSessionTerms, buildFullTimeTermYears, filterTermsForYear, findDefaultTermForYear, } from "../utils/sessionCollections";

type UseDashboardScopeParams = {
    accountType: string | null;
    currentTeamId: string;
    teams: TeamRecord[];
    currentTerm: CurrentTerm | null;
    currentTermKey: string | null;
    setCurrentTeamId: (teamId: string) => void;
    setCurrentTermKey: (termKey: string) => void;
    clearCurrentTerm: () => void;
    resetCurrentSessionScope: () => void;
};

export function useDashboardScope({
    accountType,
    currentTeamId,
    teams,
    currentTerm,
    currentTermKey,
    setCurrentTeamId,
    setCurrentTermKey,
    clearCurrentTerm,
    resetCurrentSessionScope,
}: UseDashboardScopeParams) {
    const scopeOf = useSessionLoaderScope();
    const generation = useSessionGeneration();
    const [teamTermSessions, setTeamTermSessions] = useState<
        TeamTermSessionRow[]
    >([]);
    const [teamTermSessionsLoading, setTeamTermSessionsLoading] = useState(
        false,
    );
    const [selectedFullTimeYear, setSelectedFullTimeYear] = useState<
        number | null
    >(null);

    const fullTimeSessionTerms = useMemo(
        () => buildFullTimeSessionTerms(teamTermSessions),
        [teamTermSessions],
    );

    const fullTimeTermYears = useMemo(
        () => buildFullTimeTermYears(getTorontoDate()),
        [],
    );

    const fullTimeTermsForSelectedYear = useMemo(
        () => filterTermsForYear(fullTimeSessionTerms, selectedFullTimeYear),
        [fullTimeSessionTerms, selectedFullTimeYear],
    );

    const handleSelectFullTimeTeam = (teamId: string) => {
        setCurrentTeamId(teamId);
        setSelectedFullTimeYear(null);
        setTeamTermSessions([]);
        clearCurrentTerm();
        resetCurrentSessionScope();
    };

    const handleSelectFullTimeYear = (yearInput: string) => {
        if (!yearInput) {
            setSelectedFullTimeYear(null);
            clearCurrentTerm();
            resetCurrentSessionScope();
            return;
        }
        const parsedYear = Number.parseInt(yearInput, 10);
        if (!Number.isFinite(parsedYear) || parsedYear <= 0) {
            return;
        }
        setSelectedFullTimeYear(parsedYear);
        const nextTerm = findDefaultTermForYear(
            fullTimeSessionTerms,
            parsedYear,
        );
        if (!nextTerm) {
            clearCurrentTerm();
            resetCurrentSessionScope();
            return;
        }
        setCurrentTermKey(nextTerm.key);
        resetCurrentSessionScope();
    };

    const handleSelectFullTimeSeason = (season: string) => {
        if (!season) {
            clearCurrentTerm();
            resetCurrentSessionScope();
            return;
        }
        const year = selectedFullTimeYear;
        if (!year) {
            return;
        }
        const nextKey = createTermKey(season, year);
        if (
            !nextKey ||
            !fullTimeSessionTerms.some((term) => term.key === nextKey)
        ) {
            return;
        }
        setCurrentTermKey(nextKey);
        resetCurrentSessionScope();
    };

    useEffect(() => {
        if (accountType !== "full_time" || !currentTeamId) {
            setTeamTermSessions([]);
            setTeamTermSessionsLoading(false);
            return;
        }
        let active = true;
        const loadTeamSessions = async () => {
            setTeamTermSessionsLoading(true);
            try {
                const response = await readTeamSessions(
                    scopeOf(),
                    currentTeamId,
                    "id,session_season,session_year,start_date",
                );
                if (!active) {
                    return;
                }
                setTeamTermSessions(
                    (response.sessions ?? []) as TeamTermSessionRow[],
                );
            } catch (error) {
                if (isSupersededRead(error)) {
                    // An identity change ran while this read was in flight: nothing of the old account stays, no log.
                    if (active) {
                        setTeamTermSessions([]);
                        setTeamTermSessionsLoading(false);
                    }
                    return;
                }
                console.error("Failed to load team terms", error);
                setTeamTermSessions([]);
            }
            setTeamTermSessionsLoading(false);
        };
        void loadTeamSessions();
        return () => {
            active = false;
        };
    }, [accountType, currentTeamId, generation]);

    useEffect(() => {
        if (accountType !== "full_time") {
            return;
        }
        if (currentTerm?.year) {
            setSelectedFullTimeYear(currentTerm.year);
            return;
        }
        if (!currentTeamId || fullTimeSessionTerms.length === 0) {
            setSelectedFullTimeYear(null);
            clearCurrentTerm();
            return;
        }
        const hasCurrentTerm = fullTimeSessionTerms.some((term) =>
            term.key === currentTermKey
        );
        if (!hasCurrentTerm) {
            setCurrentTermKey(fullTimeSessionTerms[0].key);
        }
    }, [
        accountType,
        clearCurrentTerm,
        currentTeamId,
        currentTerm?.year,
        currentTermKey,
        fullTimeSessionTerms,
        setCurrentTermKey,
    ]);

    return {
        seasonOptions: SESSION_SEASON_OPTIONS,
        teamTermSessionsLoading,
        selectedFullTimeYear,
        fullTimeSessionTerms,
        fullTimeTermYears,
        fullTimeTermsForSelectedYear,
        handleSelectFullTimeTeam,
        handleSelectFullTimeYear,
        handleSelectFullTimeSeason,
        teams,
    };
}
