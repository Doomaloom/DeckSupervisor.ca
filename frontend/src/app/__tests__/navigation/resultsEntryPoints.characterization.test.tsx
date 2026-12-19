import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT hand-off from the two entry points into the shared Results workspace
// (ResultsView): SupervisorResults (/results) and InstructorResults (rendered by the /instructor/attendance page).
// ResultsView lives in the same module as both entry points, so it cannot be replaced by a mock; its props are
// observed through the module boundaries it calls (resultsApi, loadExportCourses, the CSV import flow).
import { SupervisorResults } from "../../../features/results/Results.component";
import { InstructorResults } from "../../../features/instructor/Attendance/InstructorResults.component";
import Attendance from "../../../features/instructor/Attendance/Attendance.component";

const mocks = vi.hoisted(() => ({
    registry: vi.fn(),
    results: vi.fn(),
    grants: vi.fn(),
    roster: vi.fn(),
    requestCsvFile: vi.fn(),
    auth: { isGuest: false, user: { id: "user-a" } as { id: string } | null },
    current: { session: null as unknown, loading: false },
    instructor: { session: undefined as unknown, sessionId: "", loading: false, classes: [] as { id: string }[] },
}));
vi.mock("../../../lib/api/results/results", async (original) => ({
    ...(await original<typeof import("../../../lib/api/results/results")>()),
    fetchResultRegistry: mocks.registry,
    fetchResults: mocks.results,
    fetchResultGrants: mocks.grants,
}));
vi.mock("../../../features/decksupervisor/DeviceExport/services/loadExportCourses", () => ({ loadExportCourses: mocks.roster }));
vi.mock("../../providers/AuthContext", () => ({ useAuth: () => mocks.auth }));
vi.mock("../../hooks/useCurrentSession", () => ({ useCurrentSession: () => mocks.current }));
vi.mock("../../csv-import/CsvImportFlowContext", () => ({ useCsvImportFlow: () => ({ requestCsvFile: mocks.requestCsvFile }) }));
vi.mock("../../../features/instructor/session/InstructorSessionContext", () => ({ useInstructorSession: () => mocks.instructor }));

const registry = {
    schemaVersion: 1, sessionId: "s1", datasetId: "synthetic-dataset",
    courses: ["c1", "c2"].map((classId) => ({
        sourceId: `session:s1:course:${classId}`, classId, instructorId: "i1", lessonDates: ["2026-09-04"], swimmers: [],
    })),
};
const supervisorSession = {
    id: "s1", team_id: "team-1", created_by: "creator-1", session_day: "Monday", session_season: "Fall", session_year: 2026,
    start_date: "2026-09-07", end_date: "2026-10-26", location: "Pool", source_locations: ["Pool"],
    session_start_time24: "16:00", session_end_time24: null, instructors: [{ id: "i1", name: "Fake Teacher" }],
};
const instructorSession = {
    id: "s1", session_day: "Monday", session_season: "Fall", session_year: 2026, location: "Pool",
    start_date: "2026-09-07", end_date: "2026-10-26", weeks: ["2026-09-07"],
};

beforeEach(() => {
    mocks.auth.isGuest = false;
    mocks.auth.user = { id: "user-a" };
    mocks.current.session = supervisorSession;
    mocks.current.loading = false;
    mocks.instructor.session = instructorSession;
    mocks.instructor.sessionId = "s1";
    mocks.instructor.loading = false;
    mocks.instructor.classes = [{ id: "c1" }];
    mocks.registry.mockReset().mockResolvedValue(registry);
    mocks.results.mockReset().mockResolvedValue({ schemaVersion: 1, records: [], history: [], conflicts: [] });
    mocks.grants.mockReset().mockResolvedValue({ grants: [] });
    mocks.roster.mockReset().mockRejectedValue(new Error("No local roster"));
    mocks.requestCsvFile.mockReset();
});

const classIdsRequested = () => mocks.results.mock.calls.map((c) => c[1]).sort();

describe("supervisor entry (/results -> SupervisorResults)", () => {
    it("passes the current session as-is with supervisor mode: grants fetched, all classes loaded, no upload action", async () => {
        render(<SupervisorResults />);
        await waitFor(() => expect(mocks.results).toHaveBeenCalledTimes(2));
        expect(mocks.registry).toHaveBeenCalledWith("s1");
        expect(mocks.grants).toHaveBeenCalledWith("s1");
        expect(mocks.roster).toHaveBeenCalledWith(supervisorSession, false);
        expect(classIdsRequested()).toEqual(["c1", "c2"]);
        expect(screen.queryByRole("button", { name: "Upload CSV" })).toBeNull();
        expect(mocks.requestCsvFile).not.toHaveBeenCalled();
    });

    it("shows a guest notice and loads nothing for a guest", () => {
        mocks.auth.isGuest = true;
        mocks.auth.user = null;
        render(<SupervisorResults />);
        expect(screen.getByText("Guest packages are import-only. Sign in to review submitted results.")).toBeVisible();
        expect(mocks.registry).not.toHaveBeenCalled();
    });

    it("shows loading and empty states without mounting the workspace", () => {
        mocks.current.loading = true;
        const { rerender } = render(<SupervisorResults />);
        expect(screen.getByText("Loading session…")).toBeVisible();
        mocks.current.loading = false;
        mocks.current.session = null;
        rerender(<SupervisorResults />);
        expect(screen.getByText("Select a session to view results.")).toBeVisible();
        expect(mocks.registry).not.toHaveBeenCalled();
    });

    it("keys the workspace by user id and session id: a different user or session remounts and reloads, a same-key re-render does not", async () => {
        const { rerender } = render(<SupervisorResults />);
        await waitFor(() => expect(mocks.registry).toHaveBeenCalledTimes(1));
        rerender(<SupervisorResults />);
        mocks.auth.user = { id: "user-a" };
        rerender(<SupervisorResults />);
        expect(mocks.registry).toHaveBeenCalledTimes(1);
        mocks.auth.user = { id: "user-b" };
        rerender(<SupervisorResults />);
        await waitFor(() => expect(mocks.registry).toHaveBeenCalledTimes(2));
        expect(mocks.registry).toHaveBeenLastCalledWith("s1");
        mocks.current.session = { ...supervisorSession, id: "s2" };
        rerender(<SupervisorResults />);
        await waitFor(() => expect(mocks.registry).toHaveBeenCalledTimes(3));
        expect(mocks.registry).toHaveBeenLastCalledWith("s2");
    });
});

describe("instructor entry (/instructor/attendance -> Attendance -> InstructorResults)", () => {
    it("the Attendance page renders InstructorResults and ignores its title prop", () => {
        mocks.instructor.session = undefined;
        mocks.instructor.sessionId = "";
        const { unmount } = render(<Attendance title="Attendance" />);
        expect(screen.getByText("Select an instructor session to view attendance and results.")).toBeVisible();
        unmount();
        render(<Attendance title="Something else" />);
        expect(screen.getByText("Select an instructor session to view attendance and results.")).toBeVisible();
    });

    it("passes a normalised instructor session, only the assigned class ids, no grants, and an upload action", async () => {
        render(<InstructorResults />);
        await waitFor(() => expect(mocks.results).toHaveBeenCalledTimes(1));
        expect(mocks.registry).toHaveBeenCalledWith("s1");
        expect(mocks.grants).not.toHaveBeenCalled();
        // registry has c1 and c2; only the assigned class c1 is loaded
        expect(classIdsRequested()).toEqual(["c1"]);
        expect(mocks.roster).toHaveBeenCalledWith(
            { ...instructorSession, team_id: null, created_by: "", source_locations: [], instructors: [], session_start_time24: null, session_end_time24: null },
            true,
        );
        expect(screen.getByRole("button", { name: "Upload CSV" })).toBeVisible();
    });

    it("the upload action requests a CSV into the selected session with a display label, and reloads when imported", async () => {
        const user = userEvent.setup();
        render(<InstructorResults />);
        const button = await screen.findByRole("button", { name: "Upload CSV" });
        await waitFor(() => expect(button).toBeEnabled());
        await user.click(button);
        expect(mocks.requestCsvFile).toHaveBeenCalledTimes(1);
        const target = mocks.requestCsvFile.mock.calls[0][0] as { sessionId: string; label: string; onImported: () => void };
        expect(Object.keys(target).sort()).toEqual(["label", "onImported", "sessionId"]);
        expect(target.sessionId).toBe("s1");
        expect(target.label).toBe("Monday Fall 2026");
        const before = mocks.registry.mock.calls.length;
        target.onImported();
        await waitFor(() => expect(mocks.registry.mock.calls.length).toBe(before + 1));
        await waitFor(() => expect(button).toBeEnabled());
        expect(screen.queryByText("Roster loaded.")).not.toBeInTheDocument();
    });

    // characterization: current behaviour, see report
    it("does not look at guest status: no guest notice, the workspace follows the instructor session alone", async () => {
        mocks.auth.isGuest = true;
        render(<InstructorResults />);
        await waitFor(() => expect(mocks.registry).toHaveBeenCalledWith("s1"));
        expect(screen.queryByText(/Guest packages are import-only/)).toBeNull();
    });

    it("shows loading and empty states without mounting the workspace", () => {
        mocks.instructor.loading = true;
        const { rerender } = render(<InstructorResults />);
        expect(screen.getByText("Loading session…")).toBeVisible();
        mocks.instructor.loading = false;
        mocks.instructor.session = undefined;
        mocks.instructor.sessionId = "";
        rerender(<InstructorResults />);
        expect(screen.getByText("Select an instructor session to view attendance and results.")).toBeVisible();
        expect(mocks.registry).not.toHaveBeenCalled();
    });

    it("keys the workspace by user id and instructor session id, not by the class list", async () => {
        const { rerender } = render(<InstructorResults />);
        await waitFor(() => expect(mocks.registry).toHaveBeenCalledTimes(1));
        mocks.instructor.classes = [{ id: "c1" }, { id: "c2" }];
        rerender(<InstructorResults />);
        expect(mocks.registry).toHaveBeenCalledTimes(1);
        mocks.auth.user = { id: "user-b" };
        rerender(<InstructorResults />);
        await waitFor(() => expect(mocks.registry).toHaveBeenCalledTimes(2));
        mocks.instructor.sessionId = "s2";
        mocks.instructor.session = { ...instructorSession, id: "s2" };
        rerender(<InstructorResults />);
        await waitFor(() => expect(mocks.registry).toHaveBeenCalledTimes(3));
        expect(mocks.registry).toHaveBeenLastCalledWith("s2");
    });
});
