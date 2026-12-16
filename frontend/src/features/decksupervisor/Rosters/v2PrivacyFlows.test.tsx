import { act, renderHook, waitFor } from "@testing-library/react";
import { webcrypto } from "node:crypto";
import type React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PrivateWorkspaceProvider, usePrivateWorkspace } from "../../../app/providers/PrivateWorkspaceContext";
import {
    customRostersV2Api,
    enrolmentsApi,
    resultRosterApi,
    fetchCsvAnalyze,
    printUpdatesV2Api,
    rosterEditsV2Api,
    sessionMatchApi,
    sessionsApi,
    workspaceKeysApi,
} from "../../../lib/serverApi";
import { showAppNotice } from "../../../lib/browser/appNotice";
import { MemoryKeyProvider } from "../../../platform/private-workspace";
import { ControlledClock } from "../../../platform/private-workspace/testing/controlledClock";
import { FakeIndexedDbBackend } from "../../../platform/private-workspace/testing/fakeIndexedDb";
import { installRecordingWebStorage } from "../../../platform/private-workspace/testing/fakeWebStorage";
import { SWIMMING } from "../../../state/api/accounts/accountCapabilities";
import { useCustomRostersPanelLogic } from "./CustomRostersPanel/CustomRostersPanel.logic";
import { useCustomRosters } from "./hooks/useCustomRosters";
import { useRosterEdits } from "./hooks/useRosterEdits";
import { useRostersLogic } from "./Rosters.logic";
import { registerRostersInWorkspace } from "./v2RosterSync";
import type { V2RosterStudent } from "./types";

const ACCOUNT_A = "00000000-0000-4000-8000-0000000000a1";
const SESSION_ID = "00000000-0000-4000-8000-000000001001";
const CLASS_ID = "00000000-0000-4000-8000-000000003001";
const ENR_1 = "00000000-0000-4000-8000-000000005001";
const GROUP_1 = "00000000-0000-4000-8000-000000006001";
const TEAM_ID = "00000000-0000-4000-8000-000000007001";

const authState = vi.hoisted(() => ({
    accountType: "part_time" as "part_time" | "full_time" | null,
    isGuest: false,
    user: { id: "00000000-0000-4000-8000-0000000000a1" },
    capabilities: {
        accountId: "00000000-0000-4000-8000-0000000000a1",
        emailConfirmed: true,
        roles: [{ role: "programmer", programId: "00000000-0000-0000-0000-000000005001", scopes: [{ centreId: "c1" }] }],
        designations: [{ programId: "00000000-0000-4000-8000-000000005001" }],
        staffLinked: true,
    },
}));

vi.mock("../../../app/providers/AuthContext", () => ({
    useAuth: () => authState,
}));
vi.mock("../../../app/providers/DayContext", () => ({
    useDay: () => ({ selectedDay: "Sa" }),
}));
vi.mock("../../../app/hooks/useCurrentSession", () => ({
    useCurrentSession: () => ({
        access: { mode: "owner", allowRosterEdits: true },
        sessionId: SESSION_ID,
        session: null,
    }),
}));
vi.mock("../../../app/hooks/useCurrentTeam", () => ({
    useCurrentTeam: () => ({ currentTeamId: TEAM_ID, currentTeam: { name: "Aquatics" } }),
}));
vi.mock("../../../app/hooks/useCurrentTerm", () => ({
    useCurrentTerm: () => ({ currentTerm: { key: "fall:2026", label: "Fall 2026", season: "Fall", year: 2026 } }),
}));
vi.mock("../../../lib/browser/appNotice", () => ({
    showAppNotice: vi.fn(),
}));
vi.mock("../../../lib/serverApi", async (importOriginal) => {
    const actual = await importOriginal<typeof import("../../../lib/serverApi")>();
    return {
        ...actual,
        fetchAccountData: vi.fn(),
        fetchCsvAnalyze: vi.fn(),
        sessionsApi: {
            current: vi.fn().mockResolvedValue({ session: {}, classes: [], instructors: [] }),
        },
        enrolmentsApi: { register: vi.fn() },
        resultRosterApi: { get: vi.fn().mockResolvedValue({revision: 0, enrolmentIds: []}), replace: vi.fn().mockResolvedValue({revision: 1}) },
        printUpdatesV2Api: { list: vi.fn(), syncHashes: vi.fn(), resolve: vi.fn() },
        rosterEditsV2Api: {
            list: vi.fn(),
            setClassLevel: vi.fn(),
            setStudentLevel: vi.fn(),
            clearClass: vi.fn(),
            clearStudent: vi.fn(),
        },
        customRostersV2Api: {
            list: vi.fn(),
            save: vi.fn(),
            remove: vi.fn(),
        },
        sessionMatchApi: {
            match: vi.fn(),
        },
        workspaceKeysApi: { issue: vi.fn(), release: vi.fn(), revoke: vi.fn() },
    };
});

describe("Rosters v2 privacy & FD-39 flows", () => {
    let clock: ControlledClock;
    let idb: FakeIndexedDbBackend;
    let storage: ReturnType<typeof installRecordingWebStorage>;

    beforeEach(() => {
        clock = new ControlledClock(1_760_000_000_000);
        idb = new FakeIndexedDbBackend();
        storage = installRecordingWebStorage();
        vi.clearAllMocks();
        authState.accountType = "part_time";
        vi.mocked(rosterEditsV2Api.list).mockResolvedValue({ classes: [], enrolments: [] });
        vi.mocked(customRostersV2Api.list).mockResolvedValue({ groups: [] });
        vi.mocked(printUpdatesV2Api.syncHashes).mockResolvedValue(undefined);
        vi.mocked(sessionsApi.current).mockResolvedValue({
            session: { id: SESSION_ID },
            classes: [{ id: CLASS_ID, code: "101", level: "Swimmer 1", start_time: "09:00", end_time: "09:30", session_instructor_id: "i1" }],
            instructors: [{ id: "i1", display_name: "Coach Alex" }],
        } as never);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    function makeWrapper() {
        const memKeys = new MemoryKeyProvider(
            () => clock.wallNow(),
            (bytes) => webcrypto.getRandomValues(bytes),
        );
        return ({ children }: { children: React.ReactNode }) => (
            <PrivateWorkspaceProvider
                accountId={ACCOUNT_A}
                isGuest={false}
                keyProvider={memKeys}
                autoUnlock={true}
                env={{
                    clock,
                    crypto: webcrypto as unknown as Crypto,
                    indexedDB: idb.factory(),
                    createChannel: null,
                    locks: null,
                }}
            >
                {children}
            </PrivateWorkspaceProvider>
        );
    }

    it("registers match keys without sending names, surfaces duplicate_key review items, and syncs allow-listed print hashes", async () => {
        vi.mocked(enrolmentsApi.register).mockImplementation(async (_classId, keys) => ({
            enrolments: [{ match_key: keys[0], enrolment_id: ENR_1 }],
            review: [
                { match_key: keys[1], reason: "duplicate_key" },
                { match_key: keys[2], reason: "duplicate_key" },
            ],
        }));

        const { result } = renderHook(() => usePrivateWorkspace(), { wrapper: makeWrapper() });
        await waitFor(() => expect(result.current.isLocked).toBe(false));

        const res = await act(async () =>
            registerRostersInWorkspace({
                sessionId: SESSION_ID,
                rosters: [
                    {
                        code: "101",
                        serviceName: "Swimmer 1",
                        day: "Sa",
                        time: "09:00-09:30",
                        location: "Pool",
                        schedule: "Sa",
                        instructor: "",
                        students: [
                            { name: "Alice Secret", phone: "555-0100", instructor: "", level: "Swimmer 1" },
                            { name: "Twin Secret", phone: "555-0101", instructor: "", level: "Swimmer 1" },
                            { name: "Twin Secret", phone: "555-0101", instructor: "", level: "Swimmer 1" },
                        ],
                    },
                ],
                serverClasses: [{ id: CLASS_ID, code: "101", level: "Swimmer 1", start_time: "09:00", end_time: "09:30" }],
                workspace: result.current,
            })
        );

        const sentKeys = vi.mocked(enrolmentsApi.register).mock.calls[0][1];
        expect(sentKeys.every((k) => /^[0-9a-f]{64}$/.test(k))).toBe(true);
        expect(JSON.stringify(sentKeys)).not.toContain("Alice");
        expect(JSON.stringify(sentKeys)).not.toContain("Twin");
        expect(res.students[0].enrolment_id).toBe(ENR_1);
        expect(res.reviewItems).toHaveLength(1);
        expect(resultRosterApi.replace).not.toHaveBeenCalled();
        expect(res.reviewItems[0]).toMatchObject({
            code: "101",
            reason: "duplicate_key",
            candidateNames: ["Twin Secret", "Twin Secret"],
        });

        // Print hash sync payload contains allow-listed class_details only (no participant names)
        const syncPayload = vi.mocked(printUpdatesV2Api.syncHashes).mock.calls[0];
        expect(JSON.stringify(syncPayload)).not.toContain("Alice");
        expect(JSON.stringify(syncPayload)).not.toContain("Twin");
        expect(storage.local.writes).toBe(0);
    });

    it("uses enrolment_id for v2 level edits without touching localStorage", async () => {
        vi.mocked(rosterEditsV2Api.setStudentLevel).mockResolvedValue(undefined);
        vi.mocked(rosterEditsV2Api.setClassLevel).mockResolvedValue(undefined);

        const initial: V2RosterStudent[] = [
            {
                id: ENR_1,
                service_name: "Swimmer 1",
                code: "101",
                day: "Sa",
                time: "09:00-09:30",
                location: "Pool",
                schedule: "Sa",
                name: "Alice Secret",
                phone: "",
                instructor: "Coach Alex",
                level: "Swimmer 1",
                registered_level: "Swimmer 1",
                waitlist: false,
                class_id: CLASS_ID,
                enrolment_id: ENR_1,
            },
        ];

        const { result } = renderHook(
            () => {
                const setStudents = vi.fn();
                return useRosterEdits({
                    selectedDay: "Sa",
                    students: initial,
                    setStudents,
                    sessionId: SESSION_ID,
                    currentUserId: ACCOUNT_A,
                    canEdit: true,
                });
            },
            { wrapper: makeWrapper() },
        );

        await act(async () => {
            result.current.handleStudentLevelChange(ENR_1, "Swimmer 2");
        });
        await waitFor(() =>
            expect(rosterEditsV2Api.setStudentLevel).toHaveBeenCalledWith(CLASS_ID, ENR_1, "Swimmer 2")
        );

        await act(async () => {
            result.current.handleClassLevelChange("101", "Swimmer 3");
        });
        await waitFor(() =>
            expect(rosterEditsV2Api.setClassLevel).toHaveBeenCalledWith(CLASS_ID, "Swimmer 3")
        );
        expect(storage.local.writes).toBe(0);
    });

    it("guards v2 custom rosters against stale background loads, symbol-only labels, and 409 conflicts (FD-39)", async () => {
        let resolveSlowLoad!: (val: { groups: never[] }) => void;
        vi.mocked(customRostersV2Api.list).mockImplementationOnce(
            () => new Promise((resolve) => { resolveSlowLoad = resolve; }),
        );
        vi.mocked(customRostersV2Api.save).mockResolvedValueOnce({
            group: {
                id: GROUP_1,
                session_id: SESSION_ID,
                label: "Group A",
                class_ids: [CLASS_ID],
                enrolment_ids: [ENR_1],
                revision: 1,
            },
        });

        const { result } = renderHook(
            () => useCustomRosters("Sa", [], SESSION_ID),
            { wrapper: makeWrapper() },
        );

        // Reject whitespace / symbol-only label
        await act(async () => {
            await result.current.saveCustomRosters([
                {
                    id: GROUP_1,
                    serviceName: " --- ",
                    sourceCodes: ["101"],
                    studentIds: [ENR_1],
                    createdAt: new Date().toISOString(),
                },
            ]);
        });
        expect(showAppNotice).toHaveBeenCalledWith(
            expect.stringMatching(/letters or numbers/i),
            "error",
        );
        expect(customRostersV2Api.save).not.toHaveBeenCalled();

        // Save valid group while initial list load is still in flight
        await act(async () => {
            await result.current.saveCustomRosters([
                {
                    id: GROUP_1,
                    serviceName: "Group A",
                    sourceCodes: ["101"],
                    studentIds: [ENR_1],
                    createdAt: new Date().toISOString(),
                },
            ]);
        });
        expect(result.current.customRosters).toHaveLength(1);

        // Stale background load resolves AFTER save -> must NOT overwrite saved group
        await act(async () => {
            resolveSlowLoad({ groups: [] });
            await Promise.resolve();
        });
        expect(result.current.customRosters).toHaveLength(1);
        expect(result.current.customRosters[0].serviceName).toBe("Group A");

        // 409 revision conflict triggers reload
        const conflict = new Error("Conflict") as Error & { status?: number };
        conflict.status = 409;
        vi.mocked(customRostersV2Api.save).mockRejectedValueOnce(conflict);
        vi.mocked(customRostersV2Api.list).mockResolvedValueOnce({
            groups: [
                {
                    id: GROUP_1,
                    session_id: SESSION_ID,
                    label: "Server Group",
                    class_ids: [CLASS_ID],
                    enrolment_ids: [ENR_1],
                    revision: 2,
                },
            ],
        });

        await act(async () => {
            await result.current.saveCustomRosters([
                {
                    id: GROUP_1,
                    serviceName: "Group B",
                    sourceCodes: ["101"],
                    studentIds: [ENR_1],
                    createdAt: new Date().toISOString(),
                },
            ]);
        });

        expect(showAppNotice).toHaveBeenCalledWith(
            expect.stringMatching(/updated in another session/i),
            "error",
        );
        expect(result.current.customRosters[0].serviceName).toBe("Server Group");
    });

    it("full-time v2 upload parses locally without /api/analyzeCSV and avoids plaintext storage", async () => {
        authState.accountType = "full_time";
        vi.spyOn(window, "confirm").mockReturnValue(true);
        vi.mocked(workspaceKeysApi.issue).mockResolvedValue({ key_ref: "key", key: "unused", expires_at: new Date(Date.now() + 60000).toISOString() });
        vi.mocked(sessionMatchApi.match).mockResolvedValue({
            sessions: [
                {
                    id: SESSION_ID,
                    program_id: SWIMMING,
                    centre_id: "c1",
                    centre_name: "Main Pool",
                    season: "Fall",
                    year: 2026,
                    weekday: 6,
                    start_date: "2026-09-12",
                    end_date: "2026-11-14",
                    start_time: "08:30",
                    end_time: "12:00",
                    classes: [
                        {
                            id: CLASS_ID,
                            code: "101",
                            level: "Swimmer 1",
                            session_instructor_id: "i1",
                            start_time: "09:00",
                            end_time: "09:30",
                        },
                    ],
                },
            ],
        });
        vi.mocked(enrolmentsApi.register).mockImplementation(async (_id, keys) => ({
            enrolments: keys.map((k, idx) => ({ match_key: k, enrolment_id: `enr-${idx}` })),
            review: keys.map((k) => ({ match_key: k, reason: "duplicate_key" })),
        }));

        const { result } = renderHook(() => useRostersLogic(), { wrapper: makeWrapper() });
        await waitFor(() => expect(result.current.view).toBe("fullTime"));
        await waitFor(() => expect(result.current.workspace.isLocked).toBe(false));

        const csvContent = [
            "EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName,AttendeePhone",
            '101,Swimmer 1,Saturday,9:00 AM - 9:30 AM,From 2026-09-12 to 2026-11-14,Main Pool,"Secret, Alice",555-0100',
        ].join("\n");
        const file = new File([csvContent], "rosters.csv", { type: "text/csv" });

        await act(async () => {
            if (result.current.view === "fullTime") {
                await result.current.handleFullTimeRosterUpload(file);
            }
        });

        expect(fetchCsvAnalyze).not.toHaveBeenCalled();
        expect(sessionMatchApi.match).toHaveBeenCalledWith(
            expect.objectContaining({ programId: SWIMMING }),
        );
        expect(workspaceKeysApi.issue).toHaveBeenCalledWith({ kind: "roster", session_id: SESSION_ID });
        expect(enrolmentsApi.register).toHaveBeenCalledWith(CLASS_ID, expect.any(Array));
        expect(resultRosterApi.replace).toHaveBeenCalledWith(CLASS_ID, 0, ["enr-0"]);
        expect(result.current.workspace.localTeamRoster?.classes).toHaveLength(1);
        vi.mocked(window.confirm).mockReturnValue(false);
        await act(async () => {
            if (result.current.view === "fullTime") await result.current.handleFullTimeRosterUpload(file);
        });
        expect(result.current.workspace.localTeamRoster?.classes).toHaveLength(1);
        if (result.current.view === "fullTime") expect(result.current.enrolmentReviewItems[0]?.candidateNames).toContain("Alice Secret");
        act(() => result.current.workspace.lockNow());
        await waitFor(() => {
            if (result.current.view === "fullTime") expect(result.current.enrolmentReviewItems).toEqual([]);
        });
        expect(storage.session.writes).toBe(0);
        expect(storage.local.writes).toBe(0);
    });

    it("rejects local CSV classes outside the active session without replacing the saved roster", async () => {
        const roles = authState.capabilities.roles;
        authState.capabilities.roles = [];
        const { result } = renderHook(() => useRostersLogic(), { wrapper: makeWrapper() });
        await waitFor(() => expect(result.current.view === "partTime" && result.current.localUploadReady).toBe(true));
        vi.mocked(enrolmentsApi.register).mockImplementation(async (_id, keys) => ({ enrolments: keys.map((key) => ({ match_key: key, enrolment_id: ENR_1 })), review: [] }));
        const csv = (code: string) => new File([
            `EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName,AttendeePhone\n${code},Swimmer 1,Saturday,9:00 AM - 9:30 AM,Saturday,Main Pool,Secret Swimmer,5550100`,
        ], "roster.csv");
        await act(async () => { if (result.current.view === "partTime") await result.current.handleLocalRosterUpload(csv("101")); });
        expect(result.current.workspace.isLocked).toBe(false);
        vi.mocked(enrolmentsApi.register).mockClear();
        await act(async () => { if (result.current.view === "partTime") await result.current.handleLocalRosterUpload(csv("999")); });
        expect(enrolmentsApi.register).not.toHaveBeenCalled();
        expect(showAppNotice).toHaveBeenCalledWith(expect.stringMatching(/no classes.*match/i), "error");
        const handles = await result.current.workspace.listRosterHandles();
        const roster = await result.current.workspace.loadRoster<{ students: Array<{ code: string }> }>(handles[0]);
        expect(roster.students.map((student) => student.code)).toEqual(["101"]);
        authState.capabilities.roles = roles;
    });

    it("discards a Team CSV if the workspace locks while the file is being read", async () => {
        authState.accountType = "full_time";
        const { result } = renderHook(() => useRostersLogic(), { wrapper: makeWrapper() });
        await waitFor(() => expect(result.current.workspace.isLocked).toBe(false));
        let finish!: (value: string) => void;
        const file = { name: "late.csv", text: () => new Promise<string>((resolve) => { finish = resolve; }) } as File;
        let pending!: Promise<void>;
        act(() => {
            if (result.current.view === "fullTime") pending = result.current.handleFullTimeRosterUpload(file);
        });
        act(() => result.current.workspace.lockNow());
        await act(async () => { finish("EventID,AttendeeName\n101,Private Name"); await pending; });
        expect(sessionMatchApi.match).not.toHaveBeenCalled();
        expect(result.current.workspace.localTeamRoster).toBeNull();
    });

    it("allows canEditRosters in v2 responsible mode (even when accountType is null) and exposes fullTime view for swimming programmer", async () => {
        authState.accountType = null;
        // Non-programmer supervisor with responsible access -> partTime view & canEditRosters === true
        authState.capabilities.roles = [];
        vi.mocked(sessionsApi.current).mockResolvedValue({
            session: { id: SESSION_ID },
            access: { mode: "responsible" },
            classes: [{ id: CLASS_ID, code: "101", level: "Swimmer 1", start_time: "09:00", end_time: "09:30", session_instructor_id: "i1" }],
            instructors: [{ id: "i1", display_name: "Coach Alex" }],
        } as never);

        const { result, rerender, unmount } = renderHook(() => useRostersLogic(), { wrapper: makeWrapper() });
        await waitFor(() => expect(result.current.view).toBe("partTime"));
        if (result.current.view === "partTime") {
            await waitFor(() => expect(result.current.canEditRosters).toBe(true));
        }

        // Linked-only instructor access -> canEditRosters === false
        vi.mocked(sessionsApi.current).mockResolvedValue({
            session: { id: SESSION_ID },
            access: { mode: "linked" },
            classes: [],
            instructors: [],
        } as never);
        const { result: linkedResult, unmount: unmountLinked } = renderHook(() => useRostersLogic(), { wrapper: makeWrapper() });
        await waitFor(() => {
            if (linkedResult.current.view === "partTime") {
                expect(linkedResult.current.canEditRosters).toBe(false);
            }
        });

        unmountLinked();
        // Swimming programmer with accountType === null -> fullTime view
        authState.capabilities.roles = [{ role: "programmer", programId: SWIMMING, scopes: [{ centreId: "c1" }] }];
        rerender();
        await waitFor(() => expect(result.current.view).toBe("fullTime"));
        unmount();
    });

    it("recomputes class_ids, enrolment_ids, and session_instructor_id when editing an existing v2 custom roster and rolls back non-409 errors", async () => {
        const CLASS_2 = "00000000-0000-4000-8000-000000003002";
        const ENR_2 = "00000000-0000-4000-8000-000000005002";
        const students: V2RosterStudent[] = [
            {
                id: ENR_1,
                service_name: "Swimmer 1",
                code: "101",
                day: "Sa",
                time: "09:00-09:30",
                location: "Pool",
                schedule: "Sa",
                name: "Alice",
                phone: "",
                instructor: "Coach Alex",
                level: "Swimmer 1",
                waitlist: false,
                class_id: CLASS_ID,
                enrolment_id: ENR_1,
            },
            {
                id: ENR_2,
                service_name: "Swimmer 2",
                code: "102",
                day: "Sa",
                time: "09:00-09:30",
                location: "Pool",
                schedule: "Sa",
                name: "Bob",
                phone: "",
                instructor: "Coach Pat",
                level: "Swimmer 2",
                waitlist: false,
                class_id: CLASS_2,
                enrolment_id: ENR_2,
            },
        ];

        vi.mocked(customRostersV2Api.list).mockResolvedValue({
            groups: [
                {
                    id: GROUP_1,
                    session_id: SESSION_ID,
                    label: "Swimmer 1",
                    session_instructor_id: "inst-1",
                    class_ids: [CLASS_ID],
                    enrolment_ids: [ENR_1],
                    revision: 1,
                },
            ],
        });
        vi.mocked(customRostersV2Api.save).mockResolvedValue({
            group: {
                id: GROUP_1,
                session_id: SESSION_ID,
                label: "Swimmer 2",
                session_instructor_id: "inst-2",
                class_ids: [CLASS_2],
                enrolment_ids: [ENR_2],
                revision: 2,
            },
        });

        const v2Meta = {
            instructors: [
                { id: "inst-1", display_name: "Coach Alex" },
                { id: "inst-2", display_name: "Coach Pat" },
            ],
        };
        const panelRosters = [
            {
                code: "101",
                serviceName: "Swimmer 1",
                level: "Swimmer 1",
                time: "09:00-09:30",
                instructor: "Coach Alex",
                location: "Pool",
                schedule: "Sa",
                students: [students[0]],
            },
            {
                code: "102",
                serviceName: "Swimmer 2",
                level: "Swimmer 2",
                time: "09:00-09:30",
                instructor: "Coach Pat",
                location: "Pool",
                schedule: "Sa",
                students: [students[1]],
            },
        ];
        const instructorOptions = ["Coach Alex", "Coach Pat"];
        const onPrintRoster = vi.fn();
        const { result } = renderHook(
            () => {
                const hook = useCustomRosters("Sa", students, SESSION_ID, undefined, v2Meta);
                const panel = useCustomRostersPanelLogic({
                    rosters: panelRosters,
                    instructorOptions,
                    customRosters: hook.customRosters,
                    onPrintRoster,
                    onSave: (next) => void hook.saveCustomRosters(next),
                });
                return { hook, panel };
            },
            { wrapper: makeWrapper() },
        );

        await waitFor(() => expect(result.current.hook.customRosters).toHaveLength(1));

        act(() => {
            result.current.panel.handleEditRoster(result.current.hook.customRosters[0]);
        });
        act(() => {
            result.current.panel.setNewLevel("Swimmer 2");
            result.current.panel.setNewInstructor("Coach Pat");
            result.current.panel.handleToggleSourceCode("101");
            result.current.panel.handleToggleSourceCode("102");
        });
        act(() => {
            result.current.panel.handleToggleStudent(ENR_2);
        });
        await act(async () => {
            result.current.panel.handleCreateCustomRoster();
            await Promise.resolve();
        });

        await waitFor(() => expect(customRostersV2Api.save).toHaveBeenCalledTimes(1));
        expect(customRostersV2Api.save).toHaveBeenCalledWith({
            id: GROUP_1,
            session_id: SESSION_ID,
            label: "Swimmer 2",
            session_instructor_id: "inst-2",
            class_ids: [CLASS_2],
            enrolment_ids: [ENR_2],
            expected_revision: 1,
        });

        // Non-409 error rolls back optimistic state
        vi.mocked(customRostersV2Api.save).mockRejectedValueOnce(new Error("Network error"));
        await act(async () => {
            await result.current.hook.saveCustomRosters([
                {
                    ...result.current.hook.customRosters[0],
                    serviceName: "Should Rollback",
                },
            ]);
        });
        expect(result.current.hook.customRosters[0].serviceName).toBe("Swimmer 2");
    });
});
