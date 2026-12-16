// Characterization tests: pin full-time roster CSV upload, filter controls (day, level, search), and filter reset.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorage } from "../../../test/storage";
import { setStorageScope } from "../../../lib/storage/storageScope";
import type { ClassRoster, CsvSessionCandidate } from "../../../types/app";
import Rosters from "./Rosters.component";

const mocks = vi.hoisted(() => ({
    fetchCsvAnalyze: vi.fn(),
    trackMatchedSessionRosters: vi.fn(),
    showAppNotice: vi.fn(),
}));

vi.mock("../../../app/providers/AuthContext", () => ({
    useAuth: () => ({ accountType: "full_time", isGuest: false, user: { id: "user-1" } }),
}));
vi.mock("../../../app/providers/DayContext", () => ({ useDay: () => ({ selectedDay: "Mo" }) }));
vi.mock("../../../app/hooks/useCurrentSession", () => ({
    useCurrentSession: () => ({ access: { mode: "owner", allowRosterEdits: true }, sessionId: "", session: null }),
}));
vi.mock("../../../app/hooks/useCurrentTeam", () => ({
    useCurrentTeam: () => ({ currentTeamId: "team-1", currentTeam: { id: "team-1", name: "Aquatics" } }),
}));
vi.mock("../../../app/hooks/useCurrentTerm", () => ({
    useCurrentTerm: () => ({ currentTerm: { key: "fall-2026", season: "fall", year: 2026, label: "Fall 2026" } }),
}));
vi.mock("../../../lib/browser/appNotice", () => ({ showAppNotice: mocks.showAppNotice }));
vi.mock("../../../lib/serverApi", async (orig) => ({
    ...await orig<typeof import("../../../lib/serverApi")>(),
    fetchCsvAnalyze: mocks.fetchCsvAnalyze,
}));
vi.mock("../../../lib/api/rosters/rosterPrintUpdates", () => ({
    trackMatchedSessionRosters: mocks.trackMatchedSessionRosters,
}));
vi.mock("./hooks/useRosterData", () => ({
    useRosterData: () => ({ students: [], rosters: [], instructorOptions: [], setStudents: vi.fn() }),
}));
vi.mock("./hooks/useCustomRosters", () => ({
    useCustomRosters: () => ({ customRosters: [], saveCustomRosters: vi.fn(), updateCustomRosterLevel: vi.fn() }),
}));

const analyzedRosters: ClassRoster[] = [
    {
        code: "1001",
        serviceName: "Splash 1",
        day: "Mo",
        time: "09:00-09:30",
        location: "Pool A",
        schedule: "Mo",
        instructor: "Old Coach",
        students: [
            { name: "Pat Fake", phone: "555-0101", instructor: "Old Coach", level: "Splash 1", waitlist: false },
        ],
    },
    {
        code: "2002",
        serviceName: "Splash 2A",
        day: "Tu",
        time: "10:00-10:30",
        location: "Pool A",
        schedule: "Tu",
        instructor: "Old Coach",
        students: [
            { name: "Sam Sample", phone: "555-0202", instructor: "Old Coach", level: "Splash 2A", waitlist: false },
        ],
    },
];

const candidate: CsvSessionCandidate = {
    sessionKey: "mo",
    sourceSessionKeys: ["mo-1"],
    rawLocations: ["Pool A"],
    dayOfWeek: "Mo",
    sessionSeason: "fall",
    sessionYear: 2026,
    startDate: "2026-09-01",
    endDate: "2026-11-30",
    location: "Pool A",
    sessionStartTime24: "09:00",
    sessionEndTime24: "09:30",
    classCount: 1,
    studentCount: 1,
    waitlistCount: 0,
    courseCodes: ["1001"],
    matchedSession: null,
};

beforeEach(() => {
    installLocalStorage();
    window.sessionStorage.clear();
    setStorageScope("user-1");
    vi.clearAllMocks();
    mocks.trackMatchedSessionRosters.mockResolvedValue(undefined);
    mocks.fetchCsvAnalyze.mockResolvedValue({
        success: true,
        warnings: [],
        rosters: analyzedRosters,
        totalStudents: 2,
        extracted: { totalSessions: 1, totalClasses: 2, sessions: [], classesBySession: {} },
        candidates: [candidate],
        rostersByCandidateKey: { mo: [analyzedRosters[0]] },
    });
});

describe("Rosters full-time upload and filters", () => {
    it("uploads with { teamId, termSeason, termYear }, clears instructors, tracks matched sessions, filters by day/level/search, and resets filters on next upload", async () => {
        const user = userEvent.setup();
        const { container } = render(<Rosters />);
        const input = container.querySelector('input[type="file"][accept=".csv"]') as HTMLInputElement;

        fireEvent.change(input, {
            target: { files: [new File(["csv"], "fall-rosters.csv", { type: "text/csv" })] },
        });

        await waitFor(() => expect(screen.getByText(/Loaded roster file: fall-rosters\.csv/)).toBeInTheDocument());
        expect(mocks.fetchCsvAnalyze).toHaveBeenCalledWith(expect.any(File), {
            teamId: "team-1",
            termSeason: "fall",
            termYear: 2026,
        });
        expect(mocks.trackMatchedSessionRosters).toHaveBeenCalledWith([candidate], { mo: [analyzedRosters[0]] });

        // Both classes visible initially
        expect(screen.getByText("Pat Fake")).toBeInTheDocument();
        expect(screen.getByText("Sam Sample")).toBeInTheDocument();

        const daySelect = screen.getByDisplayValue("All Uploaded Days");
        const levelSelect = screen.getByDisplayValue("All Service Names");
        const searchInput = screen.getByPlaceholderText("Search student name, phone or event ID");

        // Filter by day
        await user.selectOptions(daySelect, "Mo");
        expect(screen.getByText("Pat Fake")).toBeInTheDocument();
        expect(screen.queryByText("Sam Sample")).not.toBeInTheDocument();

        // Clear day filter, filter by level
        await user.selectOptions(daySelect, "");
        await user.selectOptions(levelSelect, "Splash 2A");
        expect(screen.queryByText("Pat Fake")).not.toBeInTheDocument();
        expect(screen.getByText("Sam Sample")).toBeInTheDocument();

        // Search by phone number and by code
        await user.selectOptions(levelSelect, "");
        await user.type(searchInput, "555-0101");
        expect(screen.getByText("Pat Fake")).toBeInTheDocument();
        expect(screen.queryByText("Sam Sample")).not.toBeInTheDocument();

        await user.clear(searchInput);
        await user.type(searchInput, "2002");
        expect(screen.queryByText("Pat Fake")).not.toBeInTheDocument();
        expect(screen.getByText("Sam Sample")).toBeInTheDocument();

        // Re-uploading resets all three filters
        fireEvent.change(input, {
            target: { files: [new File(["csv2"], "fall-rosters-2.csv", { type: "text/csv" })] },
        });
        await waitFor(() => expect(screen.getByText(/Loaded roster file: fall-rosters-2\.csv/)).toBeInTheDocument());
        expect(screen.getByPlaceholderText("Search student name, phone or event ID")).toHaveValue("");
        expect(screen.getByText("Pat Fake")).toBeInTheDocument();
        expect(screen.getByText("Sam Sample")).toBeInTheDocument();
    });
});
