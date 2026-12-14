import { storeProcessedRosters } from "../../../../shared/rosters/rosterProcessing";
import { getCsvImportDatasetForSession } from "../../../../lib/storage/csvImportDatasetStorage";
import { type CsvReconcileTarget, deriveCsvDataForSession, } from "../../../../shared/rosters/csvImportReconcile";
import { setExtractedClassesForSession } from "../../../../lib/storage/extractedClassesStorage";
import { getCustomRosterDayKey, getCustomRostersForDay, getInstructorCoursesForDay, getScheduleForDay, getStudentsForDay, setStudentsForDay, } from "../../../../lib/storage/storage";
import type { ClassRoster, Student } from "../../../../types/app";

export function buildAssignedInstructorMap(day: string) {
    const map = new Map<string, string>();
    (getInstructorCoursesForDay(day)?.instructors ?? []).forEach((entry) => {
        const name = entry.name.trim();
        if (!name) {
            return;
        }
        entry.codes.forEach((code) => {
            const trimmed = code.trim();
            if (trimmed) {
                map.set(trimmed, name);
            }
        });
    });
    return map;
}

export function applyAssignedInstructorsToRosters(
    day: string,
    rosters: ClassRoster[],
) {
    const assignedByCode = buildAssignedInstructorMap(day);
    return rosters.map((roster) => {
        const assignedInstructor = assignedByCode.get(roster.code.trim()) ??
            roster.instructor ?? "";
        return {
            ...roster,
            instructor: assignedInstructor,
            students: roster.students.map((student) => ({
                ...student,
                instructor: assignedInstructor || student.instructor || "",
            })),
        };
    });
}

export function getRemovedCodeDependencyMessage(
    day: string,
    sessionId: string,
    isGuest: boolean,
    removedCodes: string[],
) {
    if (removedCodes.length === 0) {
        return "";
    }

    const removedSet = new Set(
        removedCodes.map((code) => code.trim()).filter(Boolean),
    );

    const scheduledCodes = (getScheduleForDay(day)?.codes ?? [])
        .flatMap((column) => column.split(","))
        .map((code) => code.trim())
        .filter(Boolean);

    if (scheduledCodes.some((code) => removedSet.has(code))) {
        return "Cannot remove that raw location because some of its classes are already placed in the schematic. Clear those assignments first.";
    }

    const assignedCodes = (getInstructorCoursesForDay(day)?.instructors ?? [])
        .flatMap((entry) => entry.codes.map((code) => code.trim()))
        .filter(Boolean);

    if (assignedCodes.some((code) => removedSet.has(code))) {
        return "Cannot remove that raw location because classes from it already have instructor assignments. Clear those assignments first.";
    }

    const customRosterKey = getCustomRosterDayKey(day, sessionId, isGuest);
    const customRosters = getCustomRostersForDay(customRosterKey);
    if (
        customRosters.some((roster) =>
            roster.sourceCodes.some((code) => removedSet.has(code.trim()))
        )
    ) {
        return "Cannot remove that raw location because custom rosters depend on classes from it. Remove those custom rosters first.";
    }

    return "";
}

// Class and swimmer level edits live only in the stored students (guests have
// no server copy), so rebuilding them from the CSV must put the edits back.
export function restoreEditedStudentLevels(
    previous: Array<[string, Student[]]>,
    sessionId: string,
) {
    previous.forEach(([day, oldStudents]) => {
        const edited = new Map<
            string,
            { level: string; classLevel?: string }
        >();
        oldStudents.forEach((student) => {
            const level = student.level?.trim();
            if (
                student.class_level ||
                (level && level !== student.service_name?.trim())
            ) {
                edited.set(student.id, {
                    level: student.level,
                    classLevel: student.class_level,
                });
            }
        });
        if (edited.size === 0) {
            return;
        }
        const current = getStudentsForDay(day, sessionId);
        let changed = false;
        const next = current.map((student) => {
            const saved = edited.get(student.id);
            if (
                saved === undefined ||
                (saved.level === student.level &&
                    saved.classLevel === student.class_level)
            ) {
                return student;
            }
            changed = true;
            const { class_level: _dropped, ...rest } = student;
            return saved.classLevel
                ? { ...rest, level: saved.level, class_level: saved.classLevel }
                : { ...rest, level: saved.level };
        });
        if (changed) {
            setStudentsForDay(day, next, sessionId);
        }
    });
}

export function refreshImportedSessionDataForSession(
    sessionId: string,
    target: CsvReconcileTarget,
) {
    if (!sessionId || !target.sessionDay.trim()) {
        return false;
    }

    const dataset = getCsvImportDatasetForSession(sessionId);
    if (!dataset) {
        return false;
    }

    const derived = deriveCsvDataForSession(target, dataset);
    setExtractedClassesForSession(sessionId, derived.classes);

    const hasRosterData =
        Object.keys(dataset.rostersByCandidate ?? {}).length > 0;
    if (hasRosterData) {
        if (derived.rosters.length > 0) {
            const previousStudents = Array.from(
                new Set(derived.rosters.map((roster) => roster.day)),
            ).map((day): [string, Student[]] => [
                day,
                getStudentsForDay(day, sessionId),
            ]);
            storeProcessedRosters(
                applyAssignedInstructorsToRosters(
                    target.sessionDay,
                    derived.rosters,
                ),
                sessionId,
            );
            restoreEditedStudentLevels(previousStudents, sessionId);
        } else {
            setStudentsForDay(target.sessionDay, [], sessionId);
        }
    }

    return true;
}

