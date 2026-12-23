import type { SessionRecord } from "../../../../app/hooks/useCurrentSession";
import { getCsvImportDatasetForSession } from "../../../../lib/storage/csvImportDatasetStorage";
import { deriveCsvDataForSession } from "../../../../shared/rosters/csvImportReconcile";
import { getExtractedClassesForSession } from "../../../../lib/storage/extractedClassesStorage";
import { getLoadedRosterSession } from "../../../../lib/storage/loadedRosterSession";
import { getStorageScope } from "../../../../lib/storage/storageScope";
import { getInstructorsForDay, getStudentsForDay } from "../../../../lib/storage/storage";
import { buildCourses } from "./exportPackage";

// Guests work with their own local session. Signed-in sessions are exported
// by PrivateExport using the verified assignments and encrypted workspace.
export async function loadExportCourses(session: SessionRecord) {
    if (getStorageScope() !== "guest") throw new Error("The guest workspace is unavailable.");
    let metadata = getExtractedClassesForSession(session.id);
    if (!metadata.length) {
        const dataset = getCsvImportDatasetForSession(session.id);
        if (dataset) {
            metadata = deriveCsvDataForSession(
                {
                    sessionDay: session.session_day,
                    sessionSeason: session.session_season,
                    sessionYear: session.session_year,
                    sourceLocations: session.source_locations,
                    sessionStartTime24: session.session_start_time24,
                    sessionEndTime24: session.session_end_time24,
                },
                dataset,
            ).classes;
        }
    }
    // Only this session's own roster cache, never another same-weekday session's.
    let students = getStudentsForDay(session.session_day, session.id);
    const source = getLoadedRosterSession(session.session_day);
    if (students.length === 0 && source && source !== session.id) {
        throw new Error(
            "The loaded roster belongs to another session. Load the selected session’s CSV before exporting.",
        );
    }
    // Assignments are stored by weekday, so a later upload can replace
    // them. In that case use the selected session's own roster rows.
    const local = source === session.id ? getInstructorsForDay(session.session_day) : null;
    const names = local?.names ?? [];
    const codes = local?.codes ?? [];
    const assignments = new Map<string, string>();
    codes.forEach((group, i) =>
        group
            .split(",")
            .map((code) => code.trim())
            .filter(Boolean)
            .forEach((code) => {
                const name = (names[i] ?? "").trim();
                if (assignments.has(code) && assignments.get(code) !== name) {
                    throw new Error(`Class ${code} is assigned to more than one instructor in Schematic.`);
                }
                assignments.set(code, name);
            }),
    );
    students = students.map((student) =>
        assignments.has(student.code) ? { ...student, instructor: assignments.get(student.code)! } : student,
    );
    return buildCourses(session, metadata, students).map((course) =>
        assignments.has(course.code) ? { ...course, instructor: assignments.get(course.code)! } : course,
    );
}
