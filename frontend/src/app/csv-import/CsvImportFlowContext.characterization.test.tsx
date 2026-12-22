// Characterization tests: pin CsvImportFlowContext signed-in, full-time, and late-response behaviour.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { request } from "../../lib/http/request";
import { getCurrentSessionId, loadSessions } from "../../lib/storage/sessionStorage";
import { getExtractedClassesForScope, getExtractedClassesForSession } from "../../lib/storage/extractedClassesStorage";
import { getStudentsForDay } from "../../lib/storage/storage";
import { setStorageScope } from "../../lib/storage/storageScope";
import type { ClassRoster, CsvSessionCandidate } from "../../types/app";
import { loadRostersFromWorkspace, onRosterImportChanged } from "../../shared/rosters/privateRoster";
import { deriveStudentMatchKey } from "../../shared/csv/localRosterCsv";
import { CsvImportFlowProvider, useCsvImportFlow } from "./CsvImportFlowContext";

const mocks = vi.hoisted(() => ({
    workspace: { isLocked: true, accountId: "user-a", workspace: {}, unlock: vi.fn(), putRoster: vi.fn() },
    pageKey: "home",
    retry: undefined as (() => void) | undefined,
    match: vi.fn(),
    current: vi.fn(),
    matchKeys: vi.fn(),
    assigned: vi.fn(),
    registerWorkspaceClass: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    csvLessons: vi.fn(),
    saveCsvSchedule: vi.fn(),
    register: vi.fn(),
    onImported: vi.fn(),
    deriveKey: vi.fn(),
    navigate: vi.fn(),
    fetchCsvAnalyze: vi.fn(),
    createSession: vi.fn(),
    fetchSchematic: vi.fn(),
    trackUploadedRosters: vi.fn(),
    syncReportCardsForDay: vi.fn(),
    showAppNotice: vi.fn(),
    auth: { capabilities: undefined as object | undefined, accountType: "part_time" as string | null, isGuest: false, user: { id: "user-a" } as { id: string } | null },
    teamId: "",
    term: null as { season: string; year: number; key: string } | null,
}));

vi.mock("react-router-dom", () => ({ useNavigate: () => mocks.navigate, useLocation: () => ({ key: mocks.pageKey }) }));
vi.mock("../providers/AuthContext", () => ({ useAuth: () => ({ ...mocks.auth, workflowCapabilities: { supervisor: false, instructor: true } }) }));
vi.mock("../providers/DayContext", () => ({ useDay: () => ({ setSelectedDay: vi.fn() }) }));
vi.mock("../hooks/useCurrentTeam", () => ({ useCurrentTeam: () => ({ currentTeamId: mocks.teamId }) }));
vi.mock("../hooks/useCurrentTerm", () => ({ useCurrentTerm: () => ({ currentTerm: mocks.term }) }));
vi.mock("../providers/PrivateWorkspaceContext", () => ({ registerWorkspaceClass: mocks.registerWorkspaceClass, usePrivateWorkspace: () => mocks.workspace }));
vi.mock("../../shared/csv/csvUtils", async (original) => ({
    ...await original<typeof import("../../shared/csv/csvUtils")>(),
    deriveStudentMatchKey: mocks.deriveKey,
}));
vi.mock("../../lib/serverApi", () => ({
    sessionMatchApi: { options: mocks.match },
    sessionsApi: { csvLessons: mocks.csvLessons, current: mocks.current, create: mocks.create, update: mocks.update, saveCsvSchedule: mocks.saveCsvSchedule },
    fetchInstructorClasses: mocks.assigned,
    enrolmentsApi: {
        resolveBatch: (id: string, classes: unknown, matchOnly: boolean, revision: number, commit?: unknown) =>
            matchOnly ? mocks.matchKeys(id, classes) : mocks.register(id, classes, revision, commit),
    },
    sanitizePrintClassDetails: (details: unknown) => details,
    fetchCsvAnalyze: mocks.fetchCsvAnalyze,
    createSession: mocks.createSession,
    fetchSchematic: mocks.fetchSchematic,
}));
vi.mock("../../lib/api/rosters/rosterPrintUpdates", () => ({
    trackUploadedRosters: mocks.trackUploadedRosters,
}));
vi.mock("../../lib/api/results/reportCardSync", async (orig) => ({
    ...await orig<typeof import("../../lib/api/results/reportCardSync")>(),
    syncReportCardsForDay: mocks.syncReportCardsForDay,
}));
vi.mock("../../lib/browser/appNotice", () => ({ showAppNotice: mocks.showAppNotice }));
vi.mock("./CsvSessionImportModal", () => ({
    default: (props: {
        open: boolean;
        loading: boolean;
        candidates: import("./CsvSessionImportModal").ImportChoice[];
        error: string;
        onClose: () => void;
        onRetry?: () => void;
        onSelectCandidate: (candidate: CsvSessionCandidate) => void;
    }) => {
        mocks.retry = props.onRetry;
        return props.open
            ? (
                <div>
                    <button onClick={props.onClose}>Close</button>
                    {props.onRetry && <button onClick={props.onRetry}>Try again</button>}
                    {props.loading ? <p>loading</p> : null}
                    {props.candidates.map((c) => (
                        <div key={c.sessionKey}>
                            <button type="button" onClick={() => props.onSelectCandidate(c)}>import {c.sessionKey}</button>
                            {c.offerNewFacility && <button type="button" onClick={() => props.onSelectCandidate({ ...c, matchedSession: null })}>create at {c.location}</button>}
                        </div>
                    ))}
                    <p role="status">{props.error}</p>
                </div>
            )
            : null;
    },
}));

const candidate: CsvSessionCandidate = {
    sessionKey: "thu",
    sourceSessionKeys: ["thu-src"],
    rawLocations: ["Lakeside Demo Pool"],
    dayOfWeek: "Th",
    sessionSeason: "Fall",
    sessionYear: 2026,
    startDate: "2026-09-17",
    endDate: "2026-12-10",
    location: "Lakeside Demo Pool",
    sessionStartTime24: "15:30",
    sessionEndTime24: "16:00",
    classCount: 1,
    studentCount: 1,
    waitlistCount: 0,
    courseCodes: ["98001"],
    matchedSession: null,
};

const roster: ClassRoster = {
    sessionKey: "thu-src",
    code: "98001",
    serviceName: "Little Splash 1",
    day: "Th",
    time: "15:30-16:00",
    location: "Lakeside Demo Pool",
    schedule: "Th",
    instructor: "",
    students: [{ name: "Pat Fake", phone: "555-0101", instructor: "", level: "Little Splash 1" }],
};

const analyzePayload = (matchedSession: CsvSessionCandidate["matchedSession"] = null) => ({
    success: true,
    warnings: [],
    rosters: [roster],
    totalStudents: 1,
    extracted: {
        totalSessions: 1,
        totalClasses: 1,
        sessions: [],
        classesBySession: {
            "thu-src": [{
                sessionKey: "thu-src",
                dayOfWeek: "Th",
                sessionSeason: "Fall",
                sessionYear: 2026,
                courseCode: "98001",
                serviceName: "Little Splash 1",
                location: "Lakeside Demo Pool",
                startTime24: "15:30",
                endTime24: "16:00",
                durationMinutes: 30,
                studentCount: 1,
                waitlistCount: 0,
            }],
        },
    },
    candidates: [{ ...candidate, matchedSession }],
    rostersByCandidateKey: { thu: [roster] },
});

beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    setStorageScope("user-a");
    mocks.auth = { capabilities: undefined, accountType: "part_time", isGuest: false, user: { id: "user-a" } };
    mocks.teamId = "";
    mocks.workspace.isLocked = true;
    mocks.workspace.accountId = "user-a";
    mocks.pageKey = "home";
    mocks.term = null;
    mocks.trackUploadedRosters.mockResolvedValue(undefined);
    mocks.fetchSchematic.mockResolvedValue({ schematic: null });
    mocks.syncReportCardsForDay.mockResolvedValue({ status: "synced" });
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("CsvImportFlowContext characterization", () => {
    it("part-time signed-in new session: creates remote session, tracks uploaded rosters, stores extracted classes, syncs schematic/report cards, and navigates", async () => {
        mocks.fetchCsvAnalyze.mockResolvedValue(analyzePayload(null));
        mocks.createSession.mockResolvedValue({
            session: {
                id: "remote-sess-1",
                team_id: null,
                created_by: "user-a",
                session_day: "Th",
                session_season: "Fall",
                session_year: 2026,
                start_date: "2026-09-17",
                end_date: "2026-12-10",
                location: "Lakeside Demo Pool",
                source_locations: ["Lakeside Demo Pool"],
                session_start_time24: "15:30",
                session_end_time24: "16:00",
                instructors: [],
            },
        });
        mocks.fetchSchematic.mockResolvedValue({
            schematic: { data: { codes: ["98001"], instructors: ["Coach Jordan"] } },
        });

        const { container } = render(
            <CsvImportFlowProvider>
                <span />
            </CsvImportFlowProvider>,
        );
        fireEvent.change(container.querySelector("input[type=file]") as HTMLInputElement, {
            target: { files: [new File(["csv"], "roster.csv", { type: "text/csv" })] },
        });
        fireEvent.click(await screen.findByRole("button", { name: "import thu" }));

        await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/manage-sessions"));
        expect(mocks.fetchCsvAnalyze).toHaveBeenCalledWith(expect.any(File), undefined, expect.any(AbortSignal));
        expect(mocks.createSession).toHaveBeenCalledTimes(1);
        expect(mocks.trackUploadedRosters).toHaveBeenCalledWith("remote-sess-1", [roster]);
        expect(getCurrentSessionId()).toBe("remote-sess-1");
        expect(getStudentsForDay("Th", "remote-sess-1").map((s) => s.instructor)).toEqual(["Coach Jordan"]);
        expect(getExtractedClassesForSession("remote-sess-1")).toHaveLength(1);
        expect(mocks.syncReportCardsForDay).toHaveBeenCalledTimes(1);
        expect(loadSessions()).toHaveLength(0);
    });

    it("full-time signed-in import: sends team/term scope to fetchCsvAnalyze, updates extracted classes for scope, and does not sync report cards or navigate", async () => {
        mocks.auth.accountType = "full_time";
        mocks.teamId = "team-1";
        mocks.term = { season: "fall", year: 2026, key: "fall-2026" };
        mocks.fetchCsvAnalyze.mockResolvedValue(analyzePayload({
            id: "ft-sess-1",
            label: "Thu Fall",
            ownedByUser: true,
            session: {
                id: "ft-sess-1",
                team_id: "team-1",
                created_by: "user-a",
                session_day: "Th",
                session_season: "fall",
                session_year: 2026,
                start_date: "2026-09-17",
                end_date: "2026-12-10",
                location: "Lakeside Demo Pool",
                source_locations: [],
                session_start_time24: "15:30",
                session_end_time24: "16:00",
                instructors: [],
            },
        }));

        const { container } = render(
            <CsvImportFlowProvider>
                <span />
            </CsvImportFlowProvider>,
        );
        fireEvent.change(container.querySelector("input[type=file]") as HTMLInputElement, {
            target: { files: [new File(["csv"], "roster.csv", { type: "text/csv" })] },
        });
        fireEvent.click(await screen.findByRole("button", { name: "import thu" }));

        await waitFor(() => expect(mocks.trackUploadedRosters).toHaveBeenCalledWith("ft-sess-1", [roster]));
        expect(mocks.fetchCsvAnalyze).toHaveBeenCalledWith(expect.any(File), {
            teamId: "team-1",
            termSeason: "fall",
            termYear: 2026,
        }, expect.any(AbortSignal));
        expect(getExtractedClassesForScope("team-1", "fall-2026")).toHaveLength(1);
        expect(mocks.fetchSchematic).not.toHaveBeenCalled();
        expect(mocks.syncReportCardsForDay).not.toHaveBeenCalled();
        expect(mocks.navigate).not.toHaveBeenCalled();
    });

    // F5: was populated modal for new user; now resets modal and drops late fetchCsvAnalyze response on identity switch
    it("late fetchCsvAnalyze resolving after user switch resets modal and ignores the old answer", async () => {
        let resolveAnalyze!: (value: ReturnType<typeof analyzePayload>) => void;
        mocks.fetchCsvAnalyze.mockImplementation(
            () => new Promise((resolve) => { resolveAnalyze = resolve; }),
        );
        const view = render(
            <CsvImportFlowProvider>
                <span />
            </CsvImportFlowProvider>,
        );
        fireEvent.change(view.container.querySelector("input[type=file]") as HTMLInputElement, {
            target: { files: [new File(["csv"], "roster.csv", { type: "text/csv" })] },
        });
        expect(await screen.findByText("loading")).toBeInTheDocument();

        mocks.auth = { capabilities: undefined, accountType: "part_time", isGuest: false, user: { id: "user-b" } };
        setStorageScope("user-b");
        view.rerender(
            <CsvImportFlowProvider>
                <span />
            </CsvImportFlowProvider>,
        );

        await act(async () => {
            resolveAnalyze(analyzePayload(null));
        });
        expect(screen.queryByRole("button", { name: "import thu" })).not.toBeInTheDocument();
        expect(screen.queryByText("loading")).not.toBeInTheDocument();
    });
});

describe("private CSV imports", () => {
    const csv = [
        "EventID,Day,Time,Schedule,Booked,Name,Facility",
        "101,Sa,09:00 - 09:30,2026-09-05 to 2026-09-26,1,First,Pool",
        "102,Sa,09:00 - 09:30,2026-10-03 to 2026-10-24,1,Second,Pool",
    ].join("\n");
    const sessions = ["101", "102"].map((id, index) => ({
        id, centre_id: "c", centre_name: "Pool", revision: 1, weekday: 6, start_time: "09:00", end_time: "09:30",
        start_date: index ? "2026-10-03" : "2026-09-05",
        end_date: index ? "2026-10-24" : "2026-09-26",
        classes: [{ id: "class-" + id, code: id, level: "Swimmer 1", start_time: "09:00", end_time: "09:30", session_instructor_id: "i" }],
    }));

    let expectedRole: "Supervisor" | "Instructor" | undefined;
    function Target() {
        const { requestCsvFile } = useCsvImportFlow();
        return <button onClick={() => requestCsvFile({ sessionId: "102", expectedRole, onImported: mocks.onImported })}>target</button>;
    }
    const tree = () => <CsvImportFlowProvider><Target /></CsvImportFlowProvider>;
    function start(text = csv, targeted = true) {
        const view = render(tree());
        if (targeted) fireEvent.click(screen.getByText("target"));
        fireEvent.change(view.container.querySelector("input")!, {
            target: { files: [{ name: "roster.csv", text: async () => text }] },
        });
        return view;
    }
    beforeEach(() => {
        expectedRole = undefined;
        mocks.auth.capabilities = { accountId: "user-a", emailConfirmed: true, designations: [] };
        mocks.csvLessons.mockResolvedValue({ ok: true });
        mocks.match.mockResolvedValue({ sessions, centres: [] });
        mocks.current.mockImplementation(async id => ({
            session: { ...sessions.find(s => s.id === id), id, revision: 1 }, access: { mode: "responsible" },
            instructors: [], classes: sessions.find(s => s.id === id)?.classes ?? [],
        }));
        mocks.deriveKey.mockResolvedValue("key");
        mocks.register.mockImplementation(async (_session, classes) => ({
            revisions: { "class-102": "2" },
            classes: classes.map(({ class_id, match_keys }: { class_id: string; match_keys: string[] }) =>
                ({ class_id, revision: 1, enrolment_ids: match_keys.map(() => "new") })),
        }));
    });

    it("imports the second block into its target and keeps the revision proof", async () => {
        start();
        await waitFor(() => expect(mocks.onImported).toHaveBeenCalledOnce());
        expect(mocks.register.mock.calls[0][1][0].class_id).toBe("class-102");
        expect(mocks.register.mock.calls[0][3].booked_indices).toEqual([[0]]);
        expect(mocks.workspace.putRoster).toHaveBeenCalledWith("102", expect.objectContaining({
            students: [expect.objectContaining({ name: "Second" })], printRevisions: { "class-102": "2" },
        }));
    });

    describe("uploads from a selected, unlocked session", () => {
        beforeEach(() => {
            mocks.workspace.isLocked = false;
            expectedRole = "Supervisor";
        });

        function expectNoImport() {
            for (const write of [mocks.create, mocks.saveCsvSchedule, mocks.register, mocks.matchKeys,
                mocks.workspace.putRoster, mocks.onImported, mocks.navigate]) {
                expect(write).not.toHaveBeenCalled();
            }
        }

        const target = { session: sessions[1], access: { mode: "responsible" }, instructors: [], classes: sessions[1].classes };

        it("uses the selected session's detail only after matching its block", async () => {
            mocks.match.mockResolvedValueOnce({ sessions, centres: [], target });
            start();
            await waitFor(() => expect(mocks.onImported).toHaveBeenCalledOnce());
            expect(mocks.match).toHaveBeenCalledExactlyOnceWith(expect.any(Array), expect.any(AbortSignal), "102");
            expect(mocks.current).not.toHaveBeenCalled();
            expect(mocks.register).toHaveBeenCalledOnce();
            expect(mocks.register.mock.calls[0][1][0].class_id).toBe("class-102");
            expect(mocks.workspace.unlock).not.toHaveBeenCalled();
        });

        it("falls back to exactly one detail read when an older service omits target", async () => {
            start();
            await waitFor(() => expect(mocks.onImported).toHaveBeenCalledOnce());
            expect(mocks.match).toHaveBeenCalledExactlyOnceWith(expect.any(Array), expect.any(AbortSignal), "102");
            expect(mocks.current).toHaveBeenCalledExactlyOnceWith("102", mocks.match.mock.calls[0][1]);
            expect(mocks.register).toHaveBeenCalledOnce();
        });

        it("lets a linked instructor match only their own class from the same snapshot", async () => {
            expectedRole = "Instructor";
            const session = { ...sessions[1], access: "linked" };
            mocks.match.mockResolvedValueOnce({ sessions: [session], centres: [], target: {
                session, access: { mode: "linked" }, instructors: [],
                classes: [{ ...session.classes[0], assigned: true }],
            } });
            mocks.matchKeys.mockResolvedValueOnce({ classes: [{ class_id: "class-102", revision: null, enrolment_ids: ["known"] }] });
            start();
            await waitFor(() => expect(mocks.onImported).toHaveBeenCalledOnce());
            expect(mocks.match).toHaveBeenCalledExactlyOnceWith(expect.any(Array), expect.any(AbortSignal), "102");
            expect(mocks.current).not.toHaveBeenCalled();
            expect(mocks.matchKeys).toHaveBeenCalledExactlyOnceWith("102", [{ class_id: "class-102", match_keys: ["key"] }]);
            expect(mocks.register).not.toHaveBeenCalled();
            expect(mocks.saveCsvSchedule).not.toHaveBeenCalled();
        });

        it.each(["screen", "lock", "workspace", "account", "close"])("drops a late target response on %s change", async change => {
            let release!: () => void;
            mocks.match.mockImplementationOnce(() => new Promise(resolve => {
                release = () => resolve({ sessions, centres: [], target });
            }));
            const view = start();
            await waitFor(() => expect(mocks.match).toHaveBeenCalledOnce());
            const signal = mocks.match.mock.calls[0][1];
            expect(signal.aborted).toBe(false);
            if (change === "screen") mocks.pageKey = "rosters";
            if (change === "lock") mocks.workspace.isLocked = true;
            if (change === "workspace") mocks.workspace.workspace = {};
            if (change === "account") mocks.auth.user = { id: "user-b" };
            if (change === "close") fireEvent.click(screen.getByText("Close"));
            view.rerender(tree());
            expect(signal.aborted).toBe(true);
            await act(async () => release());
            expect(screen.queryByText("loading")).toBeNull();
            expect(getCurrentSessionId()).toBeFalsy();
            expect(mocks.current).not.toHaveBeenCalled();
            expectNoImport();
        });

        it.each(["screen", "lock", "workspace", "account"])("invalidates a pending inspection retry on %s change", async change => {
            vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Load failed"));
            const offline = () => request("/test");
            mocks.match.mockImplementationOnce(offline).mockImplementationOnce(offline);
            const view = start();
            expect(await screen.findByText("Try again")).toBeInTheDocument();
            const retry = mocks.retry!;
            expect(mocks.match.mock.calls.map(call => call[2])).toEqual(["102", "102"]);
            if (change === "screen") mocks.pageKey = "rosters";
            if (change === "lock") mocks.workspace.isLocked = true;
            if (change === "workspace") mocks.workspace.workspace = {};
            if (change === "account") mocks.auth.user = { id: "user-b" };
            view.rerender(tree());
            expect(screen.queryByText("Try again")).toBeNull();
            await act(async () => retry());
            expect(mocks.match).toHaveBeenCalledTimes(2);
            expect(mocks.current).not.toHaveBeenCalled();
            expectNoImport();
        });

        it.each(["tie", "missing"])("requires an unambiguous CSV match even with a target on a %s", async reason => {
            const rows = reason === "tie" ? [...sessions, { ...sessions[1], id: "other" }] : [sessions[0]];
            mocks.match.mockResolvedValueOnce({ sessions: rows, centres: [], target });
            start();
            expect(await screen.findByText(reason === "tie" ? /multiple sessions/i : /no roster for/i)).toBeInTheDocument();
            expect(mocks.current).not.toHaveBeenCalled();
            expectNoImport();
        });

        it.each([
            { ...target, session: sessions[0] },
            { ...target, session: { ...sessions[1], revision: 2 } },
            { ...target, classes: [{ ...sessions[1].classes[0], session_id: "101" }] },
            { ...target, instructors: [{ session_id: "101" }] },
            { ...target, classes: undefined },
        ])("rejects a stale or mismatched target without a fallback read", async detail => {
            mocks.match.mockResolvedValueOnce({ sessions, centres: [], target: detail });
            start();
            expect(await screen.findByText(/session changed/i)).toBeInTheDocument();
            expect(mocks.current).not.toHaveBeenCalled();
            expectNoImport();
        });

        it("rejects inconsistent access between the session list and its target", async () => {
            mocks.match.mockResolvedValueOnce({ sessions: [{ ...sessions[1], access: "linked" }], centres: [], target });
            start();
            expect(await screen.findByText(/role changed/i)).toBeInTheDocument();
            expectNoImport();
        });

        it("keeps the roster untouched when a valid match cannot be verified", async () => {
            mocks.current.mockRejectedValueOnce(new Error("Permission denied"));
            start();
            expect(await screen.findByText(/permission denied/i)).toBeInTheDocument();
            expect(mocks.current).toHaveBeenCalledOnce();
            expectNoImport();
        });

        it("checks CSV totals before applying a matching schedule", async () => {
            mocks.match.mockResolvedValueOnce({ sessions, centres: [], target });
            start(csv.replace("1,Second", "2,Second"));
            expect(await screen.findByText(/booked total/i)).toBeInTheDocument();
            expectNoImport();
        });

        it("keeps the selected-session read behind unlock when the workspace is locked", async () => {
            mocks.workspace.isLocked = true;
            mocks.workspace.unlock.mockRejectedValueOnce(new Error("locked"));
            start();
            expect(await screen.findByText(/verify your account/i)).toBeInTheDocument();
            expect(mocks.match).toHaveBeenCalledExactlyOnceWith(expect.any(Array), expect.any(AbortSignal));
            expect(mocks.current).not.toHaveBeenCalled();
            expectNoImport();
        });
    });

    it.each(["Pool", "Alias"])("uses class keys for a linked instructor with facility %s", async facility => {
        vi.spyOn(window, "confirm").mockReturnValue(true);
        const own = sessions[1].classes[0];
        const other = { ...own, id: "class-999", code: "999" };
        const session = { ...sessions[1], program_id: "00000000-0000-0000-0000-000000005001", revision: 4, access: "linked" };
        mocks.match.mockResolvedValue({ sessions: [session], centres: [] });
        mocks.current.mockResolvedValue({
            session, access: { mode: "linked" }, instructors: [],
            classes: [{ ...own, assigned: true }, { ...other, assigned: false }],
        });
        mocks.assigned.mockResolvedValue({ classes: [{ ...own, session_id: session.id }] });
        mocks.matchKeys.mockResolvedValue({ classes: [{ class_id: "class-102", revision: null, enrolment_ids: ["known"] }] });
        start((csv + "\n999,Sa,09:00 - 09:30,2026-10-03 to 2026-10-24,1,Unassigned,Pool").replace(/Pool/g, facility), false);
        const load = await screen.findByText(/^import .*2026-10-03/);
        expect(screen.queryAllByText(/^create at /)).toHaveLength(facility === "Alias" ? 1 : 0);
        fireEvent.click(load);
        await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/instructor/my-classes?session=102"));
        expect(mocks.registerWorkspaceClass).toHaveBeenCalledWith("102", "class-102");
        expect(mocks.workspace.putRoster).toHaveBeenCalledWith("class-102", expect.objectContaining({
            sessionId: "102", students: [expect.objectContaining({ name: "Second", enrolment_id: "known" })],
        }));
        expect(mocks.matchKeys).toHaveBeenCalledExactlyOnceWith("102", [{ class_id: "class-102", match_keys: ["key"] }]);
        expect(mocks.deriveKey).toHaveBeenCalledOnce();
        expect(mocks.assigned).not.toHaveBeenCalled();
        for (const write of [mocks.create, mocks.csvLessons, mocks.saveCsvSchedule, mocks.register]) {
            expect(write).not.toHaveBeenCalled();
        }
    });

    const newCsv = [
        "EventID,ServiceName,Day,Time,Schedule,Booked,Name,Facility",
        "101,Level 1,Sa,09:00 - 09:30,2026-09-05 to 2026-09-26,1,First,Pool",
        "102,Level 2,Sa,09:00 - 09:30,2026-09-05 to 2026-09-26,1,Second,Pool",
        "103,Level 3,Sa,09:30 - 10:00,2026-09-05 to 2026-09-26,1,Third,Pool",
    ].join("\n");
    it("rejects ambiguous facility names before creating a session", async () => {
        mocks.match.mockResolvedValue({ sessions: [], centres: [{ id: "c", name: "Pool" }, { id: "other", name: " POOL " }] });
        start(newCsv, false);
        expect(await screen.findByText(/multiple centres/i)).toBeInTheDocument();
        expect(mocks.create).not.toHaveBeenCalled();
    });

    it.each(["changed", "vanished"])("stops when the preview centre has %s", async scenario => {
        mocks.match.mockResolvedValueOnce({ sessions: [], centres: [{ id: "c", name: "Pool" }] })
            .mockResolvedValue({ sessions: [], centres: scenario === "changed" ? [{ id: "other", name: "Pool" }] : [] });
        start(newCsv, false);
        fireEvent.click(await screen.findByText(/^import /));
        expect(await screen.findByText(/centre access changed/i)).toBeInTheDocument();
        expect(mocks.create).not.toHaveBeenCalled();
    });

    it("confirms an existing session for a blank facility during a general upload", async () => {
        const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
        start(csv.replace("Second,Pool", "Second,"), false);
        fireEvent.click(await screen.findByText(/^import .*2026-10-03/));
        await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/session?open=1"));
        expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/no facility.*Pool/));
        expect(mocks.create).not.toHaveBeenCalled();
    });

    it("reuses a session found on retry without centre membership", async () => {
        mocks.match.mockResolvedValueOnce({ sessions: [], centres: [] }).mockResolvedValue({ sessions: [sessions[0]], centres: [] });
        start(newCsv.split("\n").slice(0, 2).join("\n").replace("Level 1", "Swimmer 1"), false);
        fireEvent.click(await screen.findByText(/^import /));
        await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/session?open=1"));
        expect(mocks.create).not.toHaveBeenCalled();
        expect(mocks.register.mock.calls[0][1][0].class_id).toBe("class-101");
        expect(mocks.register.mock.calls[0][3].booked_indices).toEqual([[0]]);
    });

    it.each(["different", "missing"])("stops before writing when the saved facility is %s", async scenario => {
        mocks.match.mockResolvedValue({ sessions: [], centres: [] });
        mocks.create.mockResolvedValue({ session: { ...sessions[0], centre_name: scenario === "different" ? "Another Pool" : undefined } });
        start(newCsv, false);
        fireEvent.click(await screen.findByText(/^import /));
        expect(await screen.findByText(scenario === "different" ? /different facility/i : /could not be verified/i)).toBeInTheDocument();
        expect(mocks.saveCsvSchedule).not.toHaveBeenCalled();
        expect(mocks.register).not.toHaveBeenCalled();
    });

    it.each(["known centre", "no centres", "same codes elsewhere", "linked elsewhere"])("creates a session and opens setup with %s", async scenario => {
        const known = scenario === "known centre";
        const other = { id: "other", name: "Other" };
        const elsewhere = { ...sessions[0], centre_id: other.id, centre_name: other.name, end_time: "10:00" };
        const centres = known ? [other, { id: "c", name: " POOL " }] : scenario === "no centres" ? [] : [other];
        const session = { ...sessions[0], id: "created", end_time: "10:00", centre_name: "Pool" };
        const linked = scenario === "linked elsewhere";
        const rows = linked ? [{ ...elsewhere, access: "linked" }] : scenario === "same codes elsewhere" ? [elsewhere] : [];
        mocks.match.mockResolvedValue({ sessions: rows, centres });
        mocks.create.mockResolvedValue({ session, access: { mode: "responsible" }, classes: [], instructors: [], pools: [] });
        mocks.saveCsvSchedule.mockImplementation(async (_id, rows) => ({
            classes: rows.map((row: { code: string; session_instructor_id: string }) => ({
                ...row, id: row.code, session_instructor_id: row.session_instructor_id === "new-0" ? "a" : "b",
            })),
            slot_ids: ["a", "b"], revision: 3,
        }));
        start(newCsv, false);
        fireEvent.click(await screen.findByText(linked ? "create at Pool" : /^import /));
        await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/setup"));
        expect(mocks.showAppNotice).not.toHaveBeenCalled();
        expect(mocks.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
            csv: true, ...(known ? { centre_id: "c" } : { csv_facility: "Pool" }), weekday: 6, start_date: "2026-09-05", end_date: "2026-09-26",
            start_time: "09:00", end_time: "10:00",
        }));
        expect(mocks.createSession).not.toHaveBeenCalled();
        expect(mocks.match).toHaveBeenCalledTimes(2);
        expect(mocks.current).not.toHaveBeenCalled();
        expect(mocks.create.mock.calls[0][0]).not.toHaveProperty(known ? "csv_facility" : "centre_id");
        expect(mocks.saveCsvSchedule).toHaveBeenCalledExactlyOnceWith("created", [
            expect.objectContaining({ code: "101", session_instructor_id: "new-0" }),
            expect.objectContaining({ code: "102", session_instructor_id: "new-1" }),
            expect.objectContaining({ code: "103", session_instructor_id: "new-0" }),
        ], 2, 1);
        expect(mocks.register).toHaveBeenCalledOnce();
        expect(mocks.register.mock.calls[0][2]).toBe(3);
        expect(mocks.register.mock.calls[0][3].booked_indices).toHaveLength(3);
        expect(mocks.register.mock.calls[0][3].repair_lessons).toBe(false);
        expect(mocks.csvLessons).not.toHaveBeenCalled();
    });

    it("adds classes within the same schedule and preserves names, links and blank slots", async () => {
        const session = { ...sessions[0], end_time: "10:00", revision: 7 };
        const instructors = [
            { id: "i", display_name: "Coach A", position: 0, account_id: "account" },
            { id: "free", display_name: "", position: 1, account_id: null },
        ];
        mocks.match.mockResolvedValue({ sessions: [session], centres: [] });
        mocks.current.mockResolvedValue({ session, access: { mode: "responsible" }, instructors, classes: session.classes });
        mocks.update.mockResolvedValue({ session: { ...session, revision: 8 } });
        mocks.saveCsvSchedule.mockImplementation(async (_id, rows) => ({
            classes: rows.map((row: { code: string }) => ({ ...row, id: row.code })), slot_ids: [], revision: 8,
        }));
        start(newCsv, false);
        fireEvent.click(await screen.findByText(/^import /));
        await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/session?open=1"));
        expect(mocks.create).not.toHaveBeenCalled();
        expect(mocks.update).not.toHaveBeenCalled();
        expect(mocks.saveCsvSchedule).toHaveBeenCalledExactlyOnceWith("101", [
            expect.objectContaining({ code: "101", session_instructor_id: "i", level: "Level 1" }),
            expect.objectContaining({ code: "102", session_instructor_id: "free" }),
            expect.objectContaining({ code: "103", session_instructor_id: "free" }),
        ], 0, 7);
        expect(mocks.csvLessons).not.toHaveBeenCalled();
    });

    it.each([true, false])("requires confirmation before removing absent classes (accept = %s)", async accept => {
        const confirm = vi.spyOn(window, "confirm").mockReturnValue(accept);
        const retained = { ...sessions[1].classes[0], code: "00102", pool_id: "pool", session_instructor_id: "linked" };
        mocks.current.mockResolvedValue({
            session: sessions[1], access: { mode: "responsible" },
            instructors: [], classes: [retained, ...sessions[0].classes],
        });
        mocks.saveCsvSchedule.mockResolvedValue({ classes: [retained], slot_ids: [], revision: 2 });
        start();
        await waitFor(() => expect(confirm).toHaveBeenCalledWith(expect.stringContaining("101")));
        if (accept) {
            await waitFor(() => expect(mocks.onImported).toHaveBeenCalledOnce());
            expect(mocks.saveCsvSchedule).toHaveBeenCalledExactlyOnceWith("102", [
                expect.objectContaining({ code: "00102", pool_id: "pool", session_instructor_id: "linked" }),
            ], 0, 1);
            expect(mocks.csvLessons).not.toHaveBeenCalled();
        } else {
            expect(await screen.findByText(/import cancelled/i)).toBeInTheDocument();
            expect(mocks.saveCsvSchedule).not.toHaveBeenCalled();
            expect(mocks.register).not.toHaveBeenCalled();
            expect(mocks.workspace.putRoster).not.toHaveBeenCalled();
        }
    });

    it("loads supervisor coverage privately without changing lessons, hashes or registrations", async () => {
        const session = sessions[1];
        mocks.current.mockResolvedValue({
            session, access: { mode: "covering", supervisorWindowEnd: new Date(Date.now() + 60000).toISOString() },
            classes: [
                { ...session.classes[0], supervisor_covered: true },
                { ...session.classes[0], id: "neighbor", code: "999", supervisor_covered: false },
            ], instructors: [],
        });
        mocks.matchKeys.mockResolvedValue({ classes: [{ class_id: "class-102", revision: null, enrolment_ids: [null] }] });
        start(csv + "\n999,Sa,09:00 - 09:30,2026-10-03 to 2026-10-24,1,Unassigned,Pool");
        await waitFor(() => expect(mocks.onImported).toHaveBeenCalledOnce());
        expect(mocks.matchKeys).toHaveBeenCalledWith("102", [{ class_id: "class-102", match_keys: ["key"] }]);
        expect(mocks.registerWorkspaceClass).toHaveBeenCalledWith("102", "class-102");
        expect(mocks.register).not.toHaveBeenCalled();
        expect(mocks.csvLessons).not.toHaveBeenCalled();
    });

    it("declines pure oversight before any instructor lookup or writes", async () => {
        mocks.current.mockResolvedValue({ session: sessions[1], access: { mode: "oversight" }, classes: [], instructors: [] });
        start();
        expect(await screen.findByText(/check your access/i)).toBeInTheDocument();
        expect(mocks.assigned).not.toHaveBeenCalled();
        expect(mocks.csvLessons).not.toHaveBeenCalled();
        expect(mocks.register).not.toHaveBeenCalled();
    });

    it("cannot elevate a targeted instructor request after a role change", async () => {
        expectedRole = "Instructor";
        start();
        expect(await screen.findByText(/role changed/i)).toBeInTheDocument();
        expect(mocks.csvLessons).not.toHaveBeenCalled();
        expect(mocks.register).not.toHaveBeenCalled();
    });

    it.each(["linked", "oversight", "responsible"])("confirms an alias on another device with %s access", async mode => {
        const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
        const session = { ...sessions[1], program_id: "00000000-0000-0000-0000-000000005001", centre_name: "Paul Palleschi Recreation Centre" };
        mocks.match.mockResolvedValue({ sessions: [session], centres: [] });
        mocks.current.mockResolvedValue({
            session: { ...session, centre_name: undefined }, access: { mode, linked: mode !== "responsible" },
            classes: session.classes, instructors: [],
        });
        mocks.assigned.mockResolvedValue({ classes: [{ ...session.classes[0], session_id: session.id }] });
        mocks.matchKeys.mockResolvedValue({ classes: [{ class_id: "class-102", revision: null, enrolment_ids: [null] }] });
        start(csv.replace("Second,Pool", "Second,PPRC"));
        await waitFor(() => expect(mocks.onImported).toHaveBeenCalledOnce());
        expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/PPRC.*Paul Palleschi/));
        expect(mocks.create).not.toHaveBeenCalled();
        if (mode !== "responsible") {
            expect(mocks.matchKeys).toHaveBeenCalledWith("102", [{ class_id: "class-102", match_keys: ["key"] }]);
            expect(mocks.register).not.toHaveBeenCalled();
            expect(mocks.csvLessons).not.toHaveBeenCalled();
        } else {
            expect(mocks.register).toHaveBeenCalledWith("102", expect.any(Array), 1, expect.objectContaining({ repair_lessons: true }));
        }
    });

    it("does not offer new sessions before email confirmation", async () => {
        mocks.auth.capabilities = { accountId: "user-a", emailConfirmed: false, designations: [] };
        mocks.match.mockResolvedValue({ sessions: [], centres: [{ id: "c", name: "Pool" }] });
        start(newCsv, false);
        expect(await screen.findByText(/confirm your email/i)).toBeInTheDocument();
        expect(mocks.create).not.toHaveBeenCalled();
    });

    it("checks account access before creating a session", async () => {
        mocks.match.mockResolvedValue({ sessions: [], centres: [{ id: "c", name: "Pool" }] });
        mocks.workspace.unlock.mockRejectedValueOnce(new Error("locked"));
        start(newCsv, false);
        fireEvent.click(await screen.findByText(/^import /));
        expect(await screen.findByText(/couldn’t verify your account/i)).toBeInTheDocument();
        expect(mocks.create).not.toHaveBeenCalled();
        expect(mocks.register).not.toHaveBeenCalled();
    });

    it("rejects duplicate booked identities before a removal or registration", async () => {
        const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
        mocks.current.mockResolvedValue({
            session: sessions[1], access: { mode: "responsible" },
            classes: sessions.flatMap(s => s.classes), instructors: [],
        });
        start(csv.replace("1,Second", "2,Second") + "\n102,Sa,09:00 - 09:30,2026-10-03 to 2026-10-24,2,SECOND,Pool");
        expect(await screen.findByText(/duplicate attendee/i)).toBeInTheDocument();
        expect(confirm).not.toHaveBeenCalled();
        expect(mocks.saveCsvSchedule).not.toHaveBeenCalled();
        expect(mocks.register).not.toHaveBeenCalled();
    });

    // Swimmers with the same name and different phone numbers match separately.
    // The two spellings of the repeated waitlist entry normalize to one key.
    function largeClass(booked: number, repeats = 0, code = "102") {
        const row = (name: string, phone: string, status: string) =>
            `${code},Level 2,Sa,09:00 - 09:30,2026-10-03 to 2026-10-24,${booked},${name},${phone},${status},Pool`;
        return [
            "EventID,ServiceName,Day,Time,Schedule,Booked,Name,Phone,Status,Facility",
            ...Array.from({ length: booked }, (_, i) => row("Alex Bell", String(1000 + i), "Booked")),
            row("Sam Lake", "5550100", "Waiting"),
            ...Array.from({ length: repeats }, (_, i) => i % 2
                ? row("Jo Lee", "5550101", "Waiting") : row('"Lee, Jo"', "555-0101", "Waiting")),
        ].join("\n");
    }

    it.each([true, false])("rejects impossible class sizes before writing any data (new session = %s)", async create => {
        if (create) mocks.match.mockResolvedValue({ sessions: [], centres: [] });
        for (const [text, message] of [
            [largeClass(300), /Class 102.*300 enrolments/],
            [largeClass(299, 201), /Class 102.*500 attendee rows/],
        ] as const) {
            const view = start(text, !create);
            if (create) fireEvent.click(await screen.findByText(/^import /));
            expect(await screen.findByText(message)).toBeVisible();
            view.unmount();
        }
        if (create) expect(mocks.workspace.unlock).not.toHaveBeenCalled();
        for (const write of [mocks.create, mocks.saveCsvSchedule, mocks.csvLessons, mocks.register,
            mocks.workspace.putRoster]) {
            expect(write).not.toHaveBeenCalled();
        }
    });

    it("accepts 500 rows with 300 unambiguous enrolments, leaving repeated waitlist entries for review", async () => {
        const session = sessions[1];
        mocks.match.mockResolvedValue({ sessions: [], centres: [] });
        mocks.create.mockResolvedValue({ session, access: { mode: "responsible" }, classes: [], instructors: [] });
        mocks.saveCsvSchedule.mockResolvedValue({ classes: session.classes, slot_ids: ["i"], revision: 3 });
        mocks.deriveKey.mockImplementation(deriveStudentMatchKey);
        mocks.register.mockResolvedValue({ revisions: {}, classes: [{
            class_id: "class-102", revision: 1,
            enrolment_ids: Array.from({ length: 500 }, (_, i) => i < 300 ? "id-" + i : null),
        }] });
        start(largeClass(299, 200), false);
        fireEvent.click(await screen.findByText(/^import /));
        await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/setup"));
        expect(mocks.create).toHaveBeenCalledOnce();
        expect(mocks.saveCsvSchedule).toHaveBeenCalledOnce();
        expect(mocks.register.mock.calls[0][1][0].match_keys).toHaveLength(500);
        expect(mocks.register.mock.calls[0][3].booked_indices[0]).toHaveLength(299);
        expect(mocks.workspace.putRoster.mock.calls[0][1].reviewItems[0].candidateNames).toHaveLength(200);
    });

    it.each([500, 501])("checks the row limit only on assigned classes in private imports (%i rows)", async count => {
        const session = sessions[1];
        const cls = session.classes[0];
        mocks.current.mockResolvedValue({
            session, access: { mode: "linked" }, instructors: [],
            classes: [{ ...cls, assigned: true }, { ...cls, code: "999", id: "other", assigned: false }],
        });
        mocks.deriveKey.mockImplementation(deriveStudentMatchKey);
        mocks.matchKeys.mockResolvedValue({ classes: [{
            class_id: cls.id, revision: null, enrolment_ids: Array(count).fill(null),
        }] });
        const own = largeClass(count - 1).replace(",1001,Booked", ",1000,Booked");
        const unassigned = largeClass(500, 0, "999").split("\n").slice(1);
        start([own, ...unassigned].join("\n"));
        if (count === 500) {
            await waitFor(() => expect(mocks.onImported).toHaveBeenCalledOnce());
            expect(mocks.matchKeys.mock.calls[0][1]).toHaveLength(1);
            expect(mocks.matchKeys.mock.calls[0][1][0].match_keys).toHaveLength(500);
            expect(mocks.workspace.putRoster.mock.calls[0][1].students).toHaveLength(500);
        } else {
            expect(await screen.findByText(/Class 102.*500 attendee rows/)).toBeVisible();
            expect(mocks.matchKeys).not.toHaveBeenCalled();
            expect(mocks.workspace.putRoster).not.toHaveBeenCalled();
        }
        expect(mocks.saveCsvSchedule).not.toHaveBeenCalled();
        expect(mocks.register).not.toHaveBeenCalled();
    });

    it.each(["hours", "dates", "class times"])("rejects incompatible %s before replacing classes", async change => {
        if (change === "class times") {
            const cls = { ...sessions[1].classes[0], start_time: "09:10" };
            mocks.current.mockResolvedValue({ session: sessions[1], access: { mode: "responsible" }, classes: [cls], instructors: [] });
        }
        start(change === "dates" ? csv.replace("10-24", "10-31") :
            change === "hours" ? csv.replace("09:30,2026-10", "10:00,2026-10") : csv);
        expect(await screen.findByText(/hours|dates or weekday|existing lesson times/i)).toBeInTheDocument();
        expect(mocks.update).not.toHaveBeenCalled();
        expect(mocks.saveCsvSchedule).not.toHaveBeenCalled();
        expect(mocks.csvLessons).not.toHaveBeenCalled();
        expect(mocks.register).not.toHaveBeenCalled();
    });

    it.each(["registration", "connection loss", "local save"])("invalidates readiness on a partial %s and supports a fresh retry", async step => {
        const classes = [...sessions[1].classes, { ...sessions[1].classes[0], code: "999", id: "other" }];
        mocks.current.mockResolvedValue({ session: sessions[1], access: { mode: "responsible" }, classes, instructors: [] });
        const listener = vi.fn();
        const off = onRosterImportChanged(listener);
        if (step === "registration") mocks.register.mockRejectedValueOnce({ status: 409 });
        else if (step === "connection loss") {
            vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new TypeError("Load failed"));
            mocks.register.mockImplementationOnce(() => request("/test", { method: "PUT" }));
        } else mocks.workspace.putRoster.mockRejectedValueOnce(new Error("unavailable"));
        const text = csv + "\n999,Sa,09:00 - 09:30,2026-10-03 to 2026-10-24,1,Other,Pool";
        const view = start(text);
        const warning = await screen.findByText(/already be saved/i);
        if (step === "connection loss") {
            expect(warning).toHaveTextContent("check the session and roster on Home");
            expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
            expect(mocks.register).toHaveBeenCalledOnce();
        }
        if (step !== "local save") expect(mocks.workspace.putRoster).not.toHaveBeenCalled();
        expect(listener).toHaveBeenCalledWith("102");
        off();
        const workspace = {
            isLocked: false, listRosterHandles: async () => [{ workId: "102" }],
            loadRoster: async () => ({ sessionId: "102", students: [] }),
        };
        expect(await loadRostersFromWorkspace({ sessionId: "102", workspace: workspace as never })).toBeNull();
        expect(mocks.onImported).not.toHaveBeenCalled();
        view.unmount();
        start(text);
        await waitFor(() => expect(mocks.onImported).toHaveBeenCalledOnce());
        expect(mocks.register.mock.calls.map(call => call[3].repair_lessons)).toEqual([true, true]);
        expect(mocks.csvLessons).not.toHaveBeenCalled();
        expect(await loadRostersFromWorkspace({ sessionId: "102", workspace: workspace as never })).not.toBeNull();
    });

    it("stops a stale selection before changing the roster", async () => {
        mocks.match.mockResolvedValue({ sessions: [{ ...sessions[1], revision: 0 }], centres: [] });
        start();
        expect(await screen.findByText(/session changed/i)).toBeInTheDocument();
        expect(mocks.register).not.toHaveBeenCalled();
        expect(mocks.workspace.putRoster).not.toHaveBeenCalled();
    });

    it("rejects a targeted tie without writing or creating a session", async () => {
        mocks.match.mockResolvedValue({ sessions: [...sessions, { ...sessions[1], id: "tie" }], centres: [] });
        start();
        expect(await screen.findByText(/multiple sessions/i)).toBeInTheDocument();
        expect(mocks.createSession).not.toHaveBeenCalled();
        expect(mocks.register).not.toHaveBeenCalled();
        expect(mocks.workspace.putRoster).not.toHaveBeenCalled();
    });

    it("rejects truncated targeted uploads before registration", async () => {
        start(csv.replace("1,Second", "2,Second"));
        expect(await screen.findByText(/booked total/i)).toBeInTheDocument();
        expect(mocks.register).not.toHaveBeenCalled();
        expect(mocks.workspace.putRoster).not.toHaveBeenCalled();
    });

    it.each(["deriveKey", "batch save", "untargeted batch save"] as const)("cancels on user switch during %s", async stage => {
        let finish!: () => void;
        const pending = stage === "deriveKey" ? mocks.deriveKey : mocks.register;
        pending.mockImplementationOnce(() => new Promise<string>(resolve => { finish = () => resolve("key"); }));
        const targeted = stage !== "untargeted batch save";
        const view = start(csv, targeted);
        if (!targeted) fireEvent.click((await screen.findAllByText(/^import /))[0]);
        await waitFor(() => expect(pending).toHaveBeenCalledOnce());
        mocks.auth.user = { id: "user-b" };
        view.rerender(tree());
        await act(async () => { finish(); });
        if (stage === "deriveKey") expect(mocks.register).not.toHaveBeenCalled();
        expect(mocks.workspace.unlock).toHaveBeenCalledOnce();
        expect(mocks.workspace.putRoster).not.toHaveBeenCalled();
        expect(mocks.showAppNotice).not.toHaveBeenCalled();
        expect(mocks.onImported).not.toHaveBeenCalled();
        expect(mocks.navigate).not.toHaveBeenCalled();
    });
});
