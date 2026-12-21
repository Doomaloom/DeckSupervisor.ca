import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { NavigationSessionContext } from "../../../app/layout/useNavigationSession";
import { SessionBoundary } from "../../../app/SessionBoundary";
import RostersPage from "./Rosters.component";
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
import { useRosterData } from "./hooks/useRosterData";
import { initialFilters, searchClasses } from "./mobileSearch";
import { buildAttendancePrintItems, filterRosterItems } from "./utils";
import { useRosterEdits } from "./hooks/useRosterEdits";
import { useRostersLogic } from "./Rosters.logic";
import { registerRostersInWorkspace } from "./v2RosterSync";
import { parseRosterCsvLocal } from "../../../shared/csv/csvUtils";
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
const team = vi.hoisted(() => ({ selected: true }));
const print = vi.hoisted(() => vi.fn().mockResolvedValue({ status: "printed" }));
vi.mock("../../../workflows/swimming/print/attendance/openAttendancePrintWindow", () => ({
    openAttendancePrintWindow: () => ({}),
}));
vi.mock("../../../workflows/swimming/print/attendance/printAttendanceHtml", () => ({
    printAttendanceHtml: print,
}));
vi.mock("../../../app/csv-import/CsvImportFlowContext", () => ({
    useCsvImportFlow: () => ({ requestCsvFile: vi.fn() }),
}));
vi.mock("../../../app/hooks/useCurrentTeam", () => ({
    useCurrentTeam: () => team.selected
        ? { currentTeamId: TEAM_ID, currentTeam: { name: "Aquatics" } }
        : { currentTeamId: null, currentTeam: null },
}));
vi.mock("../../../app/hooks/useCurrentTerm", () => ({
    useCurrentTerm: () => ({ currentTerm: { key: "fall:2026", label: "Fall 2026", season: "fall", year: 2026 } }),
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
            mine: vi.fn(), csvLessons: vi.fn().mockResolvedValue({ ok: true }),
            current: vi.fn().mockResolvedValue({ session: {}, classes: [], instructors: [] }),
        },
        enrolmentsApi: { resolveBatch: vi.fn() },
        resultRosterApi: { saveBatch: vi.fn().mockResolvedValue({ revisions: {} }) },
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
            options: vi.fn(),
        },
        workspaceKeysApi: { issue: vi.fn(), release: vi.fn(), revoke: vi.fn() },
    };
});

describe("Rosters v2 privacy & FD-39 flows", () => {
    let clock: ControlledClock;
    let idb: FakeIndexedDbBackend;
    let memKeys: MemoryKeyProvider;
    let storage: ReturnType<typeof installRecordingWebStorage>;

    beforeEach(() => {
        clock = new ControlledClock(1_760_000_000_000);
        idb = new FakeIndexedDbBackend();
        storage = installRecordingWebStorage();
        vi.clearAllMocks();
        team.selected = true;
        authState.accountType = "part_time";
        vi.mocked(rosterEditsV2Api.list).mockResolvedValue({ classes: [], enrolments: [] });
        vi.mocked(customRostersV2Api.list).mockResolvedValue({ groups: [] });
        vi.mocked(printUpdatesV2Api.syncHashes).mockResolvedValue(undefined);
        const session = {
            id: SESSION_ID, weekday: 6, revision: 1, centre_id: "c1", program_id: SWIMMING,
            start_date: "2026-09-12", end_date: "2026-11-14", start_time: "08:30", end_time: "12:00",
        };
        vi.mocked(sessionMatchApi.options).mockResolvedValue({
            sessions: [{ ...session, centre_name: "Main Pool", classes: [{ id: CLASS_ID, code: "101" }] }],
            centres: [{ id: "c1", name: "Main Pool" }, { id: "c2", name: "Main Pool East" }],
        } as never);
        vi.mocked(sessionsApi.current).mockResolvedValue({
            session,
            access: { mode: "responsible" },
            classes: [{ id: CLASS_ID, code: "101", level: "Swimmer 1", start_time: "09:00", end_time: "09:30", session_instructor_id: "i1" }],
            instructors: [{ id: "i1", display_name: "Coach Alex" }],
        } as never);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    function makeWrapper() {
        const provider = new MemoryKeyProvider(
            () => clock.wallNow(),
            (bytes) => webcrypto.getRandomValues(bytes),
        );
        memKeys = provider;
        return ({ children }: { children: React.ReactNode }) => (
            <PrivateWorkspaceProvider
                accountId={ACCOUNT_A}
                isGuest={false}
                keyProvider={provider}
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

    it("applies session assignments when local swimmers arrive after metadata", async () => {
        const { result } = renderHook(() => useRosterData("Sa", SESSION_ID, false), { wrapper: makeWrapper() });
        await waitFor(() => expect(result.current.metadataSessionId).toBe(SESSION_ID));
        const swimmer: V2RosterStudent = {
            id: "late", code: "00101", service_name: "Swimmer 1", level: "Swimmer 1",
            day: "Sa", time: "09:00-09:30", location: "Pool", schedule: "Sa",
            instructor: "", name: "Sam Example", phone: "", waitlist: false,
        };
        await act(async () => result.current.setStudents([swimmer]));
        await waitFor(() => expect(result.current.students[0]).toMatchObject({
            class_id: CLASS_ID, instructor: "Coach Alex",
        }));
        const items = result.current.rosters.map(roster => ({ roster }));
        expect(filterRosterItems(items, "Coach Alex", "", "")).toHaveLength(1);
        expect(searchClasses(items, "Alex Sam", initialFilters, false, null)).toHaveLength(1);
        expect(buildAttendancePrintItems(items[0].roster)[0].roster.instructor).toBe("Coach Alex");

        // A replacement can already carry the class id but no instructor.
        await act(async () => result.current.setStudents([{ ...swimmer, class_id: CLASS_ID } as V2RosterStudent]));
        expect(result.current.rosters[0].instructor).toBe("Coach Alex");
    });

    it("registers match keys without sending names, surfaces duplicate_key review items, and syncs allow-listed print hashes", async () => {
        vi.mocked(enrolmentsApi.resolveBatch).mockResolvedValue({
            revisions: { [CLASS_ID]: "revision-1" },
            classes: [{ class_id: CLASS_ID, revision: 0, enrolment_ids: [ENR_1, null, null] }],
        });

        const { result } = renderHook(() => usePrivateWorkspace(), { wrapper: makeWrapper() });
        await waitFor(() => expect(result.current.isLocked).toBe(false));

        const res = await act(async () =>
            registerRostersInWorkspace({
                sessionId: SESSION_ID, sessionRevision: 1,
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
                            { name: "Twin Secret", waitlist: true, phone: "555-0101", instructor: "", level: "Swimmer 1" },
                            { name: "Twin Secret", waitlist: true, phone: "555-0101", instructor: "", level: "Swimmer 1" },
                        ],
                    },
                ],
                serverClasses: [{ id: CLASS_ID, code: "101", level: "Swimmer 1", start_time: "09:00", end_time: "09:30" }],
                workspace: result.current,
            })
        );

        expect(await result.current.loadRoster(res.handle!)).toMatchObject({ printRevisions: { [CLASS_ID]: "revision-1" } });
        const sentKeys = vi.mocked(enrolmentsApi.resolveBatch).mock.calls[0][1][0].match_keys;
        expect(sentKeys.every((k) => /^[0-9a-f]{64}$/.test(k))).toBe(true);
        expect(JSON.stringify(sentKeys)).not.toContain("Alice");
        expect(JSON.stringify(sentKeys)).not.toContain("Twin");
        expect(res.students[0].enrolment_id).toBe(ENR_1);
        expect(res.reviewItems).toHaveLength(1);
        expect(vi.mocked(enrolmentsApi.resolveBatch).mock.calls[0][4]?.booked_indices).toEqual([[0]]);
        expect(res.reviewItems[0]).toMatchObject({
            code: "101",
            reason: "duplicate_key",
            candidateNames: ["Twin Secret", "Twin Secret"],
        });

        // Print hash sync payload contains allow-listed class_details only (no participant names)
        const syncPayload = vi.mocked(enrolmentsApi.resolveBatch).mock.calls[0];
        expect(syncPayload[4]?.baselines[0].class_details).toMatchObject({ registered: 1, waitlist: 2 });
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
        await act(async () => result.current.handleSetAllToLevel("101", "Swimmer 1"));
        await waitFor(() => expect(rosterEditsV2Api.clearClass).toHaveBeenCalledWith(CLASS_ID));
        expect(rosterEditsV2Api.clearStudent).not.toHaveBeenCalled();
        expect(storage.local.writes).toBe(0);
    });

    const group = (id: string, weekday: number | null, label = id) => ({
        id, weekday, label, session_id: SESSION_ID, class_ids: [CLASS_ID],
        enrolment_ids: [ENR_1], revision: 1,
    });

    it("joins late roster and instructor details to a single custom group read", async () => {
        vi.mocked(customRostersV2Api.list).mockClear().mockResolvedValue({
            groups: [{ ...group(GROUP_1, null), session_instructor_id: "coach" }],
        });
        const { result, rerender } = renderHook((ready: boolean) => useCustomRosters("Sa",
            ready ? [{ id: "local", class_id: CLASS_ID, enrolment_id: ENR_1, code: "101", name: "Local" } as never] : [],
            SESSION_ID, undefined, { instructors: ready ? [{ id: "coach", display_name: "Sam" }] : [] }),
            { initialProps: false });
        await waitFor(() => expect(result.current.customRosters).toHaveLength(1));
        rerender(true);
        expect(result.current.customRosters[0]).toMatchObject({ instructor: "Sam", sourceCodes: ["101"], studentIds: ["local"] });
        expect(customRostersV2Api.list).toHaveBeenCalledTimes(1);
    });

    it("keeps weekday and session-wide groups distinct through edits, conflicts and reloads", async () => {
        const groups = [group("Monday", 1), group("Tuesday", 2), group("Shared", null)];
        vi.mocked(customRostersV2Api.list).mockResolvedValue({ groups });
        vi.mocked(customRostersV2Api.save).mockImplementation(async (input) => ({
            group: { ...input, revision: input.expected_revision + 1 },
        }));
        const { result, rerender } = renderHook((day) => useCustomRosters(day, [], SESSION_ID), {
            initialProps: "Mo",
        });
        const ids = () => result.current.customRosters.map((r) => r.id);
        await waitFor(() => expect(ids()).toEqual(["Monday", "Shared"]));
        await act(async () => result.current.saveCustomRosters([
            ...result.current.customRosters.map((r) => ({ ...r, serviceName: r.id + " Updated" })),
            { ...result.current.customRosters[0], id: GROUP_1, serviceName: "New Group" },
        ]));
        expect(vi.mocked(customRostersV2Api.save).mock.calls.map(([r]) => [r.id, r.weekday]))
            .toEqual([["Monday", 1], ["Shared", null], [GROUP_1, 1]]);
        vi.mocked(customRostersV2Api.save).mockRejectedValueOnce({ status: 409 });
        await act(async () => result.current.saveCustomRosters(result.current.customRosters.map(
            (r) => r.id === "Monday" ? { ...r, serviceName: "Conflict" } : r,
        )));
        expect(ids()).toEqual(["Monday", "Shared"]);
        rerender("Tu");
        await waitFor(() => expect(ids()).toEqual(["Tuesday", "Shared"]));
        await act(async () => result.current.saveCustomRosters([
            result.current.customRosters[1],
            { ...result.current.customRosters[0], id: "New", serviceName: "New Tuesday" },
        ]));
        expect(customRostersV2Api.save).toHaveBeenLastCalledWith(expect.objectContaining({ weekday: 2 }));
        expect(customRostersV2Api.remove).toHaveBeenCalledTimes(1);
        expect(customRostersV2Api.remove).toHaveBeenCalledWith("Tuesday", 1);
        rerender("Mo");
        await waitFor(() => expect(ids()).toEqual(["Monday", "Shared"]));
    });

    it.each([
        ["session", "success"], ["session", "failure"],
        ["day", "success"], ["day", "failure"],
        ["save", "success"], ["save", "failure"],
    ])("ignores late saves after a newer %s (%s)", async (change, outcome) => {
        const original = group(GROUP_1, null, "Original");
        vi.mocked(customRostersV2Api.list).mockResolvedValue({ groups: [original] });
        let resolve!: (value: { group: typeof original }) => void;
        let reject!: (error: Error) => void;
        vi.mocked(customRostersV2Api.save).mockImplementationOnce(() =>
            new Promise((ok, fail) => { resolve = ok; reject = fail; }));
        const { result, rerender } = renderHook(
            ({ day, session }) => useCustomRosters(day, [], session),
            { initialProps: { day: "Mo", session: SESSION_ID } },
        );
        const name = () => result.current.customRosters[0]?.serviceName;
        await waitFor(() => expect(name()).toBe("Original"));
        const rename = (serviceName: string) =>
            result.current.saveCustomRosters([{ ...result.current.customRosters[0], serviceName }]);
        let pending!: Promise<void>;
        act(() => { pending = rename("Pending"); });
        const latest = { ...original, label: "Latest", revision: 2 };
        if (change === "save") {
            vi.mocked(customRostersV2Api.save).mockResolvedValueOnce({ group: latest });
            await act(async () => rename("Latest"));
        } else {
            vi.mocked(customRostersV2Api.list).mockResolvedValueOnce({ groups: [latest] });
            rerender(change === "day" ? { day: "Tu", session: SESSION_ID } : { day: "Mo", session: "other" });
        }
        await waitFor(() => expect(name()).toBe("Latest"));
        await act(async () => {
            if (outcome === "failure") reject(new Error("Offline"));
            else resolve({ group: original });
            await pending;
        });
        expect(name()).toBe("Latest");
        expect(showAppNotice).not.toHaveBeenCalled();
        await act(async () => result.current.saveCustomRosters([]));
        expect(customRostersV2Api.remove).toHaveBeenCalledWith(GROUP_1, 2);
    });

    it("discards a pending conflict refresh after sign-out", async () => {
        const groups = [group(GROUP_1, null)];
        vi.mocked(customRostersV2Api.list).mockResolvedValueOnce({ groups });
        let resolve!: (value: { groups: typeof groups }) => void;
        vi.mocked(customRostersV2Api.list).mockImplementationOnce(() =>
            new Promise((ok) => { resolve = ok; }));
        vi.mocked(customRostersV2Api.save).mockRejectedValueOnce({ status: 409 });
        const { result, rerender } = renderHook(() => useCustomRosters("Mo", [], SESSION_ID));
        await waitFor(() => expect(result.current.customRosters).toHaveLength(1));
        let pending!: Promise<void>;
        act(() => {
            pending = result.current.saveCustomRosters([
                { ...result.current.customRosters[0], serviceName: "Conflict" },
            ]);
        });
        await waitFor(() => expect(customRostersV2Api.list).toHaveBeenCalledTimes(2));
        const user = authState.user;
        try {
            Object.assign(authState, { user: null });
            rerender();
            await act(async () => { resolve({ groups }); await pending; });
            expect(result.current.customRosters).toEqual([]);
        } finally {
            authState.user = user;
        }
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

    it.each(["tie", "incomplete"])("preflights both team blocks before any writes for %s", async issue => {
        authState.accountType = "full_time";
        vi.spyOn(window, "confirm").mockReturnValue(true);
        vi.spyOn(console, "error").mockImplementation(() => {});
        const sessions = ["101", "102"].map((code, index) => ({
            id: code, program_id: SWIMMING, centre_id: "c1", weekday: 6, access: "responsible", season: "Fall", year: 2026,
            start_date: index ? "2026-10-03" : "2026-09-05",
            end_date: index ? "2026-10-24" : "2026-09-26",
            start_time: "09:00", end_time: "09:30",
            classes: [{ id: code, code, level: "1", session_instructor_id: "i", start_time: "09:00", end_time: "09:30" }],
        }));
        if (issue === "tie") sessions.push({ ...sessions[1], id: "other" });
        vi.mocked(sessionMatchApi.options).mockResolvedValue({ sessions, centres: [] } as never);
        const { result } = renderHook(() => useRostersLogic(), { wrapper: makeWrapper() });
        await waitFor(() => expect(result.current.workspace.isLocked).toBe(false));
        const file = new File([[
            "EventID,Day,Time,Schedule,Booked,Name",
            "101,Sa,09:00 - 09:30,2026-09-05 to 2026-09-26,1,Alice",
            `102,Sa,09:00 - 09:30,2026-10-03 to 2026-10-24,${issue === "tie" ? 1 : 2},Bob`,
        ].join("\n")], "team.csv");
        await act(async () => {
            if (result.current.view === "fullTime") await result.current.handleFullTimeRosterUpload(file);
        });
        expect(result.current.view === "fullTime" && result.current.fullTimeUploadError)
            .toMatch(issue === "tie" ? /multiple sessions/i : /booked total/i);
        expect(memKeys.calls.create).toBe(0);
        expect(workspaceKeysApi.issue).not.toHaveBeenCalled();
        expect(enrolmentsApi.resolveBatch).not.toHaveBeenCalled();
        expect(resultRosterApi.saveBatch).not.toHaveBeenCalled();
        expect(printUpdatesV2Api.syncHashes).not.toHaveBeenCalled();
        expect(result.current.workspace.localTeamRoster).toBeNull();
        vi.restoreAllMocks();
    });

    it.each([undefined, 2])("requires a current full-time selection revision (%s) before issuing keys", async revision => {
        authState.accountType = "full_time";
        vi.spyOn(window, "confirm").mockReturnValue(true);
        vi.mocked(sessionMatchApi.options).mockResolvedValue({ centres: [], sessions: [{
            access: "responsible", season: "Fall", year: 2026,
            id: SESSION_ID, program_id: SWIMMING, centre_id: "c1", centre_name: "Main Pool",
            weekday: 6, start_date: "2026-09-12", end_date: "2026-11-14",
            start_time: "08:30", end_time: "12:00", revision,
            classes: [{ id: CLASS_ID, code: "101", level: "Swimmer 1", session_instructor_id: "i1", start_time: "09:00", end_time: "09:30" }],
        }] } as never);
        const { result } = renderHook(() => useRostersLogic(), { wrapper: makeWrapper() });
        await waitFor(() => expect(result.current.workspace.isLocked).toBe(false));
        const file = new File([[
            "EventID,Day,Time,Schedule,Booked,Name,Facility",
            "101,Sa,09:00 - 09:30,2026-09-12 to 2026-11-14,1,First,Main Pool",
        ].join("\n")], "team.csv");
        await act(async () => {
            if (result.current.view === "fullTime") await result.current.handleFullTimeRosterUpload(file);
        });
        expect(result.current.view === "fullTime" && result.current.fullTimeUploadError).toMatch(/session changed/i);
        expect(memKeys.calls.create).toBe(0);
        expect(workspaceKeysApi.issue).not.toHaveBeenCalled();
        expect(sessionsApi.csvLessons).not.toHaveBeenCalled();
        expect(enrolmentsApi.resolveBatch).not.toHaveBeenCalled();
        expect(resultRosterApi.saveBatch).not.toHaveBeenCalled();
        vi.restoreAllMocks();
    });

    it.each(["save", "account change", "read failure"])(
        "bounds independent team reads and waits for all checks before writing in order (%s)", async outcome => {
            authState.accountType = "full_time";
            vi.spyOn(window, "confirm").mockReturnValue(true);
            const date = (days: number) => new Date(Date.UTC(2026, 8, 5 + days)).toISOString().slice(0, 10);
            const sessions = Array.from({ length: 6 }, (_, i) => ({
                id: SESSION_ID.slice(0, -1) + (i + 2), program_id: SWIMMING, centre_id: "c1", centre_name: "Main Pool",
                weekday: 6, access: "responsible", season: "Fall", year: 2026, revision: 1,
                start_date: date(i * 14), end_date: date(i * 14 + 7), start_time: "09:00", end_time: "09:30",
                classes: [{ id: CLASS_ID.slice(0, -1) + (i + 2), code: String(101 + i), level: "Swimmer 1",
                    session_instructor_id: "i", start_time: "09:00", end_time: "09:30" }],
            }));
            const file = new File([[
                "EventID,ServiceName,Day,Time,Schedule,Booked,Name,Facility",
                ...sessions.map(s => `${s.classes[0].code},Swimmer 1,Sa,09:00 - 09:30,${s.start_date} to ${s.end_date},1,First,Main Pool`),
            ].join("\n")], "team.csv");
            vi.mocked(sessionMatchApi.options).mockResolvedValue({ sessions, centres: [] } as never);
            vi.mocked(enrolmentsApi.resolveBatch).mockImplementation(async (_, [cls]) => ({
                revisions: {},
                classes: [{ class_id: cls.class_id, revision: 0, enrolment_ids: [ENR_1] }],
            }));
            const { result, rerender } = renderHook(() => useRostersLogic(), { wrapper: makeWrapper() });
            await waitFor(() => expect(result.current.workspace.isLocked).toBe(false));
            const reads: { id: string; signal?: AbortSignal; release: () => void }[] = [];
            vi.mocked(sessionsApi.current).mockImplementation(async (id, signal) => {
                const session = sessions.find(s => s.id === id)!;
                if (reads.length < 4) {
                    await new Promise<void>((release, reject) => {
                        reads.push({ id, signal, release });
                        signal?.addEventListener("abort", () => reject(new Error("stopped")));
                    });
                } else reads.push({ id, signal, release: () => {} });
                if (outcome === "read failure" && session === sessions[1]) throw new Error("Schedule unavailable");
                return { session, classes: session.classes, access: { mode: "responsible" }, instructors: [] } as never;
            });
            let pending!: Promise<void>;
            try {
                act(() => {
                    if (result.current.view === "fullTime") pending = result.current.handleFullTimeRosterUpload(file);
                });
                await waitFor(() => expect(reads).toHaveLength(4));
                if (outcome === "account change") {
                    authState.user.id = "another-account";
                    rerender();
                } else {
                    reads[1].release();
                    if (outcome === "save") await waitFor(() => expect(reads).toHaveLength(6));
                }
                expect(memKeys.calls.create).toBe(0);
                expect(sessionsApi.csvLessons).not.toHaveBeenCalled();
                await act(async () => {
                    if (outcome === "save") reads.forEach(read => read.release());
                    await pending;
                });
                if (outcome === "save") {
                    expect(result.current.view === "fullTime" && result.current.fullTimeUploadError).toBe("");
                    expect(reads.map(read => read.id)).toEqual(sessions.map(s => s.id));
                    expect(memKeys.calls.create).toBe(sessions.length);
                    expect(vi.mocked(enrolmentsApi.resolveBatch).mock.calls.map(([id,,,,commit]) =>
                        [id, commit?.repair_lessons])).toEqual(sessions.map(s => [s.id, true]));
                } else {
                    expect(reads).toHaveLength(4);
                    expect(reads.every(read => read.signal?.aborted)).toBe(true);
                    expect(memKeys.calls.create).toBe(0);
                    expect(sessionsApi.csvLessons).not.toHaveBeenCalled();
                    expect(enrolmentsApi.resolveBatch).not.toHaveBeenCalled();
                    expect(result.current.view === "fullTime" && result.current.fullTimeUploadError)
                        .toBe(outcome === "read failure" ? "Schedule unavailable" : "");
                }
            } finally {
                authState.user.id = ACCOUNT_A;
                vi.restoreAllMocks();
            }
        },
    );

    it("full-time v2 upload parses locally without /api/analyzeCSV and avoids plaintext storage", async () => {
        authState.accountType = "full_time";
        vi.spyOn(window, "confirm").mockReturnValue(true);
        vi.mocked(sessionMatchApi.options).mockResolvedValue({
            centres: [],
            sessions: [{
                id: SESSION_ID, program_id: SWIMMING, centre_id: "c1", centre_name: "Main Pool", revision: 1,
                access: "responsible", team_id: null, season: "Fall", year: 2026, weekday: 6,
                start_date: "2026-09-12", end_date: "2026-11-14", start_time: "08:30", end_time: "12:00",
                classes: [{ id: CLASS_ID, code: "101" }],
            }],
        });
        vi.mocked(enrolmentsApi.resolveBatch).mockResolvedValue({
            revisions: {},
            classes: [{ class_id: CLASS_ID, revision: 0, enrolment_ids: ["enr-0", null, null] }],
        });

        const { result } = renderHook(() => useRostersLogic(), { wrapper: makeWrapper() });
        await waitFor(() => expect(result.current.view).toBe("fullTime"));
        await waitFor(() => expect(result.current.workspace.isLocked).toBe(false));

        const csvContent = [
            "EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName,AttendeePhone,Status",
            '101,Swimmer 1,Saturday,9:00 AM - 9:30 AM,From 2026-09-12 to 2026-11-14,Main Pool,"Secret, Alice",555-0100,Booked',
            ...Array(2).fill('101,Swimmer 1,Saturday,9:00 AM - 9:30 AM,From 2026-09-12 to 2026-11-14,Main Pool,"Secret, Alice",555-0111,Waiting'),
        ].join("\n");
        const file = new File([csvContent], "rosters.csv", { type: "text/csv" });

        await act(async () => {
            if (result.current.view === "fullTime") {
                await result.current.handleFullTimeRosterUpload(file);
            }
        });

        expect(fetchCsvAnalyze).not.toHaveBeenCalled();
        expect(sessionMatchApi.options).toHaveBeenCalledWith(
            [{ weekday: 6, start_date: "2026-09-12", end_date: "2026-11-14" }], expect.any(AbortSignal));
        expect(memKeys.calls.create).toBe(1);
        expect(workspaceKeysApi.issue).not.toHaveBeenCalled();
        expect(enrolmentsApi.resolveBatch).toHaveBeenCalledWith(SESSION_ID, expect.any(Array), false, 1,
            expect.objectContaining({ repair_lessons: true, booked_indices: [[0]] }), false);
        expect(result.current.workspace.localTeamRoster?.classes).toHaveLength(1);
        // A warm key must never let a later denied import write anything.
        memKeys.denyAccount(ACCOUNT_A);
        await act(async () => {
            if (result.current.view === "fullTime") await result.current.handleFullTimeRosterUpload(file);
        });
        expect(memKeys.calls.create).toBe(2);
        expect(sessionsApi.csvLessons).not.toHaveBeenCalled();
        expect(enrolmentsApi.resolveBatch).toHaveBeenCalledTimes(1);
        expect(resultRosterApi.saveBatch).not.toHaveBeenCalled();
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
        expect(storage.session.writes).toBe(1); // only the transient incomplete-import marker
        expect(storage.session.length).toBe(0);
        expect(storage.local.writes).toBe(0);
    });

    it("rejects local CSV classes outside the active session without replacing the saved roster", async () => {
        const roles = authState.capabilities.roles;
        authState.capabilities.roles = [];
        const { result } = renderHook(() => useRostersLogic(), { wrapper: makeWrapper() });
        await waitFor(() => expect(result.current.view === "partTime" && result.current.localUploadReady).toBe(true));
        vi.mocked(enrolmentsApi.resolveBatch).mockResolvedValue({
            revisions: {},
            classes: [{ class_id: CLASS_ID, revision: 0, enrolment_ids: [ENR_1] }],
        });
        const csv = (code: string, centre = "Main Pool") => new File([
            `EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName,AttendeePhone\n${code},Swimmer 1,Saturday,9:00 AM - 9:30 AM,2026-09-12 to 2026-11-14,${centre},Secret Swimmer,5550100`,
        ], "roster.csv");
        await act(async () => { if (result.current.view === "partTime") await result.current.handleLocalRosterUpload(csv("101")); });
        expect(result.current.workspace.isLocked).toBe(false);
        vi.mocked(enrolmentsApi.resolveBatch).mockClear();
        vi.mocked(sessionsApi.csvLessons).mockClear();
        await act(async () => { if (result.current.view === "partTime") await result.current.handleLocalRosterUpload(csv("101", "Main Pool East")); });
        expect(sessionsApi.csvLessons).not.toHaveBeenCalled();
        expect(enrolmentsApi.resolveBatch).not.toHaveBeenCalled();
        // A newer file cancels an outstanding options read. Only the new
        // selection may update the page, even if that selection is invalid.
        vi.mocked(showAppNotice).mockClear();
        let pending!: Promise<void>;
        let read: AbortSignal | undefined;
        vi.mocked(sessionMatchApi.options).mockImplementationOnce((_, signal) => new Promise((_, reject) => {
            read = signal;
            signal?.addEventListener("abort", () => reject(new Error("superseded")));
        }));
        act(() => { if (result.current.view === "partTime") pending = result.current.handleLocalRosterUpload(csv("101")); });
        await waitFor(() => expect(read?.aborted).toBe(false));
        await act(async () => {
            if (result.current.view === "partTime") await result.current.handleLocalRosterUpload(csv("999"));
            await pending;
        });
        expect(read?.aborted).toBe(true);
        expect(enrolmentsApi.resolveBatch).not.toHaveBeenCalled();
        expect(showAppNotice).toHaveBeenCalledTimes(1);
        expect(showAppNotice).toHaveBeenCalledWith(expect.stringMatching(/no classes.*match/i), "error");
        const handles = await result.current.workspace.listRosterHandles();
        const roster = await result.current.workspace.loadRoster<{ students: Array<{ code: string }> }>(handles[0]);
        expect(roster.students.map((student) => student.code)).toEqual(["101"]);
        authState.capabilities.roles = roles;
    });

    it("clears request drafts and rejects stale imports across lock and unlock", async () => {
        authState.accountType = "full_time";
        const { result } = renderHook(() => useRostersLogic(), { wrapper: makeWrapper() });
        await waitFor(() => expect(result.current.workspace.isLocked).toBe(false));
        const model = () => {
            if (result.current.view !== "fullTime") throw new Error("Expected full-time roster");
            return result.current;
        };
        const csv = "First Name,Last Name,Phone Number,Instructor Name\nPrivate,Name,555-0187,Coach";
        await act(async () => model().handleImportFullTimeRequests(new File([csv], "requests.csv")));
        expect(model().fullTimeRequestEntries).toHaveLength(1);
        let finish!: (value: string) => void;
        const file = { text: () => new Promise<string>(resolve => { finish = resolve; }) } as File;
        let pending!: Promise<void>;
        act(() => {
            model().handleFullTimeRequestDraftChange("firstName", "Private");
            model().handleFullTimeRequestDraftChange("phone", "555-0187");
            pending = model().handleImportFullTimeRequests(file);
        });
        expect(model().fullTimeRequestDraft.phone).toBe("555-0187");
        act(() => result.current.workspace.lockNow());
        expect(model().fullTimeRequestEntries).toEqual([]);
        expect(model().fullTimeRequestDraft.phone).toBe("");
        const text = vi.fn();
        await act(async () => model().handleImportFullTimeRequests({ text } as unknown as File));
        expect(text).not.toHaveBeenCalled();
        await act(async () => { await result.current.workspace.unlock(); });
        await act(async () => { finish(csv); await pending; });
        expect(model().fullTimeRequestEntries).toEqual([]);
        expect(model().fullTimeRequestDraft.firstName).toBe("");
        expect(showAppNotice).not.toHaveBeenCalled();
        expect(storage.local.writes + storage.session.writes).toBe(0);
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
        expect(sessionMatchApi.options).not.toHaveBeenCalled();
        expect(result.current.workspace.localTeamRoster).toBeNull();
    });

    it.each([false, true])("prints the verified supervisor session for a programmer (team selected: %s)", async (hasTeam) => {
        team.selected = hasTeam;
        authState.accountType = hasTeam ? "full_time" : null;
        authState.capabilities.roles = [{ role: "programmer", programId: SWIMMING, scopes: [{ centreId: "c1" }] }];
        vi.mocked(enrolmentsApi.resolveBatch).mockResolvedValue({
            revisions: {},
            classes: [{ class_id: CLASS_ID, revision: 0, enrolment_ids: [ENR_1] }],
        });
        let workspace!: ReturnType<typeof usePrivateWorkspace>;
        function Entry() {
            workspace = usePrivateWorkspace();
            return <Link to="/rosters">Go to Rosters</Link>;
        }
        render(
            <MemoryRouter initialEntries={["/setup"]}>
                <NavigationSessionContext.Provider value={{
                    loading: false, session: { role: "Supervisor", id: SESSION_ID, label: "Saturday" },
                }}>
                    <Routes>
                        <Route path="/setup" element={<Entry />} />
                        <Route path="/rosters" element={<SessionBoundary><RostersPage /></SessionBoundary>} />
                    </Routes>
                </NavigationSessionContext.Provider>
            </MemoryRouter>,
            { wrapper: makeWrapper() },
        );
        await waitFor(() => expect(workspace.isLocked).toBe(false));
        const roster = {
            code: "101", serviceName: "Swimmer 1", day: "Sa", time: "09:00-09:30",
            location: "Pool", schedule: "Sa", instructor: "",
            students: [{ name: "Session Swimmer", phone: "", instructor: "", level: "Swimmer 1" }],
        };
        await act(async () => {
            await registerRostersInWorkspace({
                sessionId: SESSION_ID, sessionRevision: 1, workspace, rosters: [roster],
                serverClasses: [{ id: CLASS_ID, code: "101", level: "Swimmer 1", start_time: "09:00", end_time: "09:30" }],
            });
            if (hasTeam) workspace.setLocalTeamRoster({
                teamId: TEAM_ID, sessionId: "different-session",
                classes: [{ ...roster, code: "999", students: [{ ...roster.students[0], name: "Other Swimmer" }] }],
            });
        });
        fireEvent.click(screen.getByRole("link", { name: "Go to Rosters" }));
        expect(await screen.findByText("Session Swimmer")).toBeVisible();
        expect(screen.queryByText("Other Swimmer")).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Print" }));
        await waitFor(() => expect(print).toHaveBeenCalledOnce());
        expect(print.mock.calls[0][0].rosters.map((item: { roster: unknown }) => item.roster))
            .toEqual([expect.objectContaining({ code: "101", students: [{ name: "Session Swimmer" }] })]);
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
            weekday: null,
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

describe("CSV roster replacement", () => {
    const putRoster = vi.fn();
    const upload = (csv: string) => registerRostersInWorkspace({
        sessionId: SESSION_ID, sessionRevision: 1,
        serverClasses: [{ id: CLASS_ID, code: "101" }, { id: "second", code: "102" }],
        workspace: { isLocked: false, putRoster },
        rosters: parseRosterCsvLocal(csv).rosters,
    });
    const header = "EventID,Day,Time,Booked,Name,Status,Phone\n";
    const first = "101,Sa,09:00 - 09:30,1,Alice,Booked,123\n";

    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(enrolmentsApi.resolveBatch).mockImplementation(async (_id, keys) => ({
            revisions: {},
            classes: keys.map(row => ({ class_id: row.class_id, revision: 1, enrolment_ids: row.match_keys })),
        }));
    });

    it.each([
        "EventID,Day,Time,Booked\n101,Sa,09:00 - 09:30,8",
        header + first + "102,Sa,09:00 - 09:30,2,Bob,Booked,",
        header + first + "102,Sa,09:00 - 09:30,1,,Booked,",
        header + first + "102,Sa,09:00 - 09:30,1,---,Booked,",
        header + first + "102,Sa,09:00 - 09:30,1,Bob,Waiting,",
    ])("rejects incomplete input before any class is changed (%#)", async csv => {
        await expect(upload(csv)).rejects.toThrow(/attendee|booked/i);
        expect(enrolmentsApi.resolveBatch).not.toHaveBeenCalled();
        expect(resultRosterApi.saveBatch).not.toHaveBeenCalled();
        expect(printUpdatesV2Api.syncHashes).not.toHaveBeenCalled();
        expect(putRoster).not.toHaveBeenCalled();
    });

    it.each([",,", "Alice,Waiting,123"])("allows an explicit zero with %s", async attendee => {
        await upload(header + "101,Sa,09:00 - 09:30,0," + attendee);
        expect(vi.mocked(enrolmentsApi.resolveBatch).mock.calls[0][4]?.booked_indices).toEqual([[]]);
        expect(putRoster).toHaveBeenCalledTimes(1);
    });

    it.each(["", "5550100"])("keeps successive Unicode identities distinct with phone %s", async phone => {
        for (const name of ["李明", "王华"]) {
            await upload(header + `101,Sa,09:00 - 09:30,1,${name},Booked,${phone}`);
        }
        const registrations = vi.mocked(enrolmentsApi.resolveBatch).mock.calls;
        expect(registrations).toHaveLength(2);
        expect(registrations[0][1][0].match_keys).not.toEqual(registrations[1][1][0].match_keys);
    });
});
