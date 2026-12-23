import { useEffect, useMemo, useState } from "react";

import { useAuth } from "../../../app/providers/AuthContext";

import { useCurrentTeam } from "../../../app/hooks/useCurrentTeam";

import { createTermKey, formatTermLabel, useCurrentTerm, } from "../../../app/hooks/useCurrentTerm";

import {
    buildCsvHeaderIndex,
    getCsvHeaderValue,
    hasAnyCsvHeader,
} from "../../../shared/csv/csvUtils";

import { getYearFromDate } from "../../../shared/session/sessionLabels";

import { managesSwimming } from "../../../state/api/accounts/accountCapabilities";

import { isSupersededRead, loadTeamSessions } from "../../../state/api/sessions/sessionsLoader";

import { useSessionGeneration, useSessionLoaderScope } from "../../../state/api/sessions/sessionsScope";

import {
    type SchematicMakerClassInput,
    schematicMakerApi,
} from "../../../lib/serverApi";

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
function parseNonNegativeIntOrZero(value: string): number {
    const parsed = Number.parseInt(value.trim(), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

// Validate structure before extracting any allow-listed values. A malformed quoted
// field can otherwise absorb a later, private column into an allowed field.
function parseStrictMakerCsv(text: string): string[][] {
    text = text.replace(/^\uFEFF/, "");
    const rows: string[][] = [];
    let row: string[] = [];
    let value = "";
    let state: "start" | "plain" | "quoted" | "closed" = "start";
    const finishRow = () => {
        row.push(value);
        if (row.some(cell => cell.trim())) rows.push(row);
        row = [];
        value = "";
        state = "start";
    };
    for (let i = 0; i < text.length; i += 1) {
        const c = text[i];
        if (state === "quoted") {
            if (c === '"' && text[i + 1] === '"') { value += '"'; i += 1; }
            else if (c === '"') state = "closed";
            else value += c;
            continue;
        }
        if (c === ",") { row.push(value); value = ""; state = "start"; continue; }
        if (c === "\r" || c === "\n") {
            if (c === "\r" && text[i + 1] === "\n") i += 1;
            finishRow();
            continue;
        }
        if (c === '"' && state === "start") { state = "quoted"; continue; }
        if (c === '"' || state === "closed") throw new Error("Malformed schematic CSV quoting.");
        value += c;
        state = "plain";
    }
    if (state === "quoted") throw new Error("Malformed schematic CSV quoting.");
    if (row.length || value || state === "closed") finishRow();
    return rows;
}

export function parseSchematicMakerCsv(text: string): SchematicMakerClassInput[] {
    const rows = parseStrictMakerCsv(text);
    if (rows.length === 0) {
        throw new Error("The schematic maker CSV is empty.");
    }
    const headerIndex = buildCsvHeaderIndex(rows[0]);
    const requiredGroups: Array<[string, string[]]> = [
        ["GroupName", ["GroupName", "label", "ServiceName", "ActivityName"]],
        ["ID", ["ID", "code", "CourseCode"]],
        ["MainFacility", ["MainFacility", "location", "Facility"]],
        ["Day", ["Day", "DayOfTheWeek"]],
        ["Starts", ["Starts", "start"]],
        ["Ends", ["Ends", "end"]],
    ];
    const missing = requiredGroups
        .filter(([, aliases]) => !hasAnyCsvHeader(headerIndex, aliases))
        .map(([label]) => label);
    if (missing.length > 0) {
        throw new Error(`Missing required columns: ${missing.join(", ")}`);
    }

    const classes: SchematicMakerClassInput[] = [];
    for (let index = 1; index < rows.length; index += 1) {
        const row = rows[index];
        if (row.length !== rows[0].length) {
            throw new Error(`Invalid column count in row ${index + 1}.`);
        }
        const requiredValues = [
            getCsvHeaderValue(row, headerIndex, ["ID", "code", "CourseCode"]),
            getCsvHeaderValue(row, headerIndex, ["GroupName", "label", "ServiceName", "ActivityName"]),
            getCsvHeaderValue(row, headerIndex, ["MainFacility", "location", "Facility"]),
            getCsvHeaderValue(row, headerIndex, ["Day", "DayOfTheWeek"]),
            getCsvHeaderValue(row, headerIndex, ["Starts", "start"]),
            getCsvHeaderValue(row, headerIndex, ["Ends", "end"]),
        ];
        if (requiredValues.some(value => !value.trim())) {
            throw new Error(`Missing required values in row ${index + 1}.`);
        }
        classes.push({
            code: getCsvHeaderValue(row, headerIndex, ["ID", "code", "CourseCode"]),
            label: getCsvHeaderValue(row, headerIndex, [
                "GroupName",
                "label",
                "ServiceName",
                "ActivityName",
            ]),
            location: getCsvHeaderValue(row, headerIndex, [
                "MainFacility",
                "location",
                "Facility",
            ]),
            start: getCsvHeaderValue(row, headerIndex, ["Starts", "start"]),
            end: getCsvHeaderValue(row, headerIndex, ["Ends", "end"]),
            capacity: parseNonNegativeIntOrZero(
                getCsvHeaderValue(row, headerIndex, ["Max", "capacity", "MaximumCapacity"]),
            ),
            registered: parseNonNegativeIntOrZero(
                getCsvHeaderValue(row, headerIndex, ["RegTotal", "registered", "Booked"]),
            ),
        });
    }
    if (classes.length === 0) {
        throw new Error("No class rows found in CSV.");
    }
    return classes;
}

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
    const [selectedFile, setSelectedFile] = useState<File | null>(null);
    const [isGenerating, setIsGenerating] = useState(false);
    const [lastFilename, setLastFilename] = useState<string | null>(null);
    const userId = canUseFullTimerTools ? user?.id : undefined;
    const scopeOf = useSessionLoaderScope(userId);
    const generation = useSessionGeneration();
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

        setIsGenerating(true);
        try {
            // Only the validated schedule fields belong in the workbook request.
            const classes = parseSchematicMakerCsv(await selectedFile.text());
            const { blob, filename } = await schematicMakerApi.generate(classes);

            const blobUrl = window.URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = blobUrl;
            link.download = filename;
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(blobUrl);
            setLastFilename(filename);
        } catch {
            showAppNotice(
                "Unable to generate the schematic maker output. Please try again.",
                "error",
            );
        } finally {
            setIsGenerating(false);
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
        setLastFilename,
        handleGenerate,
        isGenerating,
        lastFilename,
    };

}
