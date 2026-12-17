import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { customRender } from "../../../test/render";
import DashboardPage from "./Dashboard.component";

const mocks = vi.hoisted(() => ({
    useAuth: vi.fn(),
    mine: vi.fn(),
    fetchInstructorSessions: vi.fn(),
}));

vi.mock("../../../app/providers/AuthContext", () => ({
    useAuth: mocks.useAuth,
}));

vi.mock("../../../lib/serverApi", async () => {
    const actual = await vi.importActual<typeof import("../../../lib/serverApi")>(
        "../../../lib/serverApi",
    );
    return {
        ...actual,
        fetchInstructorSessions: mocks.fetchInstructorSessions,
        sessionsApi: {
            ...actual.sessionsApi,
            mine: mocks.mine,
        },
    };
});

const capsBase = {
    accountId: "user-1",
    emailConfirmed: true,
    roles: [{ role: "instructor", programId: null, scopes: [] }],
    designations: [],
    staffLinked: false,
};

function renderDashboard() {
    return customRender(
        <MemoryRouter initialEntries={["/"]}>
            <DashboardPage />
        </MemoryRouter>,
    );
}

describe("SwimmingDashboard (capability-driven Dashboard)", () => {
    beforeEach(() => {
        mocks.useAuth.mockReset();
        mocks.mine.mockReset();
        mocks.fetchInstructorSessions.mockReset();
    });

    afterEach(() => {
        cleanup();
    });

    it("plain instructor sees empty state and never calls supervisor session endpoints", async () => {
        mocks.useAuth.mockReturnValue({
            user: { id: "user-1" },
            accountType: null,
            loading: false,
            capabilities: capsBase,
            workflowCapabilities: { instructor: true, supervisor: false },
        });
        mocks.fetchInstructorSessions.mockResolvedValue({ sessions: [] });

        renderDashboard();

        expect(await screen.findByText("No shifts assigned yet.")).toBeInTheDocument();
        expect(mocks.mine).not.toHaveBeenCalled();
        expect(screen.queryByRole("link", { name: "Manage Sessions" })).toBeNull();
        expect(screen.queryByRole("link", { name: "New Session" })).toBeNull();
        expect(screen.getByRole("link", { name: "Open Instructor workspace" })).toHaveAttribute(
            "href",
            "/instructor",
        );
    });

    it("plain instructor lists assigned sessions linking directly to /instructor/my-classes", async () => {
        mocks.useAuth.mockReturnValue({
            user: { id: "user-1" },
            accountType: null,
            loading: false,
            capabilities: capsBase,
            workflowCapabilities: { instructor: true, supervisor: false },
        });
        mocks.fetchInstructorSessions.mockResolvedValue({
            sessions: [
                {
                    id: "sess-inst-1",
                    session_day: "Mo",
                    session_season: "Winter",
                    session_year: 2026,
                    location: "Cedar Pool",
                    start_date: "2026-01-05",
                    end_date: "2026-03-02",
                    weeks: ["2026-01-05"],
                    session_start_time24: "09:00",
                    session_end_time24: "11:00",
                },
            ],
        });

        renderDashboard();

        const link = await screen.findByRole("link", { name: /Monday Winter 2026/i });
        expect(link).toHaveAttribute("href", "/instructor/my-classes?session=sess-inst-1");
        expect(screen.getByText("Cedar Pool")).toBeInTheDocument();
        expect(mocks.mine).not.toHaveBeenCalled();
    });

    it("supervisor sees accessible sessions with access badges and workspace switcher", async () => {
        mocks.useAuth.mockReturnValue({
            user: { id: "user-sup" },
            accountType: null,
            loading: false,
            capabilities: {
                ...capsBase,
                accountId: "user-sup",
                designations: [{ programId: "00000000-0000-0000-0000-000000005001" }],
            },
            workflowCapabilities: { instructor: true, supervisor: true },
        });
        mocks.mine.mockResolvedValue({
            centres: [
                { id: "c-1", name: "Cedar Centre" },
                { id: "c-2", name: "Lake Centre" },
            ],
            sessions: [
                {
                    id: "s-1",
                    program_id: "00000000-0000-0000-0000-000000005001",
                    centre_id: "c-1",
                    team_id: null,
                    season: "Winter",
                    year: 2026,
                    weekday: 2,
                    start_date: "2026-01-06",
                    end_date: "2026-03-03",
                    start_time: "09:00:00",
                    end_time: "11:30:00",
                    revision: 1,
                    access: "responsible",
                },
                {
                    id: "s-2",
                    program_id: "00000000-0000-0000-0000-000000005001",
                    centre_id: "c-2",
                    team_id: null,
                    season: "Winter",
                    year: 2026,
                    weekday: 6,
                    start_date: "2026-01-10",
                    end_date: "2026-03-07",
                    start_time: "13:00:00",
                    end_time: "15:00:00",
                    revision: 2,
                    access: "oversight",
                },
            ],
        });
        mocks.fetchInstructorSessions.mockResolvedValue({ sessions: [] });

        renderDashboard();

        const supSection = screen.getByRole("region", { name: "Accessible Sessions" });
        expect(await within(supSection).findByText("Responsible")).toBeInTheDocument();
        expect(within(supSection).getByText("Oversight")).toBeInTheDocument();
        expect(within(supSection).getByText("Cedar Centre")).toBeInTheDocument();
        expect(within(supSection).getByText("Lake Centre")).toBeInTheDocument();

        const sessionLink = within(supSection).getByRole("link", { name: /Tuesday Winter 2026/i });
        expect(sessionLink).toHaveAttribute("href", "/manage-sessions?session=s-1");

        expect(screen.getByRole("link", { name: "Switch to Instructor workspace" })).toHaveAttribute(
            "href",
            "/instructor",
        );
        expect(screen.getByRole("link", { name: "Manage Sessions" })).toHaveAttribute(
            "href",
            "/manage-sessions",
        );
        expect(screen.getByRole("link", { name: "New Session" })).toHaveAttribute(
            "href",
            "/manage-sessions?new=1",
        );
        expect(screen.getByText("No shifts assigned yet.")).toBeInTheDocument();
    });

    it("clears prior user session state when userId changes", async () => {
        mocks.useAuth.mockReturnValue({
            user: { id: "user-a" },
            accountType: null,
            loading: false,
            capabilities: {
                ...capsBase,
                accountId: "user-a",
                designations: [{ programId: "00000000-0000-0000-0000-000000005001" }],
            },
            workflowCapabilities: { instructor: false, supervisor: true },
        });
        mocks.mine.mockResolvedValueOnce({
            centres: [{ id: "c-1", name: "User A Pool" }],
            sessions: [
                {
                    id: "sa-1",
                    program_id: "00000000-0000-0000-0000-000000005001",
                    centre_id: "c-1",
                    team_id: null,
                    season: "Spring",
                    year: 2026,
                    weekday: 1,
                    start_date: "2026-04-01",
                    end_date: "2026-06-01",
                    start_time: "09:00",
                    end_time: "10:00",
                    revision: 1,
                    access: "responsible",
                },
            ],
        });

        const { rerender } = renderDashboard();
        expect(await screen.findByText("User A Pool")).toBeInTheDocument();

        mocks.useAuth.mockReturnValue({
            user: { id: "user-b" },
            accountType: null,
            loading: false,
            capabilities: {
                ...capsBase,
                accountId: "user-b",
                designations: [{ programId: "00000000-0000-0000-0000-000000005001" }],
            },
            workflowCapabilities: { instructor: false, supervisor: true },
        });
        mocks.mine.mockResolvedValueOnce({
            centres: [{ id: "c-2", name: "User B Pool" }],
            sessions: [],
        });

        rerender(
            <MemoryRouter initialEntries={["/"]}>
                <DashboardPage />
            </MemoryRouter>,
        );

        await waitFor(() => expect(screen.queryByText("User A Pool")).toBeNull());
        expect(await screen.findByText(/No active sessions yet/)).toBeInTheDocument();
    });

    it("does not call instructor or supervisor session endpoints when both capabilities are false, and shows centre_name for cross-centre sessions", async () => {
        mocks.useAuth.mockReturnValue({
            user: { id: "user-unconfirmed" },
            accountType: null,
            loading: false,
            capabilities: { ...capsBase, accountId: "user-unconfirmed", emailConfirmed: false, roles: [] },
            workflowCapabilities: { instructor: false, supervisor: false },
        });

        const { rerender } = renderDashboard();
        expect(screen.getByRole("link", { name: "My Account" })).toHaveAttribute("href", "/account");
        expect(screen.queryByRole("link", { name: /Instructor|Staff Management|Manage Sessions/ })).toBeNull();
        expect(screen.queryByText("Instructor Dashboard")).toBeNull();
        expect(mocks.fetchInstructorSessions).not.toHaveBeenCalled();
        expect(mocks.mine).not.toHaveBeenCalled();

        mocks.useAuth.mockReturnValue({
            user: { id: "user-cross" },
            accountType: null,
            loading: false,
            capabilities: {
                ...capsBase,
                accountId: "user-cross",
                designations: [{ programId: "00000000-0000-0000-0000-000000005001" }],
            },
            workflowCapabilities: { instructor: false, supervisor: true },
        });
        mocks.mine.mockResolvedValueOnce({
            centres: [],
            sessions: [
                {
                    id: "s-cov",
                    program_id: "00000000-0000-0000-0000-000000005001",
                    centre_id: "c-remote",
                    centre_name: "Northside Pool",
                    team_id: null,
                    season: "Fall",
                    year: 2026,
                    weekday: 4,
                    start_date: "2026-09-10",
                    end_date: "2026-11-19",
                    start_time: "18:00:00",
                    end_time: "19:30:00",
                    revision: 1,
                    access: "covering",
                    supervisorWindowEnd: new Date(Date.now() + 60_000).toISOString(),
                },
            ],
        });

        rerender(
            <MemoryRouter initialEntries={["/"]}>
                <DashboardPage />
            </MemoryRouter>,
        );

        expect(await screen.findByText("Northside Pool")).toBeInTheDocument();
        expect(screen.getByText("Covering")).toBeInTheDocument();
        expect(screen.queryByRole("link", { name: /Instructor/ })).toBeNull();
        expect(screen.queryByText(/switch workspaces/)).toBeNull();
        expect(mocks.fetchInstructorSessions).not.toHaveBeenCalled();
    });
    it("offers staff management to a central admin without either workflow", () => {
        mocks.useAuth.mockReturnValue({
            user: { id: "user-1" },
            loading: false,
            capabilities: { ...capsBase, roles: [{ role: "central_admin", programId: null, scopes: [] }] },
            workflowCapabilities: { instructor: false, supervisor: false },
        });
        renderDashboard();
        expect(screen.getByRole("link", { name: "Staff Management" })).toHaveAttribute("href", "/staff");
        expect(screen.queryByRole("link", { name: /Instructor|Manage Sessions/ })).toBeNull();
        expect(mocks.fetchInstructorSessions).not.toHaveBeenCalled();
        expect(mocks.mine).not.toHaveBeenCalled();
    });

    it.each([true, false])("expires only temporary instructor links with supervisor access %s", async (supervisor) => {
        vi.useFakeTimers();
        try {
            mocks.useAuth.mockReturnValue({
                user: { id: "user-1" },
                loading: false,
                capabilities: capsBase,
                workflowCapabilities: { instructor: true, supervisor },
            });
            mocks.mine.mockResolvedValue({ sessions: [] });
            mocks.fetchInstructorSessions.mockResolvedValue({ sessions: [
                { id: "expired", location: "Past Pool", windowEnd: new Date(Date.now() - 1).toISOString() },
                { id: "temporary", location: "Temporary Pool", windowEnd: new Date(Date.now() + 1000).toISOString() },
                { id: "permanent", location: "Permanent Pool" },
            ] });
            await act(async () => { renderDashboard(); });
            expect(screen.queryByText("Past Pool")).toBeNull();
            await act(async () => { vi.advanceTimersByTime(999); });
            expect(screen.getByRole("link", { name: /Temporary Pool/ })).toBeVisible();
            await act(async () => { vi.advanceTimersByTime(1); });
            expect(screen.queryByText("Temporary Pool")).toBeNull();
            expect(screen.getByRole("link", { name: /Permanent Pool/ })).toBeVisible();
            expect(mocks.fetchInstructorSessions).toHaveBeenCalledOnce();
            expect(mocks.mine).toHaveBeenCalledTimes(supervisor ? 1 : 0);
        } finally {
            vi.useRealTimers();
        }
    });

    it("removes a temporary-only session at its coverage deadline", async () => {
        vi.useFakeTimers();
        try {
            mocks.useAuth.mockReturnValue({
                user: { id: "user-1" },
                loading: false,
                capabilities: capsBase,
                workflowCapabilities: { instructor: false, supervisor: true },
            });
            const expiry = new Date(Date.now() + 1000).toISOString();
            mocks.mine.mockResolvedValue({
                centres: [],
                sessions: [{
                    id: "covered-session",
                    centre_id: "centre-1",
                    centre_name: "Covered Centre",
                    access: "covering",
                    supervisorWindowEnd: expiry,
                    windowEnd: expiry,
                    weekday: 1,
                    start_time: "09:00:00",
                    end_time: "10:00:00",
                }],
            });

            await act(async () => { renderDashboard(); });
            expect(screen.getByText("Covered Centre")).toBeInTheDocument();
            await act(async () => { vi.advanceTimersByTime(1000); });
            expect(screen.queryByText("Covered Centre")).not.toBeInTheDocument();
        } finally {
            vi.useRealTimers();
        }
    });
});
