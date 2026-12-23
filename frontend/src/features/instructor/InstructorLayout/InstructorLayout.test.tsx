import { fireEvent, screen } from "@testing-library/react";
import { customRender } from "../../../test/render";
import { installFakeBackend, jsonResponse } from "../../../test/fakeBackend";
import { readyStore } from "../../../test/readyStore";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as instructorReads from "../session/useInstructorReads";
import { sessionsApi } from "../../../lib/serverApi";
import InstructorLayout from "./InstructorLayout.component";
const auth = vi.hoisted(() => ({
    user: { id: "staff" },
    capabilities: { accountId: "staff" } as { accountId: string } | undefined,
    loading: false,
    workflowCapabilities: { instructor: true, supervisor: true },
    signOut: vi.fn(),
}));
vi.mock("../../../app/providers/AuthContext", () => ({ useAuth: () => auth }));
const sessionId = "00000000-0000-4000-8000-000000000001";
let backend: ReturnType<typeof installFakeBackend>;

beforeEach(() => {
    sessionStorage.clear();
    auth.user = { id: "staff" };
    auth.capabilities = { accountId: "staff" };
    auth.workflowCapabilities = { instructor: true, supervisor: false };
    backend = installFakeBackend();
    backend.route("GET /api/instructor/sessions", () => jsonResponse({ sessions: [] }));
    backend.route(`GET /api/instructor/sessions?classesFor=${sessionId}`, () =>
        jsonResponse({
            sessions: [
                {
                    id: sessionId,
                    location: "Cedar",
                    session_day: "Mo",
                    session_season: "Spring",
                    session_year: 2026,
                    start_date: null,
                    end_date: null,
                    weeks: [],
                },
            ],
            classes: [],
        }),
    );
});
afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
});

it("links every teaching destination to the selected session using one assignment read", async () => {
    customRender(
        <MemoryRouter initialEntries={[`/instructor/my-classes?session=${sessionId}`]}>
            <InstructorLayout>
                <p>Class content</p>
            </InstructorLayout>
        </MemoryRouter>,
        { store: readyStore() },
    );
    expect(await screen.findByText("Class content")).toBeVisible();
    for (const [label, path] of [
        ["My Classes", "my-classes"],
        ["Lesson Plans", "lesson-plans"],
        ["Activity Library", "activity-library"],
        ["Attendance", "attendance"],
        ["Print", "print"],
        ["Coverage", "coverage"],
    ]) {
        expect(screen.getByRole("link", { name: label })).toHaveAttribute(
            "href",
            `/instructor/${path}?session=${sessionId}`,
        );
    }
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "Tablet Delivery" })).toHaveAttribute("href", "/device-exports");
    expect(screen.getByRole("button", { name: "Logout" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /lock workspace|unlock/i })).toBeNull();
    expect(backend.calls).toHaveLength(1);
});

it.each([undefined, { accountId: "different" }])(
    "blocks an absent or mismatched account before loading assignments",
    (capabilities) => {
        auth.capabilities = capabilities;
        customRender(
            <MemoryRouter initialEntries={["/instructor/my-classes"]}>
                <InstructorLayout>
                    <p>Private class content</p>
                </InstructorLayout>
            </MemoryRouter>,
            { store: readyStore() },
        );
        expect(screen.getByText("Instructor access unavailable")).toBeVisible();
        expect(screen.queryByText("Private class content")).toBeNull();
        expect(backend.calls).toEqual([]);
    },
);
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
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByRole("button", { name: "Open menu" })).toHaveAttribute("aria-expanded", "false");
});

it.each(["/instructor/coverage/", "/Instructor/Activity-Library/"])(
    "shows %s without a selected session",
    (path) => {
        customRender(
            <MemoryRouter initialEntries={[path]}>
                <InstructorLayout>
                    <p>Independent page</p>
                </InstructorLayout>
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
        sessions: async () => ({
            sessions: [
                {
                    id: "s1",
                    location: "Cedar",
                    session_day: "Mo",
                    session_season: "Spring",
                    session_year: 2026,
                    start_date: null,
                    end_date: null,
                    weeks: [],
                },
            ],
        }),
        classes: async () => [],
    });
    const mine = vi.spyOn(sessionsApi, "mine").mockResolvedValue({
        sessions: [
            {
                id: "s1",
                access: "oversight",
                linked: true,
                program_id: "swimming",
                centre_id: "cedar",
                team_id: null,
                season: "Spring",
                year: 2026,
                weekday: 1,
                revision: 1,
                start_date: "2026-03-02",
                end_date: "2026-05-04",
                start_time: "10:00",
                end_time: "11:00",
            },
        ],
        centres: [],
    });
    auth.workflowCapabilities = { instructor: true, supervisor: true };
    try {
        customRender(
            <MemoryRouter initialEntries={["/instructor/attendance?session=s1"]}>
                <InstructorLayout>
                    <p>Class content</p>
                </InstructorLayout>
            </MemoryRouter>,
            { store: readyStore() },
        );
        expect(await screen.findByRole("link", { name: "Attendance" })).toHaveAttribute(
            "aria-current",
            "page",
        );
        expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
        expect(screen.queryByRole("link", { name: "Supervisor View" })).toBeNull();
        expect(screen.getByRole("link", { name: "Print" })).toHaveAttribute(
            "href",
            "/instructor/print?session=s1",
        );
        fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
        expect(screen.getByRole("main")).toHaveAttribute("inert");
        expect(screen.getByRole("complementary")).toContainElement(
            screen.getByRole("button", { name: "Night swim" }),
        );
        expect(screen.getByRole("link", { name: "Change session" })).toHaveAttribute("href", "/");
        expect(screen.getByLabelText("Current session")).toHaveTextContent("Cedar");
        fireEvent.keyDown(window, { key: "Escape" });
        expect(screen.getByRole("main")).not.toHaveAttribute("inert");
        expect(screen.getByRole("button", { name: "Open menu" })).toHaveFocus();
    } finally {
        reads.mockRestore();
        mine.mockRestore();
        sessionStorage.removeItem("instructor-session:staff");
    }
});
