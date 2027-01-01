import { assignmentLockError } from "./confirmedLocks";
import type { SchematicLayout, SwimmingClass, SwimmingSessionInstructor } from "../../../../lib/serverApi";

/** Only a named, active column can change who teaches a class.
 * Blank columns leave existing assignments intact (the database requires an instructor). */
export function reviewAssignments(
    classes: SwimmingClass[],
    instructors: SwimmingSessionInstructor[],
    assignments: SchematicLayout["assignments"],
) {
    const named = new Map(instructors.filter(row => row.active !== false && row.display_name.trim())
        .map(row => [row.id, row.display_name.trim()]));
    const placed = new Map<string, string | undefined>();
    for (const column of assignments) {
        for (const id of column.classIds) placed.set(id, column.instructorId);
    }

    const missing: string[] = [];
    const unnamed: string[] = [];
    const changes: string[] = [];
    const rows = classes.filter(row => row.active !== false).map(row => {
        const id = row.id ?? "";
        const instructor = placed.get(id);
        const assigned = instructor && named.has(instructor) ? instructor : undefined;
        if (!placed.has(id)) missing.push(row.code);
        else if (!assigned) unnamed.push(row.code);
        else if (assigned !== row.session_instructor_id) changes.push(row.code + " → " + named.get(assigned));

        return {
            code: row.code,
            level: row.level,
            pool_id: row.pool_id ?? null,
            session_instructor_id: assigned ?? row.session_instructor_id,
            start_time: row.start_time,
            end_time: row.end_time,
        };
    });

    const gaps = [
        missing.length && "Unplaced classes — " + missing.join(", "),
        unnamed.length && "Classes without a named column instructor — " + unnamed.join(", "),
    ].filter(Boolean).join(". ");
    return { rows, changes, gaps, lockError: assignmentLockError(classes, instructors, assignments) };
}
