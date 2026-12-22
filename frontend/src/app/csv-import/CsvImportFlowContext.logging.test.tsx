import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getStudentsForDay } from "../../lib/storage/storage";
import { setStorageScope } from "../../lib/storage/storageScope";
import { loadSessions } from "../../lib/storage/sessionStorage";
import type { ClassRoster, CsvSessionCandidate } from "../../types/app";
import { CsvImportFlowProvider } from "./CsvImportFlowContext";

const NAME = "ZZMARKER-NAME-71";
const PHONE = "555-0199-MARK";
const EMAIL = "zzmarker-mail-71@example.invalid";
const FILE = "ZZMARKER-roster-file.csv";
const ERR = "ZZMARKER-ERROR-71";
const MARKERS = [NAME, PHONE, EMAIL, FILE, ERR, "ZZMARKER"];

const mocks = vi.hoisted(() => ({
    navigate: vi.fn(),
    fetchCsvAnalyze: vi.fn(),
    createSession: vi.fn(),
    fetchSchematic: vi.fn(),
    trackUploadedRosters: vi.fn(),
    syncReportCardsForDay: vi.fn(),
    showAppNotice: vi.fn(),
    auth: { accountType: null as string | null, isGuest: true, user: null as null | { id: string } },
}));

vi.mock("react-router-dom", () => ({ useNavigate: () => mocks.navigate, useLocation: () => ({ key: "home" }) }));
vi.mock("../providers/AuthContext", () => ({ useAuth: () => mocks.auth }));
vi.mock("../providers/DayContext", () => ({ useDay: () => ({ setSelectedDay: vi.fn() }) }));
vi.mock("../hooks/useCurrentTeam", () => ({ useCurrentTeam: () => ({ currentTeamId: "" }) }));
vi.mock("../hooks/useCurrentTerm", () => ({ useCurrentTerm: () => ({ currentTerm: null }) }));
vi.mock("../../lib/serverApi", () => ({
    fetchCsvAnalyze: mocks.fetchCsvAnalyze,
    createSession: mocks.createSession,
    fetchSchematic: mocks.fetchSchematic,
}));
vi.mock("../../lib/api/rosters/rosterPrintUpdates", () => ({ trackUploadedRosters: mocks.trackUploadedRosters }));
vi.mock("../../lib/browser/appNotice", () => ({ showAppNotice: mocks.showAppNotice }));
vi.mock("../../lib/api/results/reportCardSync", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../lib/api/results/reportCardSync")>()),
    syncReportCardsForDay: mocks.syncReportCardsForDay,
}));
vi.mock("./CsvSessionImportModal", () => ({
    default: (props: {
        candidates: CsvSessionCandidate[];
        error: string;
        onSelectCandidate: (candidate: CsvSessionCandidate) => void;
    }) => (
        <div>
            {props.candidates.map((c) => (
                <button key={c.sessionKey} type="button" onClick={() => props.onSelectCandidate(c)}>
                    import {c.sessionKey}
                </button>
            ))}
            <p role="status">{props.error}</p>
        </div>
    ),
}));

const session = {
    id: "session-thu",
    team_id: null,
    created_by: "someone",
    session_day: "Th",
    session_season: "Fall",
    session_year: 2026,
    start_date: "2026-09-17",
    end_date: "2026-12-10",
    location: "Lakeside Demo Pool",
    source_locations: [],
    session_start_time24: "15:30",
    session_end_time24: "16:00",
    instructors: [],
};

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
    matchedSession: { id: "session-thu", label: "Thursday Fall 2026", ownedByUser: true, session },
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
    students: [{ name: NAME, phone: PHONE, email: EMAIL, instructor: "", level: "" } as ClassRoster["students"][number]],
};

function analyze(rosters: ClassRoster[], matchedSession = true) {
    const c = matchedSession ? candidate : { ...candidate, matchedSession: null };
    return {
        success: true,
        warnings: [],
        rosters,
        totalStudents: rosters.length,
        extracted: {
            totalSessions: 1,
            totalClasses: 1,
            sessions: [],
            classesBySession: {
                "thu-src": [{ courseCode: "98001", location: NAME, startTime24: "15:30", endTime24: "16:00" }],
            },
        },
        candidates: [c],
        rostersByCandidateKey: { thu: rosters },
    };
}

async function uploadAndSelect() {
    const { container } = render(
        <CsvImportFlowProvider>
            <span />
        </CsvImportFlowProvider>,
    );
    fireEvent.change(container.querySelector("input[type=file]") as HTMLInputElement, {
        target: { files: [{ name: FILE, text: async () => [
            "EventID,Day,Time,Schedule,Booked,Name,Facility,Phone,Email",
            `98001,Th,15:30 - 16:00,2026-09-17 to 2026-12-10,1,${NAME},Lakeside Demo Pool,${PHONE},${EMAIL}`,
        ].join("\n") }] },
    });
    return container;
}

const spies = () => (["log", "info", "debug", "warn", "error"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));

function serialise(value: unknown, seen = new WeakSet<object>()): string {
    if (typeof value === "string") return value;
    if (value instanceof Error) return `${value.name}:${value.message}:${value.stack ?? ""}:${serialise((value as { cause?: unknown }).cause, seen)}`;
    if (value && typeof value === "object") {
        if (seen.has(value)) return "";
        seen.add(value);
        return Object.entries(value).map(([k, v]) => `${k}=${serialise(v, seen)}`).join("|");
    }
    return String(value);
}

function expectNoMarkers(consoleSpies: ReturnType<typeof spies>) {
    const output = consoleSpies.flatMap((s) => s.mock.calls.map((args) => args.map((a) => serialise(a)).join(" "))).join("\n");
    for (const marker of MARKERS) expect(output).not.toContain(marker);
}

beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    setStorageScope("guest");
    mocks.auth.accountType = null;
    mocks.auth.isGuest = true;
    mocks.auth.user = null;
    mocks.trackUploadedRosters.mockResolvedValue(undefined);
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("unexpected network call"))));
});

afterEach(() => vi.restoreAllMocks());

it("logs no filename or student detail on a successful guest import, and still loads the class", async () => {
    const consoleSpies = spies();
    await uploadAndSelect();
    fireEvent.click(await screen.findByRole("button", { name: /^import / }));

    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/manage-sessions"));
    const sessions = loadSessions();
    expect(sessions).toHaveLength(1);
    expect(sessions[0].rosterFileName).toBe(FILE);
    const students = getStudentsForDay("Th", sessions[0].id);
    expect(students.map((s) => s.name)).toEqual([NAME]);
    expect(mocks.createSession).not.toHaveBeenCalled();
    expectNoMarkers(consoleSpies);
});

it("logs nothing sensitive for a signed-in import, and keeps the same notice when the Schematic cannot load", async () => {
    const consoleSpies = spies();
    mocks.auth.accountType = "part_time";
    mocks.auth.isGuest = false;
    mocks.auth.user = { id: "user-1" };
    mocks.fetchCsvAnalyze.mockResolvedValue(analyze([roster]));
    mocks.fetchSchematic.mockRejectedValue(new Error(`schematic failed for ${NAME} ${PHONE} ${FILE} ${ERR}`));
    await uploadAndSelect();
    fireEvent.click(await screen.findByRole("button", { name: "import thu" }));

    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/manage-sessions"));
    expect(mocks.trackUploadedRosters).toHaveBeenCalledTimes(1);
    expect(getStudentsForDay("Th", "session-thu").map((s) => s.name)).toEqual([NAME]);
    expect(mocks.showAppNotice).toHaveBeenCalledWith(
        "Roster uploaded. Report card totals were not updated because the saved Schematic could not be loaded.",
        "info",
    );
    expect(mocks.syncReportCardsForDay).not.toHaveBeenCalled();
    expectNoMarkers(consoleSpies);
});

it("logs nothing sensitive when the report card totals update fails, and keeps the same notice", async () => {
    const consoleSpies = spies();
    mocks.auth.accountType = "part_time";
    mocks.auth.isGuest = false;
    mocks.auth.user = { id: "user-1" };
    mocks.fetchCsvAnalyze.mockResolvedValue(analyze([roster]));
    mocks.fetchSchematic.mockResolvedValue({
        schematic: { data: { codes: ["98001"], instructors: ["Jordan"] } },
    });
    mocks.syncReportCardsForDay.mockRejectedValue(
        Object.assign(new Error(`totals failed for ${NAME} ${PHONE} ${ERR}`), { payload: { name: NAME } }),
    );
    await uploadAndSelect();
    fireEvent.click(await screen.findByRole("button", { name: "import thu" }));

    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/manage-sessions"));
    expect(getStudentsForDay("Th", "session-thu").map((s) => s.name)).toEqual([NAME]);
    expect(mocks.showAppNotice).toHaveBeenCalledWith("Roster uploaded. Report card totals were not updated.", "info");
    expectNoMarkers(consoleSpies);
});

it("logs nothing sensitive when the analysis is rejected, and shows the same error", async () => {
    const consoleSpies = spies();
    mocks.auth.isGuest = false;
    mocks.auth.accountType = "part_time";
    mocks.auth.user = { id: "user-1" };
    mocks.fetchCsvAnalyze.mockRejectedValue(new Error(`bad file ${FILE} ${NAME} ${ERR}`));
    await uploadAndSelect();

    expect(await screen.findByRole("status")).toHaveTextContent(`bad file ${FILE}`);
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(loadSessions()).toHaveLength(0);
    expectNoMarkers(consoleSpies);
});

it("logs nothing sensitive when an invalid import has no roster, and creates nothing", async () => {
    const consoleSpies = spies();
    mocks.auth.isGuest = false;
    mocks.auth.accountType = "part_time";
    mocks.auth.user = { id: "user-1" };
    mocks.fetchCsvAnalyze.mockResolvedValue(analyze([], false));
    await uploadAndSelect();
    fireEvent.click(await screen.findByRole("button", { name: "import thu" }));

    expect(await screen.findByRole("status")).toHaveTextContent("No roster data");
    expect(loadSessions()).toHaveLength(0);
    expect(mocks.navigate).not.toHaveBeenCalled();
    expectNoMarkers(consoleSpies);
});
