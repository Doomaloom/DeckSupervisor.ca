import { act, screen, waitFor } from "@testing-library/react";
import { customRender } from "../../../test/render";
import { setStorageScope } from "../../../lib/storage/storageScope";
import { readyStore } from "../../../test/readyStore";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ActivityLibrary from "../ActivityLibrary/ActivityLibrary.component";
import InstructorLayout from "../InstructorLayout/InstructorLayout.component";
import LessonPlans from "../LessonPlans/LessonPlans.component";
import MyClasses from "../MyClasses/MyClasses.component";
import { closestUpcomingWeek } from "../PlanSelection/PlanSelection.component";
import PrintPlans from "../PrintPlans/PrintPlans.component";

const api = vi.hoisted(() => ({
    fetchInstructorSessions: vi.fn(),
    fetchInstructorClasses: vi.fn(),
    fetchFreshLessonPlans: vi.fn(),
    saveLessonPlan: vi.fn(),
}));
const auth = vi.hoisted(() => ({
    user: { id: "staff" },
    isGuest: false,
    capabilities: { accountId: "staff", emailConfirmed: true },
    loading: false,
    workflowCapabilities: { instructor: true, supervisor: false },
    signOut: vi.fn(),
}));
vi.mock("../../../app/providers/AuthContext", () => ({ useAuth: () => auth }));
vi.mock("../../../lib/serverApi", () => api);
vi.mock("../../../lib/api/staffing/lessonPlanBatch", () => ({ fetchFreshLessonPlans: api.fetchFreshLessonPlans }));
vi.mock("../../../app/providers/PrivateWorkspaceContext", async original => {
    const workspace = {
        workspace: {}, accountId: "staff", isLocked: false, isGuest: false,
        onClear: () => () => {}, listRosterHandles: async () => [],
    };
    return {
        ...await original<typeof import("../../../app/providers/PrivateWorkspaceContext")>(),
        usePrivateWorkspace: () => workspace,
    };
});
const pdf = vi.hoisted(() => ({
    generateLessonPlanPdf: vi.fn().mockResolvedValue({
        blob: new Blob(["pdf"], { type: "application/pdf" }),
        title: "Weekly lesson plan",
        filename: "lesson-plan.pdf",
    }),
    generateCombinedLessonPlanPdf: vi.fn().mockResolvedValue({
        blob: new Blob(["pdf"], { type: "application/pdf" }),
        title: "Weekly lesson plans",
        filename: "lesson-plans.pdf",
    }),
}));
vi.mock("../../../workflows/swimming/print/lesson-plan/generateLessonPlanPdf", () => pdf);
const sessions = ["a", "b"].map((id) => ({
    id,
    session_day: "Monday",
    session_season: "Fall",
    session_year: 2026,
    location: `Pool ${id}`,
    start_date: "2026-10-05",
    end_date: "2026-10-26",
    weeks: ["2026-10-05"],
}));
const course = (id: string) => ({
    id: `class-${id}`,
    session_id: id,
    assignment_id: id,
    instructor: "Alex",
    code: id,
    level: "Splash 1",
    start_time: "09:00:00",
    end_time: "09:30:00",
});
beforeEach(() => {
    URL.createObjectURL = vi.fn().mockReturnValue("blob:lesson-plan-preview");
    URL.revokeObjectURL = vi.fn();
    sessionStorage.clear();
    vi.restoreAllMocks();
    setStorageScope("staff");
    api.fetchInstructorSessions.mockReset().mockImplementation(async (id?: string) => ({
        sessions, ...(id ? { classes: sessions.some(session => session.id === id) ? [course(id)] : [] } : {}),
    }));
    api.fetchInstructorClasses.mockReset().mockImplementation(async (
        id: string,
    ) => ({ classes: [course(id)] }));
    api.fetchFreshLessonPlans.mockReset().mockResolvedValue({ plans: [], rosters: [] });
    api.saveLessonPlan.mockReset().mockImplementation(async (_s, _c, _w, rows) => ({ plan: { rows } }));
});
afterEach(() => setStorageScope("guest"));

function setup(path = "/instructor/my-classes") {
    const router = createMemoryRouter([{ path: "/", element: <p>Account dashboard</p> }, {
        element: (
            <InstructorLayout>
                <Outlet />
            </InstructorLayout>
        ),
        children: [
            { path: "/instructor/my-classes", element: <MyClasses /> },
            {
                path: "/instructor/activity-library",
                element: <ActivityLibrary />,
            },
            { path: "/instructor/lesson-plans", element: <LessonPlans /> },
            {
                path: "/instructor/attendance",
                element: <h2>Attendance placeholder</h2>,
            },
            { path: "/instructor/print", element: <PrintPlans /> },
        ],
    }], { initialEntries: [path] });
    customRender(<RouterProvider router={router} />, { store: readyStore() });
    return router;
}
it("prints classes together without individual class selectors", async () => {
    api.fetchInstructorSessions.mockResolvedValue({
        sessions,
        classes: [course("a"), { ...course("a"), id: "class-a-2", code: "a2" }],
    });
    api.fetchFreshLessonPlans.mockResolvedValue({
        plans: [{ session_id: "a", class_id: "class-a", week: "2026-10-05", revision: 2, rows: [] }],
        rosters: [{ class_id: "class-a", revision: 1, enrolmentIds: [] }],
    });
    const user = userEvent.setup();
    setup("/instructor/my-classes?session=a");
    await user.click(await screen.findByRole("link", { name: "Print" }));
    expect(screen.queryByRole("button", { name: "Splash 1 · a · 09:00 · Alex" })).not.toBeInTheDocument();
    const preview = await screen.findByTitle("Combined lesson plans and marking sheets preview");
    expect(preview).toHaveAttribute("srcdoc", expect.stringContaining("lesson-plan-print"));
    expect(api.fetchFreshLessonPlans).toHaveBeenCalledExactlyOnceWith("a", [
        { class_id: "class-a", weeks: ["2026-10-05"] },
        { class_id: "class-a-2", weeks: ["2026-10-05"] },
    ], { includeRosters: true, signal: expect.any(AbortSignal) });
    const printButton = screen.getByRole("button", { name: "Print PDF" });
    expect(printButton).toHaveClass("w-full");
    expect(printButton.compareDocumentPosition(preview) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Together" }));
    expect(screen.getByRole("button", { name: "Together" }))
        .toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("button", {
        name: "Splash 1 · a · 09:00 · Alex",
    })).not.toBeInTheDocument();
    expect(await screen.findByTitle("Lesson plan PDF preview"))
        .toHaveAttribute("src", "blob:lesson-plan-preview");
    expect(pdf.generateCombinedLessonPlanPdf).toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Combined" }));
    expect(await screen.findByTitle("Combined lesson plans and marking sheets preview")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Splash 1 · a · 09:00 · Alex" })).not.toBeInTheDocument();
});
it("shares the selected session across tabs without reloading its assignments", async () => {
    const user = userEvent.setup();
    setup("/instructor/my-classes?session=b");
    await screen.findByRole("link", { name: /Plan Splash 1/ });
    for (const tab of ["Attendance", "Lesson Plans", "Print", "My Classes"]) {
        await user.click(screen.getByRole("link", { name: tab }));
        expect(screen.queryByRole("combobox", { name: "Session" })).not
            .toBeInTheDocument();
        expect(sessionStorage.getItem("instructor-session:staff")).toBe("b");
    }
    expect(api.fetchInstructorSessions).toHaveBeenCalledExactlyOnceWith("b");
    expect(api.fetchInstructorClasses).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("instructor-session:staff")).toBe("b");
});
it("honors deep links and updates their session after a confirmed draft discard", async () => {
    // Keep this draft dirty while exercising navigation, independently of autosave timing.
    api.saveLessonPlan.mockImplementation(() => new Promise(() => { }));
    const user = userEvent.setup();
    const router = setup("/instructor/lesson-plans?session=b&class=class-b");
    await screen.findByRole("button", { name: "Add activity" });
    expect(sessionStorage.getItem("instructor-session:staff")).toBe("b");
    expect(screen.getByRole("button", { name: "Splash 1 · b · 09:00 · Alex" }))
        .toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Add activity" }));
    await user.click(screen.getByRole("button", { name: "Custom activity for row 1" }));
    await user.type(screen.getByLabelText("Activity / drill 1"), "Practice");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await user.click(screen.getByRole("link", { name: "Home" }));
    expect(sessionStorage.getItem("instructor-session:staff")).toBe("b");
    expect(screen.getByLabelText("Activity / drill 1")).toBeInTheDocument();
    expect(router.state.location.search).toContain("session=b");
    confirm.mockReturnValue(true);
    await user.click(screen.getByRole("link", { name: "Home" }));
    expect(await screen.findByText("Account dashboard")).toBeVisible();
    await act(async () => { await router.navigate("/instructor/my-classes?session=a"); });
    await screen.findByRole("link", { name: /Plan Splash 1/ });
    expect(router.state.location.search).toBe("?session=a");
    await user.click(screen.getByRole("link", { name: "Lesson Plans" }));
    await screen.findByRole("button", { name: "Add activity" });
    expect(screen.getByText("0 / 30 min planned")).toBeVisible();
    expect(screen.getByRole("button", { name: "Splash 1 · a · 09:00 · Alex" }))
        .toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByLabelText("Activity / drill 1")).not
        .toBeInTheDocument();
    expect(confirm).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole("link", { name: "Print" }));
    expect(sessionStorage.getItem("instructor-session:staff")).toBe("a");
});
it("requires a choice for invalid saved and linked sessions", async () => {
    sessionStorage.setItem("instructor-session:staff", "a");
    setup("/instructor/lesson-plans?session=missing&class=missing");
    await screen.findByRole("link", { name: "Choose a session" });
    expect(screen.getByRole("banner")).not.toHaveTextContent(/Pool [ab]/);
    expect(sessionStorage.getItem("instructor-session:staff")).toBeNull();
    expect(api.fetchInstructorClasses).not.toHaveBeenCalled();
});
it("shows session fetch errors and retries from the sidebar", async () => {
    api.fetchInstructorSessions.mockRejectedValueOnce(
        new Error("Sessions unavailable"),
    );
    const user = userEvent.setup();
    setup("/instructor/attendance");
    expect(await screen.findByRole("alert")).toHaveTextContent(
        "Sessions unavailable",
    );
    await user.click(screen.getByRole("button", { name: "Retry sessions" }));
    await screen.findByRole("navigation", { name: "Main navigation" });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});
it("ignores delayed classes from the previous session", async () => {
    let finish: (value: unknown) => void = () => { };
    api.fetchInstructorClasses.mockImplementationOnce(() =>
        new Promise((resolve) => {
            finish = resolve;
        })
    );
    const router = setup("/instructor/my-classes?session=b");
    await screen.findByRole("link", { name: /Plan Splash 1/ });
    await act(async () => { await router.navigate("/instructor/my-classes?session=a"); });
    await waitFor(() => expect(api.fetchInstructorClasses).toHaveBeenCalledWith("a"));
    await act(async () => { await router.navigate("/instructor/my-classes?session=b"); });
    await screen.findByRole("link", { name: /Plan Splash 1/ });
    await act(async () =>
        finish({ classes: [{ ...course("a"), level: "Stale class" }] })
    );
    expect(screen.queryByRole("link", { name: /Stale class/ })).not
        .toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Plan Splash 1/ })).toHaveAttribute(
        "href",
        "/instructor/lesson-plans?session=b&class=class-b",
    );
});

it("opens a different session deep link without loading the previous session’s plan", async () => {
    const router = setup("/instructor/my-classes?session=a");
    await screen.findByRole("link", { name: /Plan Splash 1/ });
    await act(async () => {
        await router.navigate(
            "/instructor/lesson-plans?session=b&class=class-b",
        );
    });
    await screen.findByRole("button", { name: "Add activity" });
    expect(sessionStorage.getItem("instructor-session:staff")).toBe("b");
    expect(screen.getByRole("button", { name: "Splash 1 · b · 09:00 · Alex" }))
        .toHaveAttribute("aria-pressed", "true");
    expect(api.fetchFreshLessonPlans).toHaveBeenCalledExactlyOnceWith("b", [
        { class_id: "class-b", weeks: ["2026-10-05"] },
    ]);
});
it("returns to the dashboard to select a session when none are linked", async () => {
    api.fetchInstructorSessions.mockResolvedValue({ sessions: [] });
    setup();
    expect(await screen.findByRole("link", {name:"Choose a session"})).toHaveAttribute("href", "/");
    expect(api.fetchInstructorClasses).not.toHaveBeenCalled();
});

it("requires an initial choice and remembers the dashboard selection on My Classes", async () => {
    const router = setup();
    await screen.findByRole("link", {name:"Choose a session"});
    expect(api.fetchInstructorClasses).not.toHaveBeenCalled();
    expect(screen.getByRole("banner")).not.toHaveTextContent(/Pool [ab]/);
    await act(async () => { await router.navigate("/instructor/my-classes?session=b"); });
    await screen.findByRole("link", { name: /Plan Splash 1/ });
    expect(screen.getByText(/Instructor • My Classes/)).toHaveTextContent("Pool b");
    expect(router.state.location.pathname).toBe("/instructor/my-classes");
    expect(sessionStorage.getItem("instructor-session:staff")).toBe("b");
});

it("matches the session title in the header and My Classes", async () => {
    api.fetchInstructorSessions.mockResolvedValue({
        sessions: [{
            ...sessions[0],
            session_day: "Mo",
            session_start_time24: "16:00",
            session_end_time24: "20:00",
        }],
        classes: [course("a")],
    });
    setup("/instructor/my-classes?session=a");
    await screen.findByRole("link", { name: /Plan Splash 1/ });
    expect(screen.getByText(/Instructor • My Classes • Pool a/)).toHaveTextContent("Pool a · Monday Fall 2026 | 4:00 PM-8:00 PM");
    expect(screen.getByText("Monday Fall 2026 | 4:00 PM-8:00 PM")).toBeVisible();
});

it("opens the activity library without sessions or linked classes", async () => {
    api.fetchInstructorSessions.mockResolvedValue({ sessions: [] });
    setup("/instructor/activity-library");
    expect(await screen.findByRole("heading", { name: "Activity Library" }))
        .toBeVisible();
    await screen.findByRole("navigation", { name: "Main navigation" });
    expect(screen.getByRole("searchbox")).toBeVisible();
    expect(screen.queryByRole("link", { name: "Choose a session" })).not
        .toBeInTheDocument();
    expect(api.fetchInstructorClasses).not.toHaveBeenCalled();
});

it.each([
    ["2026-10-01T12:00:00Z", "2026-10-05"],
    ["2026-10-05T03:59:00Z", "2026-10-05"],
    ["2026-10-05T04:00:00Z", "2026-10-05"],
    ["2026-10-06T12:00:00Z", "2026-10-12"],
    ["2026-10-20T12:00:00Z", "2026-10-26"],
    ["2026-11-01T12:00:00Z", "2026-10-26"],
])("defaults to the next session week in Toronto at %s", (now, expected) => {
    expect(
        closestUpcomingWeek(
            ["2026-10-05", "2026-10-12", "2026-10-26"],
            new Date(now),
        ),
    ).toBe(expected);
});
it("handles sessions without any weeks", () => {
    expect(closestUpcomingWeek([], new Date("2026-10-05T12:00:00Z"))).toBe("");
});

it("uses Tuesday lesson dates on Lesson Plans and Print", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-05T12:00:00Z"));
    try {
        api.fetchInstructorSessions.mockResolvedValue({
            sessions: [{
                ...sessions[0],
                session_day: "Tuesday",
                weeks: ["2026-10-06", "2026-10-13"],
            }],
        });
        const user = userEvent.setup();
        setup("/instructor/lesson-plans?session=a");
        await screen.findByRole("button", { name: "Add activity" });
        expect(screen.getByRole("status", { name: "Selected week" }))
            .toHaveTextContent("Week 1 | 2026-10-06");
        expect(api.fetchFreshLessonPlans).toHaveBeenCalledExactlyOnceWith("a", [
            { class_id: "class-a", weeks: ["2026-10-06", "2026-10-13"] },
        ]);
        await user.click(screen.getByRole("button", { name: "Next week" }));
        expect(screen.getByRole("status", { name: "Selected week" }))
            .toHaveTextContent("Week 2 | 2026-10-13");
        await user.click(screen.getByRole("link", { name: "Print" }));
        expect(screen.getByRole("status", { name: "Selected week" }))
            .toHaveTextContent("Week 1 | 2026-10-06");
    } finally {
        vi.useRealTimers();
    }
});

it("opens the next week on Lesson Plans and Print", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-13T12:00:00Z"));
    try {
        api.fetchInstructorSessions.mockResolvedValue({
            sessions: [{
                ...sessions[0],
                weeks: ["2026-10-05", "2026-10-12", "2026-10-19"],
            }],
        });
        const user = userEvent.setup();
        setup("/instructor/lesson-plans?session=a");
        await screen.findByRole("button", { name: "Add activity" });
        expect(screen.getByRole("status", { name: "Selected week" }))
            .toHaveTextContent("Week 3 | 2026-10-19");
        expect(api.fetchFreshLessonPlans).toHaveBeenCalledExactlyOnceWith("a", [
            { class_id: "class-a", weeks: ["2026-10-05", "2026-10-12", "2026-10-19"] },
        ]);
        await user.click(screen.getByRole("link", { name: "Print" }));
        expect(screen.getByRole("status", { name: "Selected week" }))
            .toHaveTextContent("Week 3 | 2026-10-19");
    } finally {
        vi.useRealTimers();
    }
});

it("steps through session weeks within their bounds and guards picker changes with unsaved drafts", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-01T12:00:00Z"));
    try {
        const weeks = [
            "2026-10-05",
            "2026-10-12",
            "2026-10-19",
            "2026-10-26",
            "2026-11-02",
            "2026-11-09",
        ];
        api.fetchInstructorSessions.mockResolvedValue({
            sessions: [{ ...sessions[0], weeks }],
        });
        api.fetchInstructorClasses.mockResolvedValue({
            classes: [course("a"), {
                ...course("a"),
                id: "second",
                code: "second",
                level: "Splash 2A",
            }],
        });
        const user = userEvent.setup();
        setup("/instructor/lesson-plans?session=a&class=second");
        await screen.findByRole("button", { name: "Add activity" });
        const previous = screen.getByRole("button", { name: "Previous week" });
        const next = screen.getByRole("button", { name: "Next week" });
        expect(previous).toBeDisabled();
        expect(screen.getByRole("status", { name: "Selected week" }))
            .toHaveTextContent(`Week 1 | ${weeks[0]}`);
        const firstClass = screen.getByRole("button", {
            name: "Splash 1 · a · 09:00 · Alex",
        });
        const secondClass = screen.getByRole("button", {
            name: "Splash 2A · second · 09:00 · Alex",
        });
        expect(secondClass).toHaveAttribute("aria-pressed", "true");
        expect(api.fetchFreshLessonPlans).toHaveBeenCalledExactlyOnceWith("a", [
            { class_id: "class-a", weeks },
            { class_id: "second", weeks },
        ]);
        for (let i = 1; i < weeks.length; i++) {
            await user.click(next);
            expect(screen.getByRole("status", { name: "Selected week" }))
                .toHaveTextContent(`Week ${i + 1} | ${weeks[i]}`);
            expect(secondClass).toHaveAttribute("aria-pressed", "true");
        }
        expect(next).toBeDisabled();
        expect(previous).toBeEnabled();
        expect(api.fetchFreshLessonPlans).toHaveBeenCalledTimes(1);
        await user.click(
            await screen.findByRole("button", { name: "Add activity" }),
        );
        await user.click(screen.getByRole("button", { name: "Custom activity for row 1" }));
        await user.type(screen.getByLabelText("Activity / drill 1"), "Practice");
        const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
        await user.click(previous);
        await user.click(firstClass);
        expect(screen.getByRole("status", { name: "Selected week" }))
            .toHaveTextContent(`Week 6 | ${weeks[5]}`);
        expect(secondClass).toHaveAttribute("aria-pressed", "true");
        expect(screen.getByLabelText("Activity / drill 1")).toBeInTheDocument();
        await user.click(secondClass);
        expect(confirm).toHaveBeenCalledTimes(2);
        confirm.mockReturnValue(true);
        await user.click(firstClass);
        await screen.findByRole("button", { name: "Add activity" });
        expect(firstClass).toHaveAttribute("aria-pressed", "true");
        expect(screen.queryByLabelText("Activity / drill 1")).not.toBeInTheDocument();
        await user.click(previous);
        await screen.findByRole("button", { name: "Add activity" });
        expect(api.fetchFreshLessonPlans).toHaveBeenCalledTimes(1);
        expect(screen.getByRole("status", { name: "Selected week" }))
            .toHaveTextContent(`Week 5 | ${weeks[4]}`);
    } finally {
        vi.useRealTimers();
    }
});
