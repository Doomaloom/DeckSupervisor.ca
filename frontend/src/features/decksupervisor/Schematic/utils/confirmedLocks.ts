import type { SchematicAssignment, SwimmingClass, SwimmingSessionInstructor } from "../../../../lib/serverApi";
import { resolveLock, type Slot } from "../../../../shared/session/confirmedLocks";

export function rosterLockError(classes: SwimmingClass[], original: SwimmingSessionInstructor[], draft: Slot[]) {
    for (const row of classes) {
        const label = row.requested_instructor_label;
        if (row.active === false || !label) continue;
        const slot = resolveLock(label, original);
        // A missing or ambiguous name must remain repairable.
        if (slot && resolveLock(label, draft)?.id !== slot.id) {
            return `Class ${row.code} is locked to ${label}. Keep this instructor and use a unique name.`;
        }
    }
    return "";
}

export function assignmentLockError(
    classes: SwimmingClass[], roster: SwimmingSessionInstructor[], assignments: SchematicAssignment[],
) {
    if (!classes.some(row => row.active !== false && row.requested_instructor_label)) return "";
    const placements = new Map<string, (string | undefined)[]>();
    for (const column of assignments) {
        for (const id of column.classIds) {
            const key = id.toLowerCase();
            const ids = placements.get(key) ?? [];
            ids.push(column.instructorId?.toLowerCase());
            placements.set(key, ids);
        }
    }
    for (const row of classes) {
        const label = row.requested_instructor_label;
        if (row.active === false || !label) continue;
        const slot = resolveLock(label, roster);
        if (!slot?.id) {
            return `Class ${row.code} is locked to ${label}. Check the instructor list for a missing or duplicate name before saving.`;
        }
        const ids = placements.get(row.id?.toLowerCase() ?? "");
        if (ids?.length !== 1 || ids[0] !== slot.id.toLowerCase()) {
            return `Class ${row.code} must stay with ${label}. Review the schematic before saving.`;
        }
    }
    return "";
}
