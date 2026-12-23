import { useEffect, useMemo, useRef, useState } from "react";
import { useCurrentSession } from "../../../../app/hooks/useCurrentSession";
import { showAppNotice } from "../../../../lib/browser/appNotice";
import { getExtractedClassesForSession, onExtractedClassesBySessionUpdated, } from "../../../../lib/storage/extractedClassesStorage";
import { invalidateCachedSchematicPdfs } from "../../../../lib/cache/printPdfCache";
import { getScheduleForDay, getStudentsForDay, onStudentsUpdated, setInstructorCoursesForDay, setInstructorsForDay, setScheduleForDay, setStudentsForDay, } from "../../../../lib/storage/storage";
import type { ExtractedClass, Student } from "../../../../types/app";
import { prefetchSchematicPdfs } from "../../Print/services/printCachePrefetch";
import { normalizeCourseCodeForCompare } from "../utils/courseCode";
import { buildCourses } from "../utils/courses";
import { useSchematicEditor } from "../Schematic.logic";

// Guests and the local print preview use the day saved on this device.
// Signed-in layouts are resolved from the session's class and instructor IDs.
export function useSchematicSchedule(selectedDay: string | null, enabled = true) {
    const { access, session: currentSession, sessionId, loading } =
        useCurrentSession({ enabled });
    const active = enabled && access.mode === "guest" && !loading;
    const [students, setStudents] = useState<Student[]>([]);
    const [extractedClasses, setExtractedClasses] = useState<ExtractedClass[]>(
        [],
    );
    useEffect(() => {
        if (!active) {
            setStudents([]);
            return;
        }
        const load = () => setStudents(getStudentsForDay(selectedDay ?? "", sessionId));
        load();
        return onStudentsUpdated(day => {
            if (day === selectedDay) load();
        });
    }, [selectedDay, sessionId, active]);

    useEffect(() => {
        if (!active || !sessionId) {
            setExtractedClasses([]);
            return;
        }
        const load = () => setExtractedClasses(getExtractedClassesForSession(sessionId));
        load();
        return onExtractedClassesBySessionUpdated(updatedSessionId => {
            if (updatedSessionId === sessionId) load();
        });
    }, [sessionId, active]);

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
    const instructorRoster = useMemo(
        () =>
            currentSession?.instructors.map((row, index) => ({
                id: row.id ?? `legacy-${index}`,
                name: row.name,
            })),
        [currentSession?.instructors],
    );
    const [isSaving, setIsSaving] = useState(false);
    const savingRef = useRef(false);
    const { board, assignmentIds, hasUnsavedChanges, markSaved } = useSchematicEditor({
        courses,
        storedLayout: active ? getScheduleForDay(selectedDay ?? "") : null,
        instructorRoster,
        readOnly: !active,
        isSaving: () => savingRef.current,
    });
    const { columns, instructors, instructorIds } = board;

    const handleSaveSchedule = async () => {
        if (savingRef.current) {
            return;
        }
        if (!selectedDay) {
            showAppNotice("Please select a day first.", "error");
            return;
        }
        if (loading) {
            showAppNotice(
                "The session is still loading. Try again in a moment.",
                "error",
            );
            return;
        }
        if (!active) {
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

        setStudentsForDay(selectedDay, updated, sessionId);
        if (sessionId) {
            await invalidateCachedSchematicPdfs(sessionId, selectedDay);
            void prefetchSchematicPdfs({
                day: selectedDay,
                sessionId,
                session: currentSession,
            });
        }
        markSaved();
        showAppNotice("Schedule saved successfully!", "success");
    };

    return {
        board,
        columns,
        instructors,
        session: currentSession,
        handleSaveSchedule,
        hasUnsavedChanges,
        isSaving,
    };
}
