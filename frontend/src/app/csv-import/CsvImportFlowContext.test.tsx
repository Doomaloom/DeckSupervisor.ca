import { request } from "../../lib/http/request";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { applyLocalInstructorsToRosters } from "../../shared/rosters/rosterProcessing";
import { loadSessions } from "../../lib/storage/sessionStorage";
import { getStudentsForDay, setInstructorsForDay } from "../../lib/storage/storage";
import { setStorageScope } from "../../lib/storage/storageScope";
import type { ClassRoster, CsvSessionCandidate } from "../../types/app";
import { CsvImportFlowProvider, useCsvImportFlow } from "./CsvImportFlowContext";

const mocks = vi.hoisted(() => ({
    isGuest: true,
    modern: false,
    match: vi.fn(),
    create: vi.fn(),
    navigate: vi.fn(),
    fetchCsvAnalyze: vi.fn(),
    createSession: vi.fn(),
    trackUploadedRosters: vi.fn(),
}));

vi.mock("react-router-dom", () => ({ useNavigate: () => mocks.navigate, useLocation: () => ({ key: "home" }) }));
vi.mock("../providers/AuthContext", () => ({
    useAuth: () => ({
        accountType: mocks.isGuest ? null : "part_time",
        isGuest: mocks.isGuest,
        capabilities: mocks.modern ? { accountId: "user", emailConfirmed: true } : undefined,
        user: mocks.isGuest ? null : { id: "user" },
    }),
}));
vi.mock("../providers/DayContext", () => ({ useDay: () => ({ setSelectedDay: vi.fn() }) }));
vi.mock("../hooks/useCurrentTeam", () => ({ useCurrentTeam: () => ({ currentTeamId: "" }) }));
vi.mock("../hooks/useCurrentTerm", () => ({ useCurrentTerm: () => ({ currentTerm: null }) }));
vi.mock("../../lib/serverApi", () => ({
    sessionMatchApi: { options: mocks.match },
    sessionsApi: { mine: async () => ({ sessions: [], centres: [] }), create: mocks.create },
    fetchCsvAnalyze: mocks.fetchCsvAnalyze,
    createSession: mocks.createSession,
    fetchSchematic: vi.fn(),
}));
vi.mock("../../lib/api/rosters/rosterPrintUpdates", () => ({
    trackUploadedRosters: mocks.trackUploadedRosters,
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

function upload(text: string) {
    const { container } = render(
        <CsvImportFlowProvider>
            <span />
        </CsvImportFlowProvider>,
    );
    const input = container.querySelector("input[type=file]") as HTMLInputElement;
    fireEvent.change(input, {
        target: { files: [{ name: "roster.csv", text: async () => text }] },
    });
}

function uploadRoster() {
    upload([
        "EventID,Day,Time,Schedule,Booked,Name,Facility",
        "98001,Th,15:30 - 16:00,2026-09-17 to 2026-12-10,2,Avery Test,Lakeside Demo Pool",
        "98001,Th,15:30 - 16:00,2026-09-17 to 2026-12-10,2,Blair Test,Lakeside Demo Pool",
    ].join("\n"));
}

async function uploadAndSelect() {
    uploadRoster();
    fireEvent.click(await screen.findByRole("button", { name: /^Create new session / }));
}

beforeEach(() => {
    vi.clearAllMocks();
    mocks.isGuest = true;
    mocks.modern = false;
    window.sessionStorage.clear();
    setStorageScope("guest");
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("unexpected network call"))));
});

it("distinguishes an unreadable phone file from a lost server connection", async () => {
    mocks.isGuest = false;
    mocks.modern = true;
    const { container } = render(<CsvImportFlowProvider><span /></CsvImportFlowProvider>);
    fireEvent.change(container.querySelector("input[type=file]")!, {
        target: { files: [{ name: "sample.csv", text: vi.fn().mockRejectedValue(new TypeError("Load failed")) }] },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Download it to your device");
    expect(mocks.match).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
});

it("rejects an empty guest file locally without falling back to remote analysis", async () => {
    upload("");
    expect(await screen.findByRole("alert")).toHaveTextContent("This file is empty");
    expect(mocks.fetchCsvAnalyze).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(loadSessions()).toHaveLength(0);
});

it("rejects a guest roster with fewer named swimmers than bookings before creating a session", async () => {
    upload([
        "EventID,Day,Time,Schedule,Booked,Name,Facility",
        "98001,Th,15:30 - 16:00,2026-09-17 to 2026-12-10,2,Avery Test,Lakeside Demo Pool",
    ].join("\n"));
    fireEvent.click(await screen.findByRole("button", { name: /^Create new session / }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/booked total.*does not match/i);
    expect(loadSessions()).toHaveLength(0);
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(mocks.fetchCsvAnalyze).not.toHaveBeenCalled();
    expect(mocks.trackUploadedRosters).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
});

it("imports a signed-out roster locally without any requests", async () => {
    setInstructorsForDay("Th", { names: ["Jordan"], codes: ["098001"] });

    await uploadAndSelect();

    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/manage-sessions"));
    expect(mocks.fetchCsvAnalyze).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(mocks.trackUploadedRosters).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
    const sessions = loadSessions();
    expect(sessions).toHaveLength(1);
    expect(sessions[0].location).toBe("Lakeside Demo Pool");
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

it("does not create a legacy session when the selected candidate has no roster", async () => {
    mocks.isGuest = false;
    mocks.fetchCsvAnalyze.mockResolvedValue(analyzeResponse([]));

    await uploadAndSelect();

    expect(await screen.findByRole("alert")).toHaveTextContent("No roster data");
    expect(mocks.createSession).not.toHaveBeenCalled();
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
    mocks.isGuest = false;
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
    expect(screen.queryByRole("button", { name: /^Create new session / })).not.toBeInTheDocument();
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

    expect(await screen.findByRole("alert")).toHaveTextContent("This CSV has no roster for Thursday Fall 2026");
    expect(screen.queryByRole("button", { name: /^Create new session / })).not.toBeInTheDocument();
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

function droppedRequest() {
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError("Load failed"));
    return request("/test");
}

it("retries a dropped session check once and lets the user retry the same file", async () => {
    mocks.isGuest = false;
    mocks.modern = true;
    mocks.match.mockImplementationOnce(droppedRequest).mockImplementationOnce(droppedRequest)
        .mockResolvedValueOnce({ sessions: [], centres: [] });
    uploadRoster();
    expect(await screen.findByRole("alert")).toHaveTextContent("No changes were made");
    expect(mocks.match).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: /^Create new session / })).toBeInTheDocument();
    expect(mocks.match).toHaveBeenCalledTimes(3);
});

it("does not replay a dropped session creation or offer an immediate retry", async () => {
    mocks.isGuest = false;
    mocks.fetchCsvAnalyze.mockResolvedValue(analyzeResponse([roster]));
    mocks.createSession.mockImplementationOnce(droppedRequest);
    await uploadAndSelect();
    expect(await screen.findByRole("alert")).toHaveTextContent(/check the session and roster on Home/);
    expect(mocks.createSession).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: /Try again|Create new session/ })).toBeNull();
});

it("recovers from a single dropped session check without user action", async () => {
    mocks.isGuest = false;
    mocks.modern = true;
    mocks.match.mockImplementationOnce(droppedRequest).mockResolvedValueOnce({ sessions: [], centres: [] });
    uploadRoster();
    expect(await screen.findByRole("button", { name: /^Create new session / })).toBeInTheDocument();
    expect(mocks.match).toHaveBeenCalledTimes(2);
});

it("can retry the last read before session creation but never replays the creation itself", async () => {
    mocks.isGuest = false;
    mocks.modern = true;
    mocks.match.mockResolvedValueOnce({ sessions: [], centres: [] })
        .mockImplementationOnce(droppedRequest).mockResolvedValueOnce({ sessions: [], centres: [] });
    mocks.create.mockImplementationOnce(droppedRequest);
    upload([
        "EventID,ServiceName,Day,Time,Schedule,Booked,Name,Facility",
        "98001,Swimmer 1,Th,15:30 - 16:00,2026-09-17 to 2026-12-10,1,Avery Test,Lakeside Demo Pool",
    ].join("\n"));
    fireEvent.click(await screen.findByRole("button", { name: /^Create new session / }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Some changes may have been saved");
    expect(mocks.match).toHaveBeenCalledTimes(3);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: /Try again|Create new session/ })).toBeNull();
});

it("aborts an in-flight schedule lookup on close without replaying it", async () => {
    mocks.isGuest = false;
    mocks.modern = true;
    let lookup: AbortSignal | undefined;
    mocks.match.mockImplementationOnce((_blocks, signal: AbortSignal) => new Promise((_, reject) => {
        lookup = signal;
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    }));
    uploadRoster();
    const close = await screen.findByRole("button", { name: "Close" });
    await waitFor(() => expect(lookup?.aborted).toBe(false));
    fireEvent.click(close);
    expect(lookup?.aborted).toBe(true);
    expect(mocks.match).toHaveBeenCalledTimes(1);
    expect(mocks.create).not.toHaveBeenCalled();
});

it("cancels a pending session retry when the dialog closes", async () => {
    mocks.isGuest = false;
    mocks.modern = true;
    mocks.match.mockImplementationOnce(droppedRequest);
    vi.useFakeTimers();
    try {
        uploadRoster();
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });
        expect(mocks.match).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByRole("button", { name: "Close" }));
        await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
        expect(mocks.match).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole("dialog")).toBeNull();
    } finally {
        vi.useRealTimers();
    }
});
