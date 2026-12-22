import { describe, expect, it } from "vitest";
import * as api from "./serverApi";

// Characterization: the API barrel exposes exactly these functions (reviewed literal list, taken from the unsplit
// serverApi.ts). Browser QA scripts and many tests replace this module by path; consumers import only from here.
const EXPORTED_FUNCTIONS = [
    "acceptTeamInvite",
    "applyPlannerShareSaveState",
    "closeDeviceShare",
    "closePlannerShare",
    "createDeviceShare",
    "createPlannerShare",
    "createRequestAssignment",
    "createSession",
    "createSessionNote",
    "createSessionReport",
    "createSessionShare",
    "createTeam",
    "createTeamInvite",
    "declineTeamInvite",
    "deleteRequestAssignment",
    "deleteRosterStudentLevelEdit",
    "deleteSession",
    "deleteSessionNote",
    "deleteSessionReport",
    "fetchAccountData",
    "fetchCsvAnalyze",
    "fetchCurrentSession",
    "fetchCurrentTeams",
    "fetchDeviceLessonPlans",
    "fetchFreshLessonPlan",
    "fetchInstructorClasses",
    "fetchInstructorSessions",
    "fetchLessonPlan",
    "fetchMemberTeams",
    "fetchMySessions",
    "fetchOwnedTeams",
    "fetchPlannerShare",
    "fetchReportCardTotals",
    "fetchRequestAssignments",
    "fetchRosterEdits",
    "fetchRosterPrintUpdates",
    "fetchSchematic",
    "fetchSchematics",
    "fetchSessionInstructors",
    "fetchSessionNotes",
    "fetchSessionPlannerAnalyze",
    "fetchSessionReports",
    "fetchSharedSessionsToday",
    "fetchSwimmingTeamPage",
    "fetchTeamDetails",
    "fetchTeamMembers",
    "fetchTeamSessions",
    "heartbeatDeviceShare",
    "joinPlannerShare",
    "leavePlannerShare",
    "lookupTeamAccount",
    "removeTeamMember",
    "resolveRosterPrintUpdates",
    "revokeTeamInvite",
    "sanitizePrintClassDetails",
    "saveLessonPlan",
    "searchInvitableProfiles",
    "searchLinkableProfiles",
    "setRosterClassLevel",
    "syncReportCards",
    "syncRosterClassHashes",
    "updatePlannerShareCallRecord",
    "updatePlannerShareClassLanes",
    "updatePlannerShareClassMetadata",
    "updatePlannerShareClassMove",
    "updatePlannerShareClassStatus",
    "updatePlannerShareDetails",
    "updateProfile",
    "updateRequestAssignment",
    "updateSession",
    "updateSessionNote",
    "updateSessionReport",
    "updateTeam",
    "upsertRosterLevelEdit",
    "upsertRosterStudentLevelEdit",
    "upsertSchematic",
];

const EXPORTED_NAMESPACES = [
    "staffApi",
    "sessionsApi",
    "coverageApi",
    "notesApi",
    "reportsApi",
    "sessionMatchApi",
    "enrolmentsApi",
    "resultRosterApi",
    "rosterEditsV2Api",
    "customRostersV2Api",
    "printUpdatesV2Api",
    "requestAssignmentsV2Api",
    "workspaceKeysApi",
    "handoffsApi",
    "schematicsV2Api",
    "schematicMakerV2Api",
    "plannerSharesV2Api",
] as const;

describe("serverApi barrel", () => {
    it("exports exactly the request functions and namespaces consumers rely on", () => {
        expect(Object.keys(api).sort()).toEqual([...EXPORTED_FUNCTIONS, ...EXPORTED_NAMESPACES].sort());
    });

    it("exports only functions and request namespaces", () => {
        for (const name of EXPORTED_FUNCTIONS) {
            expect(typeof (api as Record<string, unknown>)[name]).toBe("function");
        }
        for (const ns of EXPORTED_NAMESPACES) {
            const obj = (api as Record<string, unknown>)[ns] as Record<string, unknown>;
            expect(typeof obj).toBe("object");
            for (const fn of Object.values(obj)) {
                expect(typeof fn).toBe("function");
            }
        }
    });
});
