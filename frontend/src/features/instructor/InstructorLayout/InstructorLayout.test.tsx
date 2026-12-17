import { fireEvent, screen } from "@testing-library/react";
import { customRender } from "../../../test/render";
import { readyStore } from "../../../test/readyStore";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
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
