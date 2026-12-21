import { useEffect, useMemo, useRef, useState } from "react";
import { useCurrentSession } from "../../../../app/hooks/useCurrentSession";
import { showAppNotice } from "../../../../lib/browser/appNotice";
import { getExtractedClassesForSession, onExtractedClassesBySessionUpdated, } from "../../../../lib/storage/extractedClassesStorage";
import { invalidateCachedSchematicPdfs } from "../../../../lib/cache/printPdfCache";
import { upsertSchematic } from "../../../../lib/serverApi";
import { isSupersededRead } from "../../../../state/api/sessions/sessionsLoader";
import { loadSchematic } from "../../../../state/api/planning/schematicsLoader";
import { useSessionGeneration, useSessionLoaderScope } from "../../../../state/api/sessions/sessionsScope";
import { getScheduleForDay, getStudentsForDay, onStudentsUpdated, setInstructorCoursesForDay, setInstructorsForDay, setScheduleForDay, setStudentsForDay, } from "../../../../lib/storage/storage";
import { SLOT_HEIGHT_REM, SLOT_MINUTES } from "../../../../shared/schedule/constants";
import { buildTimeLabels } from "../../../../shared/schedule/time";
import type { ExtractedClass, Student } from "../../../../types/app";
import { prefetchSchematicPdfs } from "../../Print/services/printCachePrefetch";
import { normalizeCourseCodeForCompare } from "../utils/courseCode";
import { buildCourses } from "../utils/courses";
import type { StoredCourseLayout } from "../utils/layout";
import { useSchematicBoard } from "./useSchematicBoard";

export function useSchematicSchedule(selectedDay: string | null, enabled = true) {
    const { access, session: currentSession, sessionId, loading } =
        useCurrentSession({ enabled });
    const scopeOf = useSessionLoaderScope();
    const generation = useSessionGeneration();
    const [students, setStudents] = useState<Student[]>([]);
    const [extractedClasses, setExtractedClasses] = useState<ExtractedClass[]>(
        [],
    );
    const [remoteSchedule, setRemoteSchedule] = useState<
        StoredCourseLayout | null
    >(null);
    useEffect(() => {
        setStudents(enabled ? getStudentsForDay(selectedDay ?? "", sessionId) : []);
    }, [selectedDay, sessionId, enabled]);

    useEffect(() => {
        if (!enabled) return;
        return onStudentsUpdated((day) => {
            if (day === selectedDay) {
                setStudents(getStudentsForDay(selectedDay ?? "", sessionId));
            }
        });
    }, [selectedDay, sessionId, enabled]);

    useEffect(() => {
        if (!enabled || !sessionId) {
            setExtractedClasses([]);
            return () => { };
        }

        const load = () =>
            setExtractedClasses(getExtractedClassesForSession(sessionId));
        load();

        return onExtractedClassesBySessionUpdated((updatedSessionId) => {
            if (updatedSessionId === sessionId) {
                load();
            }
        });
    }, [sessionId, enabled]);

    const extractedStudentCountByCode = useMemo(() => {
        const counts = new Map<string, number>();
        extractedClasses.forEach((classEntry) => {
            if (
                selectedDay && classEntry.dayOfWeek &&
                classEntry.dayOfWeek !== selectedDay
            ) {
                return;
            }
            const normalizedCode = normalizeCourseCodeForCompare(
                classEntry.courseCode,
            );
            if (!normalizedCode || counts.has(normalizedCode)) {
                return;
            }
            counts.set(normalizedCode, Math.max(classEntry.studentCount, 0));
        });
        return counts;
    }, [extractedClasses, selectedDay]);

    const courses = useMemo(() => {
        const rosterCourses = buildCourses(students);
        if (extractedStudentCountByCode.size === 0) {
            return rosterCourses;
        }
        return rosterCourses.map((course) => {
            const extractedCount = extractedStudentCountByCode.get(
                normalizeCourseCodeForCompare(course.code),
            );
            if (extractedCount === undefined) {
                return course;
            }
            return {
                ...course,
                studentCount: extractedCount,
            };
        });
    }, [extractedStudentCountByCode, students]);
    const scheduleStartMinutes = useMemo(() => {
        if (courses.length === 0) {
            return 0;
        }
        const earliest = Math.min(
            ...courses.map((course) => course.startMinutes),
        );
        return earliest - (earliest % SLOT_MINUTES);
    }, [courses]);
    const timeLabels = useMemo(() => {
        const earliest = courses[0]?.startTime ?? "";
        const latest = courses.reduce((latestEnd, course) => {
            return course.endTime > latestEnd ? course.endTime : latestEnd;
        }, "00:00");
        return buildTimeLabels(earliest, latest);
    }, [courses]);
    const scheduleHeightRem = Math.max(
        timeLabels.length * SLOT_HEIGHT_REM,
        SLOT_HEIGHT_REM,
    );
    const instructorRoster = useMemo(
        () =>
            currentSession?.instructors.map((row, index) => ({
                id: row.id ?? `legacy-${index}`,
                name: row.name,
            })),
        [currentSession?.instructors],
    );
    const instructorOptions = useMemo(
        () =>
            instructorRoster?.map((row, index) => ({
                id: row.id,
                name: row.name,
                label: !row.name.trim()
                    ? `Instructor ${index + 1}`
                    : instructorRoster.filter((other) =>
                        other.name === row.name
                    ).length >
                        1
                        ? `${row.name} (Instructor ${index + 1})`
                        : row.name,
            })) ?? [],
        [instructorRoster],
    );

    useEffect(() => {
        if (!enabled || access.mode === "guest" || !sessionId || !currentSession) {
            setRemoteSchedule(null);
            return;
        }
        let active = true;
        const loadRemote = async () => {
            let response: Awaited<ReturnType<typeof loadSchematic>>;
            try {
                response = await loadSchematic(scopeOf(), sessionId);
            } catch (error) {
                // An identity change ran while the read was in flight: nothing of the old account stays.
                if (isSupersededRead(error)) {
                    if (active) setRemoteSchedule(null);
                    return;
                }
                throw error;
            }
            if (!active) {
                return;
            }
            const dataValue = response.schematic?.data as
                | StoredCourseLayout
                | undefined
                | undefined;
            if (dataValue?.codes?.length) {
                setRemoteSchedule({
                    instructorIds: dataValue.instructorIds,
                    assignmentIds: dataValue.assignmentIds,
                    codes: dataValue.codes ?? [],
                    instructors: dataValue.instructors ?? [],
                });
            } else {
                setRemoteSchedule(null);
            }
        };
        void loadRemote();
        return () => {
            active = false;
        };
    }, [access.mode, currentSession, generation, sessionId, enabled]);

    const storedLayout = !enabled ? null : access.mode === "guest"
        ? getScheduleForDay(selectedDay ?? "")
        : remoteSchedule;
    const {
        layoutVersion,
        assignmentIds,
        instructorIds,
        columns,
        instructors,
        lockedInstructors,
        selectedCourseCodes,
        draggedCourseCodes,
        draggedColumnIndex,
        toggleCourseSelection,
        handleDragStart: startBoardDrag,
        handleDrop,
        handleDropOnCourse,
        addTemporaryColumn: addBoardColumn,
        removeEmptyColumn: removeBoardColumn,
        setInstructorAt: setBoardInstructorAt,
    } = useSchematicBoard({
        courses,
        storedLayout,
        allowStoredEmptyColumns: true,
        instructorRoster,
    });

    // The board counts as unsaved once it differs from the last layout loaded or saved.
    const boardSnapshot = JSON.stringify([
        columns.map((column) => column.map((course) => course.code)),
        instructorIds,
        instructors,
    ]);
    const [savedBoard, setSavedBoard] = useState({
        version: layoutVersion,
        snapshot: boardSnapshot,
    });
    if (savedBoard.version !== layoutVersion) {
        setSavedBoard({ version: layoutVersion, snapshot: boardSnapshot });
    }
    const hasUnsavedChanges = savedBoard.version === layoutVersion &&
        savedBoard.snapshot !== boardSnapshot;

    // Edits made while a save is running would be overwritten when it finishes.
    const [isSaving, setIsSaving] = useState(false);
    const savingRef = useRef(false);
    const blockWhileSaving = () => {
        if (!savingRef.current) {
            return false;
        }
        showAppNotice("Please wait for the schedule to finish saving.", "info");
        return true;
    };
    const handleDragStart: typeof startBoardDrag = (...args) => {
        if (!blockWhileSaving()) startBoardDrag(...args);
    };
    const addTemporaryColumn: typeof addBoardColumn = () => {
        if (!blockWhileSaving()) addBoardColumn();
    };
    const removeEmptyColumn: typeof removeBoardColumn = (...args) => {
        if (!blockWhileSaving()) removeBoardColumn(...args);
    };
    const setInstructorAt: typeof setBoardInstructorAt = (...args) => {
        if (!blockWhileSaving()) setBoardInstructorAt(...args);
    };

    const handleSaveSchedule = async () => {
        if (savingRef.current) {
            return;
        }
        if (!selectedDay) {
            showAppNotice("Please select a day first.", "error");
            return;
        }
        if (
            currentSession && access.mode !== "owner" && access.mode !== "guest"
        ) {
            showAppNotice(
                "This schematic is view-only for shared sessions.",
                "info",
            );
            return;
        }
        if (loading) {
            showAppNotice(
                "The session is still loading. Try again in a moment.",
                "error",
            );
            return;
        }
        if (access.mode !== "guest" && !currentSession) {
            showAppNotice(
                "No session is loaded, so the schedule was not saved. Reload the page and try again.",
                "error",
            );
            return;
        }
        savingRef.current = true;
        setIsSaving(true);
        try {
            await saveSchedule(selectedDay);
        } finally {
            savingRef.current = false;
            setIsSaving(false);
        }
    };

    const saveSchedule = async (selectedDay: string) => {
        const savedSnapshot = boardSnapshot;
        const codes = columns.map((column) =>
            column.map((course) => course.code).join(",")
        );
        setScheduleForDay(selectedDay, {
            assignmentIds,
            instructorIds,
            instructors,
            codes,
        });

        const assignments = columns.map((column, index) => ({
            name: (instructors[index] ?? "").trim(),
            codes: column.map((course) => course.code),
        })).filter((entry) => entry.codes.length > 0 || entry.name);

        setInstructorCoursesForDay(selectedDay, { instructors: assignments });
        setInstructorsForDay(selectedDay, {
            names: assignments.map((entry) => entry.name),
            codes: assignments.map((entry) => entry.codes.join(",")),
        });

        const instructorByCode = new Map<string, string>();
        assignments.forEach((entry) => {
            if (!entry.name) {
                return;
            }
            entry.codes.forEach((code) =>
                instructorByCode.set(code, entry.name)
            );
        });

        const dayStudents = getStudentsForDay(selectedDay, sessionId);
        const updated = dayStudents.map((student) => {
            const instructor = instructorByCode.get(student.code);
            return { ...student, instructor: instructor ?? "" };
        });

        if (access.mode === "owner" && currentSession && sessionId) {
            const nextRemoteSchedule = {
                assignmentIds,
                instructorIds,
                assignments: columns.map((column, index) => ({
                    id: assignmentIds[index],
                    name: instructors[index] ?? "",
                    instructor_id: instructorIds[index] ?? null,
                    classes: column.map((course) => ({
                        code: course.code,
                        level: course.level,
                        start_time: course.startTime,
                        end_time: course.endTime,
                    })),
                })),
                codes,
                instructors,
            };
            try {
                await upsertSchematic(sessionId, nextRemoteSchedule);
            } catch (error) {
                showAppNotice(
                    `Failed to save schedule: ${error instanceof Error ? error.message : "Unknown error"
                    }`,
                    "error",
                );
                return;
            }

            setRemoteSchedule(nextRemoteSchedule);
        }

        setStudentsForDay(selectedDay, updated, sessionId);
        if (sessionId) {
            await invalidateCachedSchematicPdfs(sessionId, selectedDay);
            void prefetchSchematicPdfs({
                day: selectedDay,
                sessionId,
                session: currentSession,
            });
        }
        setSavedBoard({ version: layoutVersion, snapshot: savedSnapshot });
        showAppNotice("Schedule saved successfully!", "success");
    };

    return {
        instructorIds,
        columns,
        instructors,
        lockedInstructors,
        selectedCourseCodes,
        draggedCourseCodes,
        draggedColumnIndex,
        timeLabels,
        scheduleHeightRem,
        scheduleStartMinutes,
        instructorOptions,
        toggleCourseSelection,
        handleDragStart,
        handleDrop,
        handleDropOnCourse,
        handleSaveSchedule,
        hasUnsavedChanges,
        isSaving,
        addTemporaryColumn,
        removeEmptyColumn,
        setInstructorAt,
    };
}
