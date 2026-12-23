import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import PrintPlans from "./PrintPlans.component";
const fixtures = vi.hoisted(() => {
    const session = { id: "s", session_day: "Mo", weeks: ["2026-10-05", "2026-10-12"] };
    const course = { id: "c", level: "Splash 1", code: "A", instructor: "Alex", start_time: "09:00", end_time: "09:30" };
    const second = { ...course, id: "c2", code: "B" };
    const plan = { class_id: "c", session_id: "s", revision: 1, week: "2026-10-12", rows: [{ skill: "Floating" }] };
    const artifact = { blob: new Blob(["pdf"]), title: "Marking", filename: "marking.pdf" };
    const workspace = { accountId: "account", workspace: {}, isLocked: false, onClear: () => () => {} };
    const nextPlan = { ...plan, class_id: "c2" };
    return { session, course, second, classes: [course, second], plan, nextPlan, workspace, artifact, read: vi.fn(), combined: vi.fn(), marking: vi.fn(), separate: vi.fn(), together: vi.fn(), print: vi.fn(), open: vi.fn() };
});
vi.mock("../../../app/providers/AuthContext", () => ({
    useAuth: () => ({
        isGuest: false,
        user: { id: "account" },
        capabilities: { accountId: "account" },
        loading: false,
    }),
}));
vi.mock("../../../app/providers/PrivateWorkspaceContext", () => ({ usePrivateWorkspace: () => fixtures.workspace }));
vi.mock("../../../shared/rosters/privateRoster", () => ({ loadRostersFromWorkspace: async () => null }));
vi.mock("../../../lib/api/staffing/lessonPlanBatch", () => ({ fetchFreshLessonPlans: fixtures.read }));
vi.mock("../session/useInstructorClasses", () => ({ default: () => ({ session: fixtures.session, sessionId: "s", classes: fixtures.classes, loading: false }) }));
vi.mock("../../../workflows/swimming/print/attendance/buildLessonPlanMarkingDocument", () => ({ buildLessonPlanMarkingDocument: fixtures.combined }));
vi.mock("../../../workflows/swimming/print/attendance/buildSkillMarkingDocument", () => ({ buildCombinedSkillMarkingDocument: fixtures.marking }));
vi.mock("../../../workflows/swimming/print/lesson-plan/generateLessonPlanPdf", () => ({ generateLessonPlanPdf: fixtures.separate, generateCombinedLessonPlanPdf: fixtures.together }));
vi.mock("../../../workflows/swimming/print/attendance/printAttendanceHtml", () => ({ printPreparedAttendanceDocument: fixtures.print }));
vi.mock("../../../lib/browser/browserPrint", () => ({ openPrintWindow: fixtures.open, openPdfPrintDialog: fixtures.print }));
beforeEach(() => {
    vi.clearAllMocks();
    fixtures.read.mockImplementation(async (_session, classes, options) => ({
        plans: classes.map(({ class_id, weeks }: { class_id: string; weeks: string[] }) => ({ ...fixtures.plan, class_id, week: weeks[0] })),
        rosters: options.includeRosters ? classes.map(({ class_id }: {class_id: string}) => ({class_id, revision: 1, enrolmentIds: []})) : [],
    }));
    fixtures.combined.mockImplementation(() => new DOMParser().parseFromString("<html><head><title>Combined</title></head><body>Plans and marking sheets</body></html>", "text/html"));
    fixtures.marking.mockImplementation(() => new DOMParser().parseFromString("<html><head><title>Marking</title></head><body>Marking sheet</body></html>", "text/html"));
    fixtures.separate.mockResolvedValue(fixtures.artifact);
    fixtures.together.mockResolvedValue(fixtures.artifact);
    fixtures.open.mockReturnValue({ close: vi.fn() });
    fixtures.print.mockReturnValue(true);
    URL.createObjectURL = vi.fn(() => "blob:preview");
    URL.revokeObjectURL = vi.fn();
});
it("defaults to Combined for all classes and keeps Together and Marking", async () => {
    render(<MemoryRouter><PrintPlans /></MemoryRouter>);
    expect(await screen.findByTitle("Combined lesson plans and marking sheets preview")).toBeVisible();
    expect(fixtures.combined).toHaveBeenCalledWith(fixtures.session, [{ course: fixtures.course, plan: fixtures.plan, students: [] }, { course: fixtures.second, plan: fixtures.nextPlan, students: [] }]);
    expect(screen.queryByRole("group", { name: "Class" })).not.toBeInTheDocument();
    const group = screen.getByRole("group", { name: "Print classes" });
    expect(Array.from(group.querySelectorAll("button")).map((button) => button.textContent)).toEqual(["Combined", "Together", "Marking"]);
    fireEvent.click(screen.getByRole("button", { name: "Marking" }));
    await waitFor(() => expect(fixtures.marking).toHaveBeenCalledWith(fixtures.session, [{ course: fixtures.course, plan: fixtures.plan, students: [] }, { course: fixtures.second, plan: fixtures.nextPlan, students: [] }]));
    expect(await screen.findByTitle("Skill marking sheet preview")).toBeVisible();
    expect(screen.queryByRole("group", { name: "Class" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Marking" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Print PDF" }));
    await waitFor(() => expect(fixtures.print).toHaveBeenCalledTimes(1));
    expect(fixtures.print.mock.calls[0][0].title).toBe("Marking");
    fireEvent.click(screen.getByRole("button", { name: "Previous week" }));
    await waitFor(() => expect(fixtures.read).toHaveBeenCalledWith("s", [
        { class_id: "c", weeks: ["2026-10-05"] }, { class_id: "c2", weeks: ["2026-10-05"] },
    ], expect.objectContaining({ includeRosters: true })));
    fireEvent.click(screen.getByRole("button", { name: "Together" }));
    await waitFor(() => expect(fixtures.together).toHaveBeenCalled());
});
it("does not create a marking PDF or offer printing when the week has no saved plan", async () => {
    fixtures.read.mockResolvedValue({ plans: [], rosters: [] });
    render(<MemoryRouter><PrintPlans /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Marking" }));
    expect(await screen.findByText(/No saved lesson plans for this week/)).toBeVisible();
    expect(fixtures.marking).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Print PDF" })).not.toBeInTheDocument();
});

it("shows rendering errors and retries the marking preview", async () => {
    fixtures.marking.mockImplementationOnce(() => { throw new Error("Marking render failed"); });
    render(<MemoryRouter><PrintPlans /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Marking" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Marking render failed");
    expect(screen.queryByRole("button", { name: "Print PDF" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByTitle("Skill marking sheet preview")).toBeVisible();
    expect(fixtures.marking).toHaveBeenCalledTimes(2);
});

it("includes saved classes and skips classes without a plan when marking together", async () => {
    fixtures.read.mockResolvedValue({ plans: [fixtures.plan], rosters: [{ class_id: "c", revision: 1, enrolmentIds: [] }] });
    render(<MemoryRouter><PrintPlans /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Marking" }));
    await waitFor(() => expect(fixtures.marking).toHaveBeenCalledWith(fixtures.session, [{ course: fixtures.course, plan: fixtures.plan, students: [] }]));
    expect(screen.queryByRole("group", { name: "Class" })).not.toBeInTheDocument();
});


it("prints the combined document in one print job", async () => {
    render(<MemoryRouter><PrintPlans /></MemoryRouter>);
    await screen.findByTitle("Combined lesson plans and marking sheets preview");
    fireEvent.click(screen.getByRole("button", { name: "Print PDF" }));
    await waitFor(() => expect(fixtures.print).toHaveBeenCalledTimes(1));
    expect(fixtures.print.mock.calls[0][0].title).toBe("Combined");
});

it("skips missing plans in Combined and allows retry after rendering fails", async () => {
    fixtures.read.mockResolvedValue({ plans: [fixtures.plan], rosters: [{ class_id: "c", revision: 1, enrolmentIds: [] }] });
    fixtures.combined.mockImplementationOnce(() => { throw new Error("Combined render failed"); });
    render(<MemoryRouter><PrintPlans /></MemoryRouter>);
    expect(await screen.findByRole("alert")).toHaveTextContent("Combined render failed");
    expect(screen.queryByRole("button", { name: "Print PDF" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByTitle("Combined lesson plans and marking sheets preview");
    expect(fixtures.combined).toHaveBeenLastCalledWith(fixtures.session, [{ course: fixtures.course, plan: fixtures.plan, students: [] }]);
});

it("offers no Combined print job when every plan is missing", async () => {
    fixtures.read.mockResolvedValue({ plans: [], rosters: [] });
    render(<MemoryRouter><PrintPlans /></MemoryRouter>);
    expect(await screen.findByText(/No saved lesson plans for this week/)).toBeVisible();
    expect(fixtures.combined).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Print PDF" })).not.toBeInTheDocument();
});
