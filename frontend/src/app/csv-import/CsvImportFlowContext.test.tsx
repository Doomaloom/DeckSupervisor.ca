import { request } from "../../lib/http/request";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { applyLocalInstructorsToRosters } from "../../shared/rosters/rosterProcessing";
import { loadSessions } from "../../lib/storage/sessionStorage";
import { getStudentsForDay, setInstructorsForDay } from "../../lib/storage/storage";
import { setStorageScope } from "../../lib/storage/storageScope";
import type { ClassRoster } from "../../types/app";
import { CsvImportFlowProvider, useCsvImportFlow } from "./CsvImportFlowContext";

const mocks = vi.hoisted(() => ({
    isGuest: true,
    verified: true,
    match: vi.fn(),
    create: vi.fn(),
    navigate: vi.fn(),
}));

vi.mock("react-router-dom", () => ({ useBlocker: () => ({ state: "unblocked" }), useNavigate: () => mocks.navigate, useLocation: () => ({ key: "home" }) }));
vi.mock("../providers/AuthContext", () => ({
    useAuth: () => ({
        accountType: mocks.isGuest ? null : "part_time",
        isGuest: mocks.isGuest,
        capabilities: !mocks.isGuest && mocks.verified ? { accountId: "user", emailConfirmed: true } : undefined,
        user: mocks.isGuest ? null : { id: "user" },
    }),
}));
vi.mock("../providers/DayContext", () => ({ useDay: () => ({ setSelectedDay: vi.fn() }) }));
vi.mock("../../lib/serverApi", () => ({
    sessionMatchApi: { options: mocks.match },
    sessionsApi: { mine: async () => ({ sessions: [], centres: [] }), create: mocks.create },
}));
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

function SetupPage() {
    return useCsvImportFlow().startingSetup ?? null;
}

function upload(text: string) {
    const { container } = render(
        <CsvImportFlowProvider>
            <SetupPage />
        </CsvImportFlowProvider>,
    );
    const input = container.querySelector("input[type=file]") as HTMLInputElement;
    fireEvent.change(input, {
        target: { files: [{ name: "roster.csv", text: async () => text }] },
    });
    return input;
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
    mocks.verified = true;
    window.sessionStorage.clear();
    setStorageScope("guest");
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("unexpected network call"))));
});

it("distinguishes an unreadable phone file from a lost server connection", async () => {
    mocks.isGuest = false;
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
    expect(mocks.create).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
});

it("imports a signed-out roster locally without any requests", async () => {
    setInstructorsForDay("Th", { names: ["Jordan"], codes: ["098001"] });

    await uploadAndSelect();

    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/manage-sessions"));
    expect(fetch).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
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

it("blocks an unverified signed-in upload before reading a file or creating a session", async () => {
    mocks.isGuest = false;
    mocks.verified = false;
    uploadRoster();
    expect(await screen.findByRole("alert")).toHaveTextContent(/verify your account/i);
    expect(mocks.match).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(loadSessions()).toEqual([]);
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
    mocks.match.mockImplementationOnce(droppedRequest).mockImplementationOnce(droppedRequest)
        .mockResolvedValueOnce({ sessions: [], centres: [] });
    uploadRoster();
    expect(await screen.findByRole("alert")).toHaveTextContent("No changes were made");
    expect(mocks.match).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: /^Prepare new session / })).toBeInTheDocument();
    expect(mocks.match).toHaveBeenCalledTimes(3);
});

it("recovers from a single dropped session check without user action", async () => {
    mocks.isGuest = false;
    mocks.match.mockImplementationOnce(droppedRequest).mockResolvedValueOnce({ sessions: [], centres: [] });
    uploadRoster();
    expect(await screen.findByRole("button", { name: /^Prepare new session / })).toBeInTheDocument();
    expect(mocks.match).toHaveBeenCalledTimes(2);
});

it("can retry the last read before session creation but never replays the creation itself", async () => {
    mocks.isGuest = false;
    mocks.match.mockResolvedValueOnce({ sessions: [], centres: [] })
        .mockImplementationOnce(droppedRequest).mockResolvedValueOnce({ sessions: [], centres: [] });
    mocks.create.mockImplementationOnce(droppedRequest);
    upload([
        "EventID,ServiceName,Day,Time,Schedule,Booked,Name,Facility",
        "98001,Swimmer 1,Th,15:30 - 16:00,2026-09-17 to 2026-12-10,1,Avery Test,Lakeside Demo Pool",
    ].join("\n"));
    fireEvent.click(await screen.findByRole("button", { name: /^Prepare new session / }));
    fireEvent.change(screen.getByRole("textbox", { name: "Instructor 1" }), { target: { value: "Sam" } });
    fireEvent.click(screen.getByRole("button", { name: /Create session and continue/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Some changes may have been saved");
    expect(mocks.match).toHaveBeenCalledTimes(3);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: /Try again|Prepare new session/ })).toBeNull();
});

it("aborts an in-flight schedule lookup on close without replaying it", async () => {
    mocks.isGuest = false;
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

it("confirms a schematic before creating the session and keeps unmatched classes in blank slots", async () => {
    mocks.isGuest = false;
    mocks.match.mockResolvedValue({ sessions: [], centres: [], initial_schedule: true });
    // Stop at the creation boundary. The response may not be retried.
    mocks.create.mockRejectedValueOnce(new Error("End of request test"));
    upload([
        "EventID,ServiceName,Day,Time,Schedule,Booked,Name,Facility",
        "123456,Swimmer 1,Th,15:30 - 16:00,2026-09-17 to 2026-12-10,1,Avery Test,Lakeside Demo Pool",
        "123457,Swimmer 2,Th,15:30 - 16:00,2026-09-17 to 2026-12-10,1,Blair Test,Lakeside Demo Pool",
        "123458,Swimmer 3,Th,16:00 - 16:30,2026-09-17 to 2026-12-10,1,Casey Test,Lakeside Demo Pool",
        "123459,Swimmer 4,Th,16:00 - 16:30,2026-09-17 to 2026-12-10,1,Drew Test,Lakeside Demo Pool",
    ].join("\n"));
    fireEvent.click(await screen.findByRole("button", { name: /^Prepare new session / }));
    fireEvent.click(screen.getByRole("button", { name: "Back to sessions" }));
    expect(mocks.create).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: /^Prepare new session / }));
    const file = new File(["Jordan,Sam\n123457,123456\n123458,"], "pool.csv");
    fireEvent.change(screen.getByLabelText(/Schematic file/), { target: { files: [file] } });
    await screen.findByDisplayValue("Jordan");
    const use = screen.getByRole("button", { name: /Create session and continue/ });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.match).toHaveBeenCalledTimes(1);
    fireEvent.click(use);
    await screen.findByText("End of request test");
    expect(mocks.create).toHaveBeenCalledTimes(1);
    const plan = mocks.create.mock.calls[0][0].initial_schedule;
    expect(plan.new_slots).toBe(3);
    expect(plan.classes.map((row: { code: string; session_instructor_id: string }) =>
        [row.code, row.session_instructor_id])).toEqual([
        ["123456", "new-1"], ["123457", "new-0"], ["123458", "new-0"], ["123459", "new-2"],
    ]);
    expect(JSON.stringify(plan)).not.toMatch(/Jordan|Sam|Test|pool.csv/);
});

it("keeps manual and worksheet drafts separate per candidate until the CSV chooser closes", async () => {
    mocks.isGuest = false;
    mocks.match.mockResolvedValue({ sessions: [], centres: [], initial_schedule: true });
    const text = [
        "EventID,ServiceName,Day,Time,Schedule,Booked,Name,Facility",
        "123456,Swimmer 1,Th,15:30 - 16:00,2026-09-17 to 2026-12-10,1,Avery Test,North Pool",
        "123457,Swimmer 2,Th,15:30 - 16:00,2026-09-17 to 2026-12-10,1,Blair Test,South Pool",
    ].join("\n");
    const input = upload(text);
    const prepare = async (pool: string) => {
        fireEvent.click(await screen.findByRole("button", { name: new RegExp("^Prepare new session .*" + pool) }));
    };
    const back = () => fireEvent.click(screen.getByRole("button", { name: "Back to sessions" }));
    const name = () => screen.getByRole("textbox", { name: "Instructor 1" });
    await prepare("North Pool");
    fireEvent.change(name(), { target: { value: "North manual" } });
    const file = new File(["Jordan\nSam\n123456"], "pool.csv");
    fireEvent.change(screen.getByLabelText(/Schematic file/), { target: { files: [file] } });
    const openWorksheet = async () => {
        const button = await screen.findByRole("button", { name: "Make assignment corrections", expanded: false });
        expect(screen.queryByLabelText("A2, Sam")).toBeNull();
        fireEvent.click(button);
    };
    await openWorksheet();
    fireEvent.click(screen.getByLabelText("A2, Sam"));
    expect(name()).toHaveValue("Sam");
    back();
    await prepare("South Pool");
    expect(name()).toHaveValue("");
    expect(screen.queryByText("pool.csv")).toBeNull();
    fireEvent.change(name(), { target: { value: "South manual" } });
    back();
    await prepare("North Pool");
    await openWorksheet();
    expect(screen.getByLabelText("A2, Sam")).toHaveAttribute("aria-pressed", "true");
    expect(name()).toHaveValue("Sam");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(name()).toHaveValue("Jordan");
    fireEvent.click(screen.getByRole("button", { name: "Use manual entry" }));
    expect(name()).toHaveValue("North manual");
    back();
    await prepare("South Pool");
    expect(name()).toHaveValue("South manual");
    back();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.change(input, { target: { files: [{ name: "roster.csv", text: async () => text }] } });
    await prepare("North Pool");
    expect(name()).toHaveValue("");
    expect(screen.queryByRole("button", { name: "Resume Excel import" })).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
});
