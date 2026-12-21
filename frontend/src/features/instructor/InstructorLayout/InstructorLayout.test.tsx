import { fireEvent, screen } from "@testing-library/react";
import { customRender } from "../../../test/render";
import { readyStore } from "../../../test/readyStore";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import * as instructorReads from "../session/useInstructorReads";
import { sessionsApi } from "../../../lib/serverApi";
import InstructorLayout from "./InstructorLayout.component";
const auth = vi.hoisted(() => ({
    user: { id: "staff" },
    loading: false,
    workflowCapabilities: { instructor: true, supervisor: true },
    signOut: vi.fn(),
}));
vi.mock("../../../app/providers/AuthContext", () => ({ useAuth: () => auth }));
beforeEach(() => {
    auth.user = { id: "staff" };
    auth.workflowCapabilities = { instructor: true, supervisor: true };
});
it("offers six instructor destinations and an authorized return above logout", () => {
    customRender(
        <MemoryRouter>
            <InstructorLayout>
                <p>Class content</p>
            </InstructorLayout>
        </MemoryRouter>,
        { store: readyStore() },
    );
    expect(screen.getByRole("link", { name: "My Classes" })).toHaveAttribute(
        "href",
        "/instructor/my-classes",
    );
    for (
        const label of [
            "Home",
            "Lesson Plans",
            "Activity Library",
            "Attendance",
            "Print",
            "Supervisor View",
        ]
    ) expect(screen.getByRole("link", { name: label })).toBeVisible();
    expect(screen.getByRole("button", { name: "Logout" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /lock workspace|unlock/i })).toBeNull();
});
it("denies workflows when the account lacks capability", () => {
    auth.workflowCapabilities = { instructor: false, supervisor: false };
    customRender(
        <MemoryRouter>
            <InstructorLayout>
                <p>Private class content</p>
            </InstructorLayout>
        </MemoryRouter>,
        { store: readyStore() },
    );
    expect(screen.queryByText("Private class content")).not.toBeInTheDocument();
    expect(screen.getByText("Instructor access unavailable")).toBeVisible();
});
it("shows a phone bar with the page name and a toggling menu", () => {
    customRender(
        <MemoryRouter initialEntries={["/instructor/my-classes"]}>
            <InstructorLayout>
                <p>Class content</p>
            </InstructorLayout>
        </MemoryRouter>,
        { store: readyStore() },
    );
    expect(screen.getByText("Instructor • My Classes")).toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Open menu" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(button).toHaveAttribute("aria-controls", "instructor-menu-panel");
    fireEvent.click(button);
    const close = screen.getByRole("button", { name: "Close menu" });
    expect(close).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Supervisor View" })).toBeVisible();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByRole("button", { name: "Open menu" })).toHaveAttribute(
        "aria-expanded",
        "false",
    );
});

it.each(["/instructor/coverage/", "/INSTRUCTOR/", "/Instructor/Activity-Library/"])(
    "shows %s without a selected session",
    (path) => {
        customRender(
            <MemoryRouter initialEntries={[path]}>
                <InstructorLayout><p>Independent page</p></InstructorLayout>
            </MemoryRouter>,
            { store: readyStore() },
        );
        expect(screen.getByText("Independent page")).toBeVisible();
        expect(screen.queryByText("Choose a session")).toBeNull();
    },
);


it("uses Home and teaching tools for a linked session on a dual-role account", async () => {
    const reads = vi.spyOn(instructorReads, "useInstructorReads").mockReturnValue({
        key: "staff",
        sessions: async () => ({ sessions: [{
            id: "s1", location: "Cedar", session_day: "Mo", session_season: "Spring",
            session_year: 2026, start_date: null, end_date: null, weeks: [],
        }] }),
        classes: async () => [],
    });
    const mine = vi.spyOn(sessionsApi, "mine").mockResolvedValue({
        sessions: [{
            id: "s1", access: "oversight", linked: true, program_id: "swimming", centre_id: "cedar",
            team_id: null, season: "Spring", year: 2026, weekday: 1, revision: 1,
            start_date: "2026-03-02", end_date: "2026-05-04", start_time: "10:00", end_time: "11:00",
        }], centres: [],
    });
    const current = auth as typeof auth & { capabilities?: { accountId: string } };
    current.capabilities = { accountId: "staff" };
    try {
        customRender(
            <MemoryRouter initialEntries={["/instructor/attendance?session=s1"]}>
                <InstructorLayout><p>Class content</p></InstructorLayout>
            </MemoryRouter>,
            { store: readyStore() },
        );
        expect(await screen.findByRole("link", { name: "Attendance" })).toHaveAttribute("aria-current", "page");
        expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
        expect(screen.queryByRole("link", { name: "Supervisor View" })).toBeNull();
        expect(screen.getByRole("link", { name: "Print" })).toHaveAttribute("href", "/instructor/print?session=s1");
        fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
        expect(screen.getByRole("main")).toHaveAttribute("inert");
        expect(screen.getByRole("complementary")).toContainElement(screen.getByRole("button", { name: "Night swim" }));
        expect(screen.getByRole("link", { name: "Change session" })).toHaveAttribute("href", "/");
        expect(screen.getByLabelText("Current session")).toHaveTextContent("Cedar");
        fireEvent.keyDown(window, { key: "Escape" });
        expect(screen.getByRole("main")).not.toHaveAttribute("inert");
        expect(screen.getByRole("button", { name: "Open menu" })).toHaveFocus();
    } finally {
        reads.mockRestore();
        mine.mockRestore();
        delete current.capabilities;
        sessionStorage.removeItem("instructor-session:staff");
    }
});
