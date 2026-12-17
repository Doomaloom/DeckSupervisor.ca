import { request } from "../../../lib/http/request";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountCapabilities } from "../../../lib/serverApi";
import { SWIMMING } from "../../../state/api/accounts/accountCapabilities";
import { setStorageScope } from "../../../lib/storage/storageScope";
import type { PlannerDataset, PlannerParticipant } from "../../../types/planner";
import {
    analyzeSessionPlannerCsvText,
    applyPlannerSaveState,
    buildPlannerSaveState,
    parsePlannerSaveState,
    plannerSaveStateToText,
    mergePlannerDatasetsV2,
} from "./planner";
import { usePlannerShareSession } from "./hooks/usePlannerShareSession";
import { useSessionPlanningLogic } from "./SessionPlanning.logic";
import SessionPlanning from "./SessionPlanning.component";

const mocks = vi.hoisted(() => ({
    auth: {
        user: { id: "sup-1" },
        capabilities: {
            accountId: "sup-1",
            emailConfirmed: true,
            roles: [],
            designations: [{ programId: "00000000-0000-0000-0000-000000005001" }],
            staffLinked: true,
        } as AccountCapabilities,
        workflowCapabilities: { instructor: false, supervisor: true },
    },
    create: vi.fn(),
    join: vi.fn(),
    poll: vi.fn(),
    classStatus: vi.fn(),
    classLanes: vi.fn(),
    classMove: vi.fn(),
    classMetadata: vi.fn(),
    callRecord: vi.fn(),
    details: vi.fn(),
    saveState: vi.fn(),
    heartbeat: vi.fn(),
    leave: vi.fn(),
    close: vi.fn(),
    fetchSessionPlannerAnalyze: vi.fn(),
    workspace: { isLocked: false, workspace: null, onClear: () => () => {} },
}));

vi.mock("../../../app/providers/PrivateWorkspaceContext", () => ({ usePrivateWorkspace: () => mocks.workspace }));

vi.mock("../../../app/providers/AuthContext", () => ({
    useAuth: () => mocks.auth,
}));

vi.mock("../../../lib/serverApi", async (importOriginal) => {
    const actual = await importOriginal<typeof import("../../../lib/serverApi")>();
    return {
        ...actual,
        fetchSessionPlannerAnalyze: mocks.fetchSessionPlannerAnalyze,
        plannerSharesV2Api: {
            create: mocks.create,
            join: mocks.join,
            poll: mocks.poll,
            classStatus: mocks.classStatus,
            classLanes: mocks.classLanes,
            classMove: mocks.classMove,
            classMetadata: mocks.classMetadata,
            callRecord: mocks.callRecord,
            details: mocks.details,
            saveState: mocks.saveState,
            heartbeat: mocks.heartbeat,
            leave: mocks.leave,
            close: mocks.close,
        },
    };
});

const ACTIVITY_HEADER = [
    "GroupName", "SessionsGroupFooter", "TotalHoursGroupFooter", "MinGroupFooter", "MaxGroupFooter",
    "RegResidentGroupFooter", "RegNonResidentGroupFooter", "RegOnlineGroupFooter", "RegAdminGroupFooter",
    "RegGroupFooter", "AttGroupFooter", "PcTotalGroupFooter", "WaitGroupFooter", "WDOnlineGroupFooter",
    "WDAdminGroupFooter", "WDGroupFooter", "ResidentFeeGroupFooter", "NonResidentFeeGroupFooter",
    "FeeGroupFooter", "ResidentExtraGroupFooter", "NonResidentExtraGroupFooter", "ExtraGroupFooter",
    "ResidentTotalGroupFooter", "NonResidentTotalGroupFooter", "TotalGroupFooter", "ActivityName", "ID",
    "Status", "MainFacility", "Starts", "Ends", "Instructor", "MinimumAge", "MaximumAge", "Day",
    "Sessions", "TotalHours", "Min", "Max", "Resident", "NonResident", "RegOnline", "RegAdmin",
    "RegTotal", "PercentageFilled", "Attended", "PendingConfirmationTotal", "Waitlist", "WithdrawOnline",
    "WithdrawAdmin", "WithdrawTotal", "ResidentFee", "NonResidentFee", "Fee", "ResidentExtra",
    "NonResidentExtra", "Extra", "ResidentTotal", "NonResidentTotal", "Total",
].join(",");

const ROSTER_HEADER = [
    "ServiceName", "MinimumCapacity", "MaximumCapacity", "Booked", "DayOfTheWeek", "EventName",
    "EventTime", "EventID", "EventSchedule", "Facility", "Staff", "CalendarName", "Supervisor",
    "EventStatus", "textBox4", "textBox12", "Alert", "ServiceRowNumber", "AttendeeName",
    "AttendeeStatus", "AttendeePhone", "Age", "E-mail", "MedicalCondition", "ExtraFee",
].join(",");

function buildActivityRow(id: string, name: string, booked: number, waitlist = 0) {
    const cols = new Array(60).fill("");
    cols[0] = name;
    cols[26] = id;
    cols[28] = "QA Pool A - Lane 1";
    cols[29] = "2026-09-14 04:00 PM";
    cols[30] = "2026-12-07 04:30 PM";
    cols[34] = "Mo";
    cols[37] = "1";
    cols[38] = "6";
    cols[43] = String(booked);
    cols[47] = String(waitlist);
    return cols.join(",");
}

function buildRosterRow(
    eventId: string,
    serviceName: string,
    booked: number,
    attendeeName: string,
    status: "Booked" | "Waiting",
    phone: string,
    email: string,
) {
    const cols = new Array(25).fill("");
    cols[0] = serviceName;
    cols[1] = "1";
    cols[2] = "6";
    cols[3] = String(booked);
    cols[4] = "Mo";
    cols[6] = "04:00 PM - 04:30 PM";
    cols[7] = eventId;
    cols[8] = "From 2026-09-14 to 2026-12-07";
    cols[9] = "QA Pool A";
    cols[18] = attendeeName.includes(",") ? `"${attendeeName}"` : attendeeName;
    cols[19] = status;
    cols[20] = phone;
    cols[21] = "8";
    cols[22] = email;
    return cols.join(",");
}

let storage: Map<string, string>;

beforeEach(() => {
    vi.clearAllMocks();
    mocks.workspace.isLocked = false;
    storage = new Map();
    vi.stubGlobal("sessionStorage", {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => { storage.set(k, v); },
        removeItem: (k: string) => { storage.delete(k); },
    });
    setStorageScope("sup-1");
    mocks.auth = {
        user: { id: "sup-1" },
        capabilities: {
            accountId: "sup-1",
            emailConfirmed: true,
            roles: [],
            designations: [{ programId: SWIMMING }],
            staffLinked: true,
        },
        workflowCapabilities: { instructor: false, supervisor: true },
    };
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("SessionPlanning v2 browser CSV import & opaque IDs (FD-08)", () => {
    it("parses planner CSVs in-browser without calling /api/session-planner/analyze and generates opaque participant IDs", async () => {
        const fetchSpy = vi.fn();
        vi.stubGlobal("fetch", fetchSpy);

        const activityCsv = [
            ACTIVITY_HEADER,
            buildActivityRow("91001", "Splash 1", 1, 0),
        ].join("\n");
        const rosterCsv = [
            ROSTER_HEADER,
            buildRosterRow("91001", "Splash 1", 1, "Doe, Jane", "Booked", "905-555-0199", "jane@example.com"),
        ].join("\n");

        const user = userEvent.setup();
        const { container } = render(
            <MemoryRouter>
                <SessionPlanning />
            </MemoryRouter>,
        );

        const inputs = container.querySelectorAll<HTMLInputElement>('input[type="file"][accept=".csv"]');
        await user.upload(inputs[0], new File([activityCsv], "activity.csv", { type: "text/csv" }));
        await user.upload(inputs[1], new File([rosterCsv], "roster.csv", { type: "text/csv" }));
        await user.click(screen.getByRole("button", { name: "Load Planner" }));

        expect(await screen.findByText(/Loaded 1 classes and 1 participants/)).toBeInTheDocument();
        expect(mocks.fetchSessionPlannerAnalyze).not.toHaveBeenCalled();
        expect(fetchSpy).not.toHaveBeenCalled();

        expect(storage.has("cob:sup-1:sessionPlannerDataset")).toBe(false);
        const uuid = "12345678-abcd-4abc-8abc-123456789abc";
        vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(uuid);
        const parsed = analyzeSessionPlannerCsvText(activityCsv, "activity.csv", rosterCsv, "roster.csv").dataset;
        expect(parsed.participants).toHaveLength(1);
        const id = parsed.participants[0].id;
        expect(id).toBe(uuid);
        expect(id).not.toContain("Jane");
        expect(id).not.toContain("Doe");
        expect(id).not.toContain("905-555-0199");
        expect(id).not.toContain("91001");
        vi.stubGlobal("crypto", { getRandomValues: (bytes: Uint8Array) => bytes.fill(0) });
        const fallback = analyzeSessionPlannerCsvText(activityCsv, "activity.csv", rosterCsv, "roster.csv");
        expect(fallback.dataset.participants[0].id).toBe("00000000-0000-4000-8000-000000000000");
    });
});

it("remaps only matching roster snapshots locally and in a shared room", async () => {
    const parse = (name = "Jane Doe") => analyzeSessionPlannerCsvText(
        [ACTIVITY_HEADER, buildActivityRow("91001", "Splash 1", 1)].join("\n"), "activity.csv",
        [ROSTER_HEADER, buildRosterRow("91001", "Splash 1", 1, name, "Booked", "905-555-0199", "jane@example.com")].join("\n"), "roster.csv",
    ).dataset;
    const original = parse();
    const oldId = original.participants[0].id;
    original.callRecords[oldId].notes = "Confirmed";
    original.callRecords[oldId].status = "reached";
    const text = plannerSaveStateToText(buildPlannerSaveState({
        dataset: original, shareDisplayName: "", locationOverrides: {}, callbackPhoneNumber: "",
        selectedDay: "", selectedLocation: "", selectedClassKey: "",
    }));
    expect(text).not.toMatch(/Jane Doe|905-555-0199|jane@example/);
    const state = parsePlannerSaveState(text);
    const live = parse();
    const id = live.participants[0].id;
    expect(id).not.toBe(oldId);
    const restored = applyPlannerSaveState(live, state);
    expect(restored.dataset.callRecords[id]).toMatchObject({ participantId: id, notes: "Confirmed", status: "reached" });
    expect(applyPlannerSaveState(parse("Other"), state).matchedCallRecords).toBe(0);
    const ambiguous = { ...live, participants: [...live.participants, ...live.participants] };
    expect(applyPlannerSaveState(ambiguous, state).matchedCallRecords).toBe(0);
    const legacy = { ...state, version: 1 };
    expect(applyPlannerSaveState(live, legacy).matchedCallRecords).toBe(0);
    expect(applyPlannerSaveState(original, legacy).matchedCallRecords).toBe(1);

    storage.set("plannerShareParticipant:ROOM01", "part-1");
    mocks.poll.mockResolvedValueOnce({ version: 1, dataset: live });
    mocks.saveState.mockResolvedValueOnce({ version: 2, dataset: restored.dataset });
    const { result } = renderHook(() => useSessionPlanningLogic(), {
        wrapper: ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={["/?share=ROOM01"]}>{children}</MemoryRouter>,
    });
    await waitFor(() => expect(result.current.isSharedMode).toBe(true));
    await act(async () => result.current.loadPlannerState(new File([text], "state.txt")));
    const body = mocks.saveState.mock.calls[0][1];
    expect(Object.keys(body.callRecords)).toEqual([id]);
    expect(body.callRecords[id]).toMatchObject({ notes: "Confirmed", status: "reached" });
    expect(JSON.stringify(body)).not.toContain(oldId);
    expect(body).not.toHaveProperty("roster");
});

it("does not read or write legacy planner contact preferences in v2", async () => {
    storage.set("plannerShareDisplayName", "Legacy Name");
    storage.set("plannerSharePhoneNumber", "555-0199");
    storage.set("plannerShareCcEmail", "legacy@example.test");
    storage.set("plannerShareLocationOverrides", '{"pool":"Legacy Pool"}');
    const { result } = renderHook(() => useSessionPlanningLogic(), {
        wrapper: ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>,
    });
    expect(result.current.shareDisplayName).toBe("");
    expect(result.current.sharePhoneNumber).toBe("");
    expect(result.current.shareCcEmail).toBe("");
    expect(result.current.shareLocationOverrides).toEqual({});
    act(() => {
        result.current.setShareDisplayName("Current Name");
        result.current.setSharePhoneNumber("555-0111");
        result.current.setShareCcEmail("current@example.test");
    });
    expect(storage.get("plannerShareCcEmail")).toBe("legacy@example.test");
    expect(storage.get("plannerSharePhoneNumber")).toBe("555-0199");
});

it("ignores a planner state file read that completes after lock", async () => {
    const { result, rerender } = renderHook(() => useSessionPlanningLogic(), {
        wrapper: ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>,
    });
    await act(async () => result.current.handlePlannerImport(
        new File([[ACTIVITY_HEADER, buildActivityRow("91001", "Splash 1", 1, 0)].join("\n")], "activity.csv"),
        new File([[ROSTER_HEADER, buildRosterRow("91001", "Splash 1", 1, "Doe, Jane", "Booked", "905-555-0199", "jane@example.com")].join("\n")], "roster.csv"), false,
    ));
    expect(result.current.dataset).not.toBeNull();
    let finish!: (value: string) => void;
    const delayed = new File([], "state.json");
    delayed.text = () => new Promise(resolve => { finish = resolve; });
    let pending!: Promise<void>;
    act(() => { pending = result.current.loadPlannerState(delayed); });
    mocks.workspace.isLocked = true;
    rerender();
    act(() => finish("invalid state"));
    await act(async () => pending);
    expect(result.current.dataset).toBeNull();
    expect(result.current.error).toBe("");
});

it("lock invalidates an in-flight v2 share creation", async () => {
    const { result, rerender } = renderHook(() => useSessionPlanningLogic(), {
        wrapper: ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>,
    });
    await act(async () => result.current.handlePlannerImport(
        new File([[ACTIVITY_HEADER, buildActivityRow("91001", "Splash 1", 1, 0)].join("\n")], "activity.csv"),
        new File([[ROSTER_HEADER, buildRosterRow("91001", "Splash 1", 1, "Doe, Jane", "Booked", "905-555-0199", "jane@example.com")].join("\n")], "roster.csv"), false,
    ));
    const data = result.current.dataset!;
    let finish!: (response: unknown) => void;
    mocks.create.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    act(() => {
        result.current.setShareDisplayName("Private host");
        result.current.setShareAllowedAccountIds(["previous-account"]);
    });
    let pending!: Promise<void>;
    act(() => { pending = result.current.startSharing(); });
    mocks.workspace.isLocked = true;
    rerender();
    act(() => finish({ code: "SHARE9", participantId: "host-1", version: 1, dataset: data }));
    await act(async () => pending);
    expect(result.current.dataset).toBeNull();
    expect(result.current.shareSession).toBeNull();
    expect(result.current.shareDisplayName).toBe("");
    expect(result.current.shareAllowedAccountIds).toEqual([]);
    expect(storage.has("plannerShareDisplayName")).toBe(false);
    expect(storage.has("plannerShareParticipant:SHARE9")).toBe(false);
});

it("lock invalidates an in-flight v2 share join", async () => {
    const { result, rerender } = renderHook(() => useSessionPlanningLogic(), {
        wrapper: ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={["/?share=SHARE9"]}>{children}</MemoryRouter>,
    });
    let finish!: (response: unknown) => void;
    mocks.join.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    act(() => result.current.setShareDisplayName("Private guest"));
    let pending!: Promise<void>;
    act(() => { pending = result.current.joinSharedPlanner(); });
    mocks.workspace.isLocked = true;
    rerender();
    act(() => finish({ code: "SHARE9", participantId: "guest-1", version: 1, dataset: { sessions: [], classes: [], participants: [], callRecords: {} } }));
    await act(async () => pending);
    expect(result.current.dataset).toBeNull();
    expect(result.current.shareSession).toBeNull();
    expect(storage.has("plannerShareDisplayName")).toBe(false);
    expect(storage.has("plannerShareParticipant:SHARE9")).toBe(false);
});

it("lock stops polling and ignores an in-flight shared dataset", async () => {
    const { result, rerender } = renderHook(() => useSessionPlanningLogic(), {
        wrapper: ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>,
    });
    await act(async () => result.current.handlePlannerImport(
        new File([[ACTIVITY_HEADER, buildActivityRow("91001", "Splash 1", 1, 0)].join("\n")], "activity.csv"),
        new File([[ROSTER_HEADER, buildRosterRow("91001", "Splash 1", 1, "Doe, Jane", "Booked", "905-555-0199", "jane@example.com")].join("\n")], "roster.csv"), false,
    ));
    const data = result.current.dataset!;
    let finish!: (response: unknown) => void;
    mocks.poll.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    mocks.create.mockResolvedValueOnce({ code: "SHARE9", participantId: "host-1", version: 1, dataset: data });
    act(() => result.current.setShareDisplayName("Private host"));
    await act(async () => result.current.startSharing());
    expect(storage.has("plannerShareDisplayName")).toBe(false);
    await waitFor(() => expect(mocks.poll).toHaveBeenCalled());
    mocks.workspace.isLocked = true;
    rerender();
    act(() => finish({ code: "SHARE9", version: 2, dataset: data }));
    await act(async () => { await Promise.resolve(); });
    expect(result.current.dataset).toBeNull();
    expect(result.current.shareSession).toBeNull();
    expect(storage.has("plannerShareParticipant:SHARE9")).toBe(false);
});

it("clears allowed share accounts on identity change", () => {
    const { result, rerender } = renderHook(() => useSessionPlanningLogic(), {
        wrapper: ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>,
    });
    act(() => result.current.setShareAllowedAccountIds(["previous-account"]));
    mocks.auth = { ...mocks.auth, user: { id: "next-user" } };
    rerender();
    expect(result.current.shareAllowedAccountIds).toEqual([]);
});

describe("mergePlannerDatasetsV2 (FD-09)", () => {
    it("recalculates booked/waitlist counts from current registrations and drops withdrawn participants cleanly", () => {
        const firstActivity = [
            ACTIVITY_HEADER,
            buildActivityRow("91001", "Splash 1", 2, 1),
        ].join("\n");
        const firstRoster = [
            ROSTER_HEADER,
            buildRosterRow("91001", "Splash 1", 2, "Alice Swimmer", "Booked", "905-555-0001", "a@example.test"),
            buildRosterRow("91001", "Splash 1", 2, "Bob Withdrawn", "Booked", "905-555-0002", "b@example.test"),
            buildRosterRow("91001", "Splash 1", 2, "Wait Swimmer", "Waiting", "905-555-0003", "w@example.test"),
        ].join("\n");
        const initial = analyzeSessionPlannerCsvText(firstActivity, "a1.csv", firstRoster, "r1.csv").dataset;
        const alice = initial.participants.find((p) => p.name === "Alice Swimmer") as PlannerParticipant;
        const bob = initial.participants.find((p) => p.name === "Bob Withdrawn") as PlannerParticipant;
        initial.callRecords[alice.id] = { ...initial.callRecords[alice.id], status: "reached", notes: "Confirmed" };
        initial.classes[0].planningStatus = "pending_cancellation";

        // Second CSV: Bob withdrew, Carol joined, Wait Swimmer moved to Booked
        const secondActivity = [
            ACTIVITY_HEADER,
            buildActivityRow("91001", "Splash 1", 3, 0),
        ].join("\n");
        const secondRoster = [
            ROSTER_HEADER,
            buildRosterRow("91001", "Splash 1", 3, "Alice Swimmer", "Booked", "905-555-0001", "a@example.test"),
            buildRosterRow("91001", "Splash 1", 3, "Wait Swimmer", "Booked", "905-555-0003", "w@example.test"),
            buildRosterRow("91001", "Splash 1", 3, "Carol New", "Booked", "905-555-0004", "c@example.test"),
        ].join("\n");
        const incoming = analyzeSessionPlannerCsvText(secondActivity, "a2.csv", secondRoster, "r2.csv").dataset;

        const merged = mergePlannerDatasetsV2(initial, incoming);
        const mergedClass = merged.classes[0];
        expect(mergedClass.planningStatus).toBe("pending_cancellation");
        expect(mergedClass.bookedCount).toBe(3);
        expect(mergedClass.waitlistCount).toBe(0);
        expect(mergedClass.participantIds).toHaveLength(3);
        expect(mergedClass.waitingParticipantIds).toHaveLength(0);
        expect(merged.participants.map((p) => p.name)).toEqual([
            "Alice Swimmer",
            "Carol New",
            "Wait Swimmer",
        ]);
        // Alice kept her original opaque ID and call record; Bob was dropped cleanly
        expect(merged.callRecords[alice.id]).toMatchObject({ status: "reached", notes: "Confirmed" });
        expect(merged.callRecords[bob.id]).toBeUndefined();
    });
});

describe("SessionPlanning v2 share sync, stale poll guard, transient failures & 409 (FD-07)", () => {
    it("ignores stale/older poll responses and keeps participant active across transient network errors", async () => {
        vi.useFakeTimers();
        storage.set("plannerShareParticipant:ROOM01", "part-1");
        const datasetV2: PlannerDataset = {
            sourceFileName: "v2.csv",
            importedAt: "2026-09-14T00:00:00Z",
            sessions: [],
            classes: [],
            participants: [],
            callRecords: {},
        };
        const datasetV1: PlannerDataset = {
            ...datasetV2,
            sourceFileName: "v1-stale.csv",
        };

        const fetchMock = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
        vi.stubGlobal("fetch", fetchMock);
        mocks.poll
            .mockResolvedValueOnce({ version: 2, dataset: datasetV2, code: "ROOM01" })
            .mockImplementationOnce(async () => {
                expect(globalThis.fetch).toBe(fetchMock);
                await Promise.resolve();
                return request("/mock-poll");
            })
            .mockResolvedValueOnce({ version: 1, dataset: datasetV1, code: "ROOM01" });

        const setDataset = vi.fn();
        const setError = vi.fn();
        const { result } = renderHook(() =>
            usePlannerShareSession({
                location: { pathname: "/", search: "?share=ROOM01", hash: "", state: null, key: "k" } as never,
                navigate: vi.fn(),
                dataset: null,
                setDataset,
                setError,
                loadLocalDataset: () => null,
                capabilities: mocks.auth.capabilities,
            }),
        );

        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(mocks.poll).toHaveBeenCalledWith("ROOM01", "part-1", 0);
        expect(result.current.isSharedMode).toBe(true);
        expect(result.current.currentShareVersion).toBe(2);

        // Next poll hits transient TypeError: participant stays active!
        await act(async () => {
            await vi.advanceTimersByTimeAsync(4000);
        });
        expect(result.current.isSharedMode).toBe(true);
        expect(result.current.isReconnecting).toBe(true);
        expect(result.current.shareParticipantId).toBe("part-1");
        expect(storage.get("plannerShareParticipant:ROOM01")).toBe("part-1");

        // Backoff poll returns stale version 1 < 2 -> ignored, dataset stays v2
        await act(async () => {
            await vi.advanceTimersByTimeAsync(8000);
        });
        expect(setDataset).toHaveBeenCalledTimes(1);
        expect(setDataset).toHaveBeenCalledWith(datasetV2);
    });

    it("refreshes display members without a dataset and drops queued writes on room change", async () => {
        mocks.poll.mockReset();
        vi.useFakeTimers();
        storage.set("plannerShareParticipant:ROOM01", "part-1");
        const dataset = { sessions: [], classes: [], participants: [], callRecords: {} };
        const expiresAt = "2026-10-01T10:00:00Z";
        const host = { id: "member-1", displayName: "Host", isHost: true };
        const guest = { id: "member-2", displayName: "Guest", isHost: false };
        mocks.poll.mockResolvedValueOnce({ version: 1, expiresAt, participants: [host], dataset })
            .mockResolvedValueOnce({ version: 1, expiresAt, participants: [host, guest], unchanged: true, dataset: null });
        const setDataset = vi.fn();
        const setError = vi.fn();
        const { result, rerender } = renderHook((code: string) => usePlannerShareSession({
            location: { pathname: "/", search: "?share=" + code } as never,
            navigate: vi.fn(), dataset: null, setDataset, setError,
            loadLocalDataset: () => null, capabilities: mocks.auth.capabilities,
        }), { initialProps: "ROOM01" });
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });
        expect(result.current.shareSession?.participants).toEqual([host]);
        await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
        expect(result.current.shareSession?.participants).toEqual([host, guest]);
        expect(result.current.shareSession?.expiresAt).toBe(expiresAt);
        expect(setDataset).toHaveBeenCalledTimes(1);

        let finish!: (value: { version: number }) => void;
        const first = result.current.runSharedWrite(() => new Promise<{ version: number }>(resolve => { finish = resolve; }));
        const next = vi.fn(async () => ({ version: 3 }));
        const second = result.current.runSharedWrite(next);
        rerender("ROOM02");
        finish({ version: 2 });
        expect(await first).toEqual({ applied: false });
        expect(await second).toEqual({ applied: false });
        expect(next).not.toHaveBeenCalled();
    });

    it("passes allowedAccountIds on create and handles 409 conflict with Sync Latest recovery", async () => {
        const ds: PlannerDataset = {
            sourceFileName: "plan.csv",
            importedAt: "2026-09-14T00:00:00Z",
            sessions: [],
            classes: [
                {
                    classKey: "c1",
                    eventId: "91001",
                    sessionKey: "s1",
                    serviceName: "Splash 1",
                    dayOfWeek: "Mo",
                    eventTime: "04:00 PM - 04:30 PM",
                    facility: "Pool A",
                    sessionSeason: "Fall",
                    sessionYear: 2026,
                    minimumCapacity: 1,
                    maximumCapacity: 6,
                    bookedCount: 1,
                    waitlistCount: 0,
                    participantIds: [],
                    waitingParticipantIds: [],
                    laneIndex: 0,
                    planningStatus: "active",
                    plannedMoveType: "",
                    plannedMoveTime: "",
                    plannedMoveTargetClassKey: "",
                    barcodeCancelledAt: "",
                },
            ],
            participants: [],
            callRecords: {},
        };
        storage.set("cob:sup-1:sessionPlannerDataset", JSON.stringify(ds));
        mocks.create.mockResolvedValue({
            code: "SHARE9",
            participantId: "host-1",
            version: 1,
            dataset: ds,
            shareUrl: "https://example.test/?share=SHARE9",
            allowedAccountIds: ["acc-a", "acc-b"],
        });
        mocks.poll.mockResolvedValue({
            version: 3,
            dataset: ds,
            code: "SHARE9",
        });
        let finish!: (response: unknown) => void;
        mocks.classStatus
            .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
            .mockResolvedValueOnce({ version: 5, dataset: ds })
            .mockRejectedValueOnce(
            Object.assign(new Error("conflict"), { status: 409 }),
        );

        const { result } = renderHook(() => useSessionPlanningLogic(), {
            wrapper: ({ children }: { children: ReactNode }) => (
                <MemoryRouter initialEntries={["/"]}>{children}</MemoryRouter>
            ),
        });

        await act(async () => result.current.handlePlannerImport(
            new File([[ACTIVITY_HEADER, buildActivityRow("91001", "Splash 1", 1, 0)].join("\n")], "activity.csv"),
            new File([[ROSTER_HEADER, buildRosterRow("91001", "Splash 1", 1, "Doe, Jane", "Booked", "905-555-0199", "jane@example.com")].join("\n")], "roster.csv"),
            false,
        ));
        await waitFor(() => expect(result.current.dataset).not.toBeNull());
        act(() => result.current.setShareAllowedAccountIds(["acc-a", "acc-b"]));
        await act(async () => result.current.startSharing());
        expect(mocks.create).toHaveBeenCalledWith(
            expect.objectContaining({
                allowedAccountIds: ["acc-a", "acc-b"],
            }),
        );

        // Now simulate a 409 on mutation
        storage.set("plannerShareParticipant:SHARE9", "host-1");
        const { result: joined } = renderHook(() => useSessionPlanningLogic(), {
            wrapper: ({ children }: { children: ReactNode }) => (
                <MemoryRouter initialEntries={["/?share=SHARE9"]}>{children}</MemoryRouter>
            ),
        });
        await waitFor(() => expect(joined.current.isSharedMode).toBe(true));
        await act(async () => {
            const first = joined.current.setClassStatus("c1", "pending_cancellation");
            const second = joined.current.setClassStatus("c1", "cancelled");
            expect(mocks.classStatus).toHaveBeenCalledTimes(1);
            finish({ version: 4, dataset: ds });
            await Promise.all([first, second]);
        });
        expect(mocks.classStatus.mock.calls.map(([, body]) => body.version)).toEqual([3, 4]);
        expect(joined.current.shareSession?.version).toBe(5);
        mocks.poll.mockResolvedValue({ version: 6, dataset: ds, code: "SHARE9" });
        await act(async () => joined.current.setClassStatus("c1", "active"));
        expect(mocks.classStatus.mock.calls.map(([, body]) => body.version)).toEqual([3, 4, 5]);
        expect(joined.current.shareConflict).toBe(true);
        expect(joined.current.error).toContain("409");

        await act(async () => joined.current.syncSharedPlanner());
        expect(joined.current.shareConflict).toBe(false);
        expect(joined.current.shareSession?.version).toBe(6);
    });
});

describe("SessionPlanning v2 role-based call-record controls", () => {
    it("hides phone and callback call-record controls for plain Instructors", async () => {
        mocks.auth = {
            user: { id: "inst-1" },
            capabilities: {
                accountId: "inst-1",
                emailConfirmed: true,
                roles: [{ role: "instructor", programId: null, scopes: [] }],
                designations: [],
                staffLinked: true,
            },
            workflowCapabilities: { instructor: true, supervisor: false },
        };
        setStorageScope("inst-1");
        const activityCsv = [
            ACTIVITY_HEADER,
            buildActivityRow("91001", "Splash 1", 1, 0),
        ].join("\n");
        const rosterCsv = [
            ROSTER_HEADER,
            buildRosterRow("91001", "Splash 1", 1, "Doe, Jane", "Booked", "905-555-0199", "jane@example.com"),
        ].join("\n");
        const { result } = renderHook(() => useSessionPlanningLogic(), {
            wrapper: ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>,
        });
        await act(async () => result.current.handlePlannerImport(
            new File([activityCsv], "a.csv"), new File([rosterCsv], "r.csv"), false,
        ));
        expect(result.current.dataset?.participants).toHaveLength(1);
        expect(result.current.canManageCallRecords).toBe(false);
        expect(storage.has("cob:inst-1:sessionPlannerDataset")).toBe(false);
    });

    it("hides Callback phone and CC email details in shared rooms for plain Instructors", async () => {
        mocks.auth = {
            user: { id: "inst-1" },
            capabilities: {
                accountId: "inst-1",
                emailConfirmed: true,
                roles: [{ role: "instructor", programId: null, scopes: [] }],
                designations: [],
                staffLinked: true,
            },
            workflowCapabilities: { instructor: true, supervisor: false },
        };
        setStorageScope("inst-1");
        storage.set("plannerShareParticipant:ROOM02", "part-inst");
        const ds: PlannerDataset = {
            sourceFileName: "shared.csv",
            importedAt: "2026-09-14T00:00:00Z",
            sessions: [],
            classes: [],
            participants: [],
            callRecords: {},
        };
        mocks.poll.mockResolvedValue({
            code: "ROOM02",
            version: 1,
            dataset: ds,
            hostParticipantId: "host-sup",
            callbackPhoneNumber: "905-555-9999",
            ccEmail: "secret-cc@centre.ca",
            locationOverrides: {},
            participants: [],
        });

        render(
            <MemoryRouter initialEntries={["/?share=ROOM02"]}>
                <SessionPlanning />
            </MemoryRouter>,
        );

        expect(await screen.findByText(/Code ROOM02/)).toBeInTheDocument();
        expect(screen.queryByText(/Callback phone:/)).toBeNull();
        expect(screen.queryByText("905-555-9999")).toBeNull();
        expect(screen.queryByText(/CC email:/)).toBeNull();
        expect(screen.queryByText("secret-cc@centre.ca")).toBeNull();
    });
});

describe("plannerSharesV2Api HTTP contract", () => {
    it("sends versioned mutations, sinceVersion poll, heartbeat, leave, and close requests", async () => {
        const { plannerSharesV2Api } = await vi.importActual<
            typeof import("../../../lib/serverApi")
        >("../../../lib/serverApi");
        const fetchMock = vi.fn().mockImplementation(
            async () =>
                new Response(
                    JSON.stringify({ version: 2, dataset: { sessions: [], classes: [], participants: [], callRecords: {} } }),
                    { status: 200, headers: { "Content-Type": "application/json" } },
                ),
        );
        vi.stubGlobal("fetch", fetchMock);

        await plannerSharesV2Api.poll("ROOM01", "part-1", 4);
        expect(fetchMock).toHaveBeenLastCalledWith(
            "/api/planner-shares/ROOM01?participantId=part-1&sinceVersion=4",
            expect.objectContaining({ credentials: "include" }),
        );

        await plannerSharesV2Api.classStatus("ROOM01", {
            participantId: "part-1",
            version: 4,
            classKey: "c1",
            status: "cancelled",
        });
        expect(fetchMock).toHaveBeenLastCalledWith(
            "/api/planner-shares/ROOM01/class-status",
            expect.objectContaining({
                method: "POST",
                body: JSON.stringify({
                    participantId: "part-1",
                    version: 4,
                    classKey: "c1",
                    status: "cancelled",
                }),
            }),
        );

        await plannerSharesV2Api.heartbeat("ROOM01", "part-1");
        expect(fetchMock).toHaveBeenLastCalledWith(
            "/api/planner-shares/ROOM01/heartbeat",
            expect.objectContaining({
                method: "POST",
                body: JSON.stringify({ participantId: "part-1" }),
            }),
        );

        await plannerSharesV2Api.leave("ROOM01", "part-1");
        expect(fetchMock).toHaveBeenLastCalledWith(
            "/api/planner-shares/ROOM01/leave",
            expect.objectContaining({
                method: "POST",
                body: JSON.stringify({ participantId: "part-1" }),
            }),
        );

        await plannerSharesV2Api.close("ROOM01", "part-1");
        expect(fetchMock).toHaveBeenLastCalledWith(
            "/api/planner-shares/ROOM01/close",
            expect.objectContaining({
                method: "POST",
                body: JSON.stringify({ participantId: "part-1" }),
            }),
        );
    });
});
