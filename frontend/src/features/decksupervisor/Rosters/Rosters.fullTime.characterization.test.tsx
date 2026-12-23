// Characterization tests: pin full-time roster CSV upload, filter controls (day, level, search), and filter reset.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorage } from "../../../test/storage";
import { setStorageScope } from "../../../lib/storage/storageScope";
import type { ClassRoster, CsvSessionCandidate } from "../../../types/app";
import Rosters from "./Rosters.component";

const mocks = vi.hoisted(() => ({
    parse: vi.fn(),
    match: vi.fn(),
    commit: vi.fn(),
    prepare: vi.fn(),
    current: vi.fn(),
    showAppNotice: vi.fn(),
}));

vi.mock("../../../app/providers/AuthContext", () => ({
    useAuth: () => ({
        isGuest: false,
        user: { id: "user-1" },
        capabilities: {
            accountId: "user-1",
            emailConfirmed: true,
            roles: [
                {
                    role: "programmer",
                    programId: "00000000-0000-0000-0000-000000005001",
                    scopes: [{ centreId: "centre" }],
                },
            ],
        },
    }),
}));
vi.mock("../../../app/providers/DayContext", () => ({ useDay: () => ({ selectedDay: "Mo" }) }));
vi.mock("../../../app/hooks/useCurrentSession", () => ({
    useCurrentSession: () => ({
        access: { mode: "none", allowRosterEdits: false },
        sessionId: "",
        session: null,
    }),
}));
vi.mock("../../../app/hooks/useCurrentTeam", () => ({
    useCurrentTeam: () => ({ currentTeamId: "team-1", currentTeam: { id: "team-1", name: "Aquatics" } }),
}));
vi.mock("../../../app/hooks/useCurrentTerm", () => ({
    useCurrentTerm: () => ({
        currentTerm: { key: "fall-2026", season: "fall", year: 2026, label: "Fall 2026" },
    }),
}));
vi.mock("../../../lib/browser/appNotice", () => ({ showAppNotice: mocks.showAppNotice }));
vi.mock("../../../lib/serverApi", async (orig) => ({
    ...(await orig<typeof import("../../../lib/serverApi")>()),
    sessionsApi: { current: mocks.current },
}));
vi.mock("../../../shared/csv/csvUtils", async (orig) => ({
    ...(await orig<typeof import("../../../shared/csv/csvUtils")>()),
    parseRosterCsvLocal: mocks.parse,
}));
vi.mock("../../../shared/csv/importSelection", () => ({
    importSchedules: async () => ({
        sessions: [managed, { ...managed, year: 2025 }, { ...managed, access: "linked" }],
        centres: [],
    }),
    matchImportBlocks: mocks.match,
}));
vi.mock("../../../shared/csv/sessionImport", () => ({ prepareSessionImport: mocks.prepare }));
vi.mock("./rosterSync", () => ({ commitCsvImport: mocks.commit }));
vi.mock("./hooks/useRosterData", () => ({
    useRosterData: () => ({ students: [], rosters: [], instructorOptions: [], setStudents: vi.fn() }),
}));
vi.mock("./hooks/useCustomRosters", () => ({
    useCustomRosters: () => ({
        customRosters: [],
        saveCustomRosters: vi.fn(),
        updateCustomRosterLevel: vi.fn(),
    }),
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
            {
                name: "Pat Fake",
                phone: "555-0101",
                instructor: "Old Coach",
                level: "Splash 1",
                waitlist: false,
            },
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
            {
                name: "Sam Sample",
                phone: "555-0202",
                instructor: "Old Coach",
                level: "Splash 2A",
                waitlist: false,
            },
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

const managed = { id: "session", season: "fall", year: 2026, access: "responsible" };
const detail = { session: managed, access: { mode: "responsible" } };
const csvFile = (name: string) => Object.assign(new File(["csv"], name), { text: async () => "csv" });

beforeEach(() => {
    installLocalStorage();
    window.sessionStorage.clear();
    setStorageScope("user-1");
    vi.clearAllMocks();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    mocks.current.mockResolvedValue(detail);
    mocks.match.mockReturnValue([{ ...candidate, matchedSession: { id: "session", label: "Fall" } }]);
    mocks.prepare.mockResolvedValue({
        rosters: analyzedRosters,
        sessionId: "session",
        check: vi.fn(),
        shared: true,
    });
    mocks.commit.mockResolvedValue({ reviewItems: [] });
    mocks.parse.mockReturnValue({ candidates: [candidate], rostersByCandidateKey: { mo: analyzedRosters } });
});

describe("Rosters full-time upload and filters", () => {
    it("filters to authorized sessions in the term and resets the display filters on reimport", async () => {
        const user = userEvent.setup();
        const { container } = render(<Rosters />);
        const input = container.querySelector('input[type="file"][accept=".csv"]') as HTMLInputElement;

        fireEvent.change(input, {
            target: { files: [csvFile("fall-rosters.csv")] },
        });

        await waitFor(() =>
            expect(screen.getByText(/Loaded roster file: fall-rosters\.csv/)).toBeInTheDocument(),
        );
        expect(mocks.parse).toHaveBeenCalledWith("csv");
        expect(mocks.match).toHaveBeenCalledWith([candidate], [managed], []);
        expect(mocks.prepare).toHaveBeenCalledWith(
            "session",
            analyzedRosters,
            expect.any(Function),
            expect.objectContaining({ verifiedDetail: detail }),
        );
        expect(mocks.commit).toHaveBeenCalledTimes(1);
        expect(screen.queryByText("Old Coach")).toBeNull();
        expect(window.sessionStorage.getItem("cob:full-time-rosters:team-1")).toBeNull();
        expect(window.localStorage.getItem("cob:full-time-rosters:team-1")).toBeNull();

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
            target: { files: [csvFile("fall-rosters-2.csv")] },
        });
        await waitFor(() =>
            expect(screen.getByText(/Loaded roster file: fall-rosters-2\.csv/)).toBeInTheDocument(),
        );
        expect(screen.getByPlaceholderText("Search student name, phone or event ID")).toHaveValue("");
        expect(screen.getByText("Pat Fake")).toBeInTheDocument();
        expect(screen.getByText("Sam Sample")).toBeInTheDocument();
    });
});
