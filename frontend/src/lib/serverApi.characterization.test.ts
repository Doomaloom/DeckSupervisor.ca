import { describe, expect, it } from "vitest";
import * as api from "./serverApi";

// Characterization: the API barrel exposes exactly these functions (reviewed literal list, taken from the unsplit
// serverApi.ts). Browser QA scripts and many tests replace this module by path; consumers import only from here.
const EXPORTED_FUNCTIONS = [
    "acceptTeamInvite",
    "closeDeviceShare",
    "createDeviceShare",
    "createSession",
    "createSessionShare",
    "createTeam",
    "createTeamInvite",
    "declineTeamInvite",
    "deleteRosterStudentLevelEdit",
    "deleteSession",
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
    "fetchRosterEdits",
    "fetchRosterPrintUpdates",
    "fetchSchematic",
    "fetchSchematics",
    "fetchSessionInstructors",
    "fetchSessionPlannerAnalyze",
    "fetchSharedSessionsToday",
    "fetchSwimmingTeamPage",
    "fetchTeamDetails",
    "fetchTeamMembers",
    "fetchTeamSessions",
    "heartbeatDeviceShare",
    "lookupTeamAccount",
    "removeTeamMember",
    "resolveRosterPrintUpdates",
    "revokeTeamInvite",
    "sanitizePrintClassDetails",
    "saveLessonPlan",
    "searchInvitableProfiles",
    "searchLinkableProfiles",
    "setRosterClassLevel",
    "syncRosterClassHashes",
    "updateProfile",
    "updateSession",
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
    "requestAssignmentsApi",
    "workspaceKeysApi",
    "handoffsApi",
    "schematicsV2Api",
    "schematicMakerV2Api",
    "plannerSharesApi",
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
