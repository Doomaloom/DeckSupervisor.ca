import { useEffect, useMemo, useRef, useState } from "react";

import { useAuth } from "../../../app/providers/AuthContext";

import { useCurrentSession } from "../../../app/hooks/useCurrentSession";

import { useCurrentTeam } from "../../../app/hooks/useCurrentTeam";

import { useCurrentTerm } from "../../../app/hooks/useCurrentTerm";

import { applySchematicAssignments, getSessionTermLabel, type SavedSchematicAssignments, syncReportCardsForDay, } from "../../../lib/api/results/reportCardSync";


import { applyPersistedLevelEdits, hashStudentNames, } from "../../../lib/api/rosters/rosterEdits";

import { loadRosterEdits } from "../../../state/api/rosters/rosterEdits";
import { isSupersededRead } from "../../../state/api/sessions/sessionsLoader";
import { loadSchematic } from "../../../state/api/planning/schematicsLoader";
import { useSessionGeneration, useSessionLoaderScope } from "../../../state/api/sessions/sessionsScope";
import { invalidateTotals, loadReportCardTotals } from "../../../state/api/reporting/totals";

import { useDay } from "../../../app/providers/DayContext";

import { getStudentsForDay, onStudentsUpdated, setStudentsForDay, } from "../../../lib/storage/storage";

import type { Student } from "../../../types/app";

import { buildEmployeeReportCardSummaries, buildStudentReportCardSummary, } from "./utils";

export function useReportCardsLogic() {
    const { selectedDay } = useDay();
    const { accountType, isGuest, user } = useAuth();
    const scopeOf = useSessionLoaderScope(user?.id);
    const generation = useSessionGeneration();
    const { access, session: currentSession, sessionId } = useCurrentSession();
    const { currentTeam, currentTeamId } = useCurrentTeam();
    const { currentTerm } = useCurrentTerm();
    const [students, setStudents] = useState<Student[]>([]);
    const [employeeTotals, setEmployeeTotals] = useState<
        ReturnType<typeof buildEmployeeReportCardSummaries>
    >([]);
    const [employeeTotalsLoading, setEmployeeTotalsLoading] = useState(false);
    const [syncWarning, setSyncWarning] = useState("");
    const [schematic, setSchematic] = useState<
        { sessionId: string; data: SavedSchematicAssignments; failed: boolean } | null
    >(null);
    const appliedEditsKey = useRef("");

    useEffect(() => {
        if (accountType === "full_time") {
            setStudents([]);
            return;
        }
        setStudents(getStudentsForDay(selectedDay, sessionId));
    }, [accountType, selectedDay, sessionId]);

    useEffect(() => {
        if (accountType === "full_time") {
            return () => { };
        }
        return onStudentsUpdated((day) => {
            if (day === selectedDay) {
                setStudents(getStudentsForDay(selectedDay, sessionId));
            }
        });
    }, [accountType, selectedDay, sessionId]);

    useEffect(() => {
        appliedEditsKey.current = "";
    }, [generation]);

    useEffect(() => {
        if (
            accountType === "full_time" || !sessionId || isGuest ||
            students.length === 0
        ) {
            return;
        }

        let active = true;
        const applyEdits = async () => {
            const { rosterEdits = [], studentEdits = [] } = await loadRosterEdits(
                scopeOf(),
                sessionId,
            );
            if (!active) {
                return;
            }

            const editsKey = JSON.stringify({
                generation,
                sessionId,
                rosterEdits,
                studentEdits,
                studentCount: students.length,
            });
            if (editsKey === appliedEditsKey.current) {
                return;
            }
            appliedEditsKey.current = editsKey;

            const nameHashMap = await hashStudentNames(
                students.map((student) => student.name),
            );
            if (!active) {
                return;
            }

            const next = applyPersistedLevelEdits(
                students,
                rosterEdits,
                studentEdits,
                nameHashMap,
            );
            if (next === students) {
                return;
            }

            setStudents(next);
            setStudentsForDay(selectedDay, next, sessionId);
        };

        void applyEdits().catch((error) => {
            if (isSupersededRead(error)) {
                return;
            }
            console.error(
                "Failed to apply roster level edits to report cards",
                error,
            );
        });

        return () => {
            active = false;
        };
    }, [accountType, generation, isGuest, scopeOf, selectedDay, sessionId, students]);

    useEffect(() => {
        if (accountType !== "full_time") {
            setEmployeeTotals([]);
            setEmployeeTotalsLoading(false);
            return;
        }
        if (!currentTeamId || !currentTerm?.label) {
            setEmployeeTotals([]);
            setEmployeeTotalsLoading(false);
            return;
        }

        let active = true;
        setEmployeeTotals([]);
        const loadEmployeeTotals = async () => {
            setEmployeeTotalsLoading(true);
            try {
                const response = await loadReportCardTotals(
                    scopeOf(),
                    currentTeamId,
                    currentTerm.label,
                );
                if (!active) {
                    return;
                }
                setEmployeeTotals(
                    buildEmployeeReportCardSummaries(response.totals ?? []),
                );
            } catch (error) {
                if (isSupersededRead(error)) {
                    if (active) {
                        setEmployeeTotals([]);
                    }
                    return;
                }
                console.error(
                    "Failed to load full-time report card totals",
                    error,
                );
                if (active) {
                    setEmployeeTotals([]);
                }
            } finally {
                if (active) {
                    setEmployeeTotalsLoading(false);
                }
            }
        };

        void loadEmployeeTotals();
        return () => {
            active = false;
        };
    }, [accountType, currentTeamId, currentTerm?.label, generation, scopeOf]);

    // A roster upload carries no instructors, so read them from the saved Schematic
    // instead of relying on this browser having visited Schematic or Rosters.
    useEffect(() => {
        if (accountType === "full_time" || !sessionId || isGuest) {
            setSchematic(null);
            return;
        }
        let active = true;
        setSchematic(null);
        loadSchematic(scopeOf(), sessionId).then((response) => {
            if (active) {
                setSchematic({
                    sessionId,
                    data: response.schematic?.data ?? null,
                    failed: false,
                });
            }
        }).catch((error) => {
            if (isSupersededRead(error)) {
                // An identity change ran while the read was in flight: nothing of the old account stays, no log.
                if (active) setSchematic(null);
                return;
            }
            console.error("Failed to load schematic for report cards", error);
            if (active) {
                setSchematic({ sessionId, data: null, failed: true });
            }
        });
        return () => {
            active = false;
        };
    }, [accountType, generation, isGuest, sessionId]);

    const schematicLoaded = Boolean(sessionId) && schematic?.sessionId === sessionId;
    const assignedStudents = useMemo(() => {
        // students is this session's own roster cache.
        if (!schematicLoaded) {
            return students;
        }
        return applySchematicAssignments(students, schematic?.data);
    }, [schematic, schematicLoaded, students]);

    const { instructorSummaries, lessonBlockTotals, totalStudents } = useMemo(
        () => buildStudentReportCardSummary(assignedStudents),
        [assignedStudents],
    );

    const totalEmployeeReportCards = useMemo(
        () => employeeTotals.reduce((sum, employee) => sum + employee.total, 0),
        [employeeTotals],
    );
    const sessionLabel = useMemo(
        () =>
            getSessionTermLabel(
                currentSession?.session_season,
                currentSession?.session_year,
                currentSession?.start_date,
            ),
        [
            currentSession?.session_season,
            currentSession?.session_year,
            currentSession?.start_date,
        ],
    );

    useEffect(() => {
        if (
            accountType === "full_time" ||
            !selectedDay ||
            isGuest ||
            !user ||
            access.mode !== "owner" ||
            !sessionLabel ||
            !schematicLoaded
        ) {
            setSyncWarning("");
            return;
        }
        if (schematic?.failed) {
            setSyncWarning(
                "Report card totals were not saved because the saved Schematic could not be loaded. Please try again.",
            );
            return;
        }

        let active = true;
        const sync = async () => {
            const result = await syncReportCardsForDay({
                day: selectedDay,
                students: assignedStudents,
                sessionLabel,
                teamId: currentSession?.team_id ?? null,
            });
            if (result.status !== "blocked_unassigned") {
                invalidateTotals();
            }
            if (!active) {
                return;
            }
            if (result.status === "blocked_unassigned") {
                setSyncWarning(
                    "Report card totals were not saved because some students are missing instructor assignments. Assign instructors in Schematic and save, then return to Report Cards.",
                );
                return;
            }
            setSyncWarning("");
        };

        void sync().catch((error) => {
            if (!active) {
                return;
            }
            console.error("Failed to sync report card totals", error);
            setSyncWarning(
                "Failed to sync report card totals. Please try again.",
            );
        });
        return () => {
            active = false;
        };
    }, [
        accountType,
        access.mode,
        assignedStudents,
        currentSession?.team_id,
        isGuest,
        schematic?.failed,
        schematicLoaded,
        selectedDay,
        sessionLabel,
        user,
    ]);

    return {
        view: "ready" as const,
        accountType,
        currentTeamId,
        currentTerm,
        employeeTotalsLoading,
        employeeTotals,
        currentTeam,
        totalEmployeeReportCards,
        selectedDay,
        students,
        syncWarning,
        totalStudents,
        lessonBlockTotals,
        instructorSummaries,
    };

}
