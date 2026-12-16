import { rosterToStudents } from "../../../../shared/rosters/rosterProcessing";
import type { RosterPrintUpdate, UploadedPrintRoster } from "../../../../lib/api/rosters/rosterPrintUpdates";
import { getStudentsForDay } from "../../../../lib/storage/storage";
import { buildAttendancePrintItems, buildRosterGroups } from "../../Rosters/utils";

export function buildUpdatePrintItems(
    sessionId: string,
    updates: RosterPrintUpdate[],
    snapshots: Record<string, UploadedPrintRoster>,
) {
    return updates.flatMap((update) => {
        const snapshot = snapshots[update.code];
        if (!snapshot || snapshot.hash !== update.roster_hash) {
            throw new Error(`Upload the latest roster for class ${update.code} on this device before printing.`);
        }
        const roster = snapshot.roster;
        const students = rosterToStudents([roster]);
        const group = buildRosterGroups(students)[0] ?? {
            code: roster.code,
            serviceName: roster.serviceName,
            level: roster.serviceName,
            time: roster.time,
            instructor: roster.instructor,
            location: roster.location,
            schedule: roster.schedule,
            students: [],
        };
        // Assignment changes are not student changes. Use this session's
        // current local assignment when its roster is loaded.
        const current = getStudentsForDay(roster.day, sessionId).find((s) => s.code === roster.code && s.instructor);
        if (current) group.instructor = current.instructor;
        return buildAttendancePrintItems(group);
    });
}
