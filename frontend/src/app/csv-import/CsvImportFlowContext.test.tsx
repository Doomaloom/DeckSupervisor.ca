import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { applyLocalInstructorsToRosters } from "../../shared/rosters/rosterProcessing";
import { loadSessions } from "../../lib/storage/sessionStorage";
import { getStudentsForDay, setInstructorsForDay } from "../../lib/storage/storage";
import { setStorageScope } from "../../lib/storage/storageScope";
import type { ClassRoster, CsvSessionCandidate } from "../../types/app";
import { CsvImportFlowProvider, useCsvImportFlow } from "./CsvImportFlowContext";

const mocks = vi.hoisted(() => ({
    navigate: vi.fn(),
    fetchCsvAnalyze: vi.fn(),
    createSession: vi.fn(),
    trackUploadedRosters: vi.fn(),
}));

vi.mock("react-router-dom", () => ({ useNavigate: () => mocks.navigate }));
vi.mock("../providers/AuthContext", () => ({
    useAuth: () => ({ accountType: null, isGuest: true, user: null }),
}));
vi.mock("../providers/DayContext", () => ({ useDay: () => ({ setSelectedDay: vi.fn() }) }));
vi.mock("../hooks/useCurrentTeam", () => ({ useCurrentTeam: () => ({ currentTeamId: "" }) }));
vi.mock("../hooks/useCurrentTerm", () => ({ useCurrentTerm: () => ({ currentTerm: null }) }));
vi.mock("../../lib/serverApi", () => ({
    fetchCsvAnalyze: mocks.fetchCsvAnalyze,
    createSession: mocks.createSession,
    fetchSchematic: vi.fn(),
}));
vi.mock("../../lib/api/rosters/rosterPrintUpdates", () => ({
    trackUploadedRosters: mocks.trackUploadedRosters,
}));
vi.mock("./CsvSessionImportModal", () => ({
    default: (props: {
        candidates: CsvSessionCandidate[];
        error: string;
        onSelectCandidate: (candidate: CsvSessionCandidate) => void;
    }) => (
        <div>
            {props.candidates.map((candidate) => (
                <button
                    key={candidate.sessionKey}
                    type="button"
                    onClick={() => props.onSelectCandidate(candidate)}
                >
                    import {candidate.sessionKey}
                </button>
            ))}
            <p role="status">{props.error}</p>
        </div>
    ),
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
    studentCount: 2,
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
    students: [
        { name: "Avery Test", phone: "", instructor: "", level: "" },
        { name: "Blair Test", phone: "", instructor: "", level: "" },
    ],
};

function analyzeResponse(rosters: ClassRoster[]) {
    return {
        success: true,
        warnings: [],
        rosters,
        totalStudents: 2,
        extracted: { totalSessions: 1, totalClasses: 1, sessions: [], classesBySession: {} },
        candidates: [candidate],
        rostersByCandidateKey: { thu: rosters },
    };
}

async function uploadAndSelect() {
    const { container } = render(
        <CsvImportFlowProvider>
            <span />
        </CsvImportFlowProvider>,
    );
    const input = container.querySelector("input[type=file]") as HTMLInputElement;
    fireEvent.change(input, {
        target: { files: [new File(["csv"], "roster.csv", { type: "text/csv" })] },
    });
    fireEvent.click(await screen.findByRole("button", { name: "import thu" }));
}

beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    setStorageScope("guest");
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("unexpected network call"))));
});

// Triage W4: guest import used /api/process-csv, which the backend no longer serves.
it("imports a signed-out roster from the analyzed CSV without another request", async () => {
    mocks.fetchCsvAnalyze.mockResolvedValue(analyzeResponse([roster]));
    setInstructorsForDay("Th", { names: ["Jordan"], codes: ["098001"] });

    await uploadAndSelect();

    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/manage-sessions"));
    expect(fetch).not.toHaveBeenCalled();
    expect(mocks.trackUploadedRosters).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
    const sessions = loadSessions();
    expect(sessions).toHaveLength(1);
    expect(getStudentsForDay("Th", sessions[0].id).map((s) => [s.name, s.instructor])).toEqual([
        ["Avery Test", "Jordan"],
        ["Blair Test", "Jordan"],
    ]);
    expect(JSON.stringify(window.sessionStorage)).not.toMatch(/Avery Test|Blair Test|csvImportDatasetsBySession|studentsBySession/);
    setStorageScope("another-account");
    setStorageScope("guest");
    expect(loadSessions()).toEqual([]);
    expect(getStudentsForDay("Th", sessions[0].id)).toEqual([]);
});

it("does not create a guest session when the selected candidate has no roster", async () => {
    mocks.fetchCsvAnalyze.mockResolvedValue(analyzeResponse([]));

    await uploadAndSelect();

    expect(await screen.findByRole("status")).toHaveTextContent("No roster data");
    expect(loadSessions()).toHaveLength(0);
    expect(mocks.navigate).not.toHaveBeenCalled();
});

// Instructor view: the upload goes straight into the session on screen.
const matched = (id: string): CsvSessionCandidate => ({
    ...candidate,
    matchedSession: {
        id,
        label: "Thursday Fall 2026",
        ownedByUser: false,
        session: {
            id,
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
        },
    },
});

async function uploadInto(sessionId: string, onImported: () => void) {
    function Start() {
        const { requestCsvFile } = useCsvImportFlow();
        return (
            <button
                type="button"
                onClick={() => requestCsvFile({ sessionId, label: "Thursday Fall 2026", onImported })}
            >
                start
            </button>
        );
    }
    const { container } = render(
        <CsvImportFlowProvider>
            <Start />
        </CsvImportFlowProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "start" }));
    fireEvent.change(container.querySelector("input[type=file]") as HTMLInputElement, {
        target: { files: [new File(["csv"], "roster.csv", { type: "text/csv" })] },
    });
}

it("loads the roster straight into the given session without asking or leaving the page", async () => {
    mocks.fetchCsvAnalyze.mockResolvedValue({
        ...analyzeResponse([roster]),
        candidates: [{ ...candidate, sessionKey: "other" }, matched("session-thu")],
    });
    const onImported = vi.fn();

    await uploadInto("session-thu", onImported);

    await waitFor(() => expect(onImported).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("button", { name: /^import / })).not.toBeInTheDocument();
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
    expect(loadSessions()).toHaveLength(0);
    expect(getStudentsForDay("Th", "session-thu").map((s) => s.name)).toEqual(["Avery Test", "Blair Test"]);
});

it("refuses a CSV that does not contain the given session, without offering other sessions", async () => {
    mocks.fetchCsvAnalyze.mockResolvedValue({
        ...analyzeResponse([roster]),
        candidates: [candidate, matched("another-session")],
    });
    const onImported = vi.fn();

    await uploadInto("session-thu", onImported);

    expect(await screen.findByRole("status")).toHaveTextContent("This CSV has no roster for Thursday Fall 2026");
    expect(screen.queryByRole("button", { name: /^import / })).not.toBeInTheDocument();
    expect(onImported).not.toHaveBeenCalled();
    expect(getStudentsForDay("Th", "session-thu")).toHaveLength(0);
});

it("maps local instructors by class code, ignoring leading zeros", () => {
    const [mapped] = applyLocalInstructorsToRosters([{ ...roster, code: "0098001" }], [
        { name: " Sam ", codes: "98001, 98002" },
        { name: "", codes: "98003" },
    ]);
    expect(mapped.instructor).toBe("Sam");
    expect(mapped.students.every((student) => student.instructor === "Sam")).toBe(true);
    expect(applyLocalInstructorsToRosters([roster], [])[0]).toBe(roster);
});
