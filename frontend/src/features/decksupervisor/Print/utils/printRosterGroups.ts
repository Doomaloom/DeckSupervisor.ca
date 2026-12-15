import { getCustomRosterDayKey, getCustomRostersForDay, getStudentsForDay, } from "../../../../lib/storage/storage";
import { getStorageScope } from "../../../../lib/storage/storageScope";
import type { Student, CustomRoster } from "../../../../types/app";
import { buildCustomRosterGroups, buildRosterGroups, } from "../../Rosters/utils";

export function buildRosterGroupsForPrint(
    day: string,
    sessionId?: string,
    customRostersOverride?: CustomRoster[],
    studentsOverride?: Student[],
) {
    const students = studentsOverride ?? getStudentsForDay(day, sessionId);
    const rosterGroups = buildRosterGroups(students);
    if (!day) {
        return rosterGroups;
    }

    const customDayKey = getCustomRosterDayKey(
        day,
        sessionId,
        getStorageScope() === "guest",
    );
    const customRosters = customRostersOverride ??
        getCustomRostersForDay(customDayKey);
    if (customRosters.length === 0) {
        return rosterGroups;
    }

    const rosterByCode = new Map(
        rosterGroups.map((roster) => [roster.code, roster]),
    );
    const studentsById = new Map(
        students.map((student) => [student.id, student]),
    );
    const customGroups = buildCustomRosterGroups(
        customRosters,
        rosterByCode,
        studentsById,
    );
    return [...rosterGroups, ...customGroups];
}
