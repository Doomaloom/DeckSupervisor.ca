import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { customRender } from "../../../test/render";
import { beginRosterImport } from "../../../shared/rosters/privateRoster";
import DashboardPage from "./Dashboard.component";

const mocks = vi.hoisted(() => ({
    useAuth: vi.fn(),
    roster: vi.fn(), csv: vi.fn(), day: vi.fn(), session: vi.fn(),
    workspace: vi.fn(),
    mine: vi.fn(),
    fetchInstructorSessions: vi.fn(),
}));

vi.mock("../../../app/providers/DayContext", () => ({ useDay: () => ({ setSelectedDay: mocks.day }) }));
vi.mock("../../../app/providers/PrivateWorkspaceContext", () => ({ usePrivateWorkspace: mocks.workspace, registerWorkspaceClass: vi.fn() }));
vi.mock("../../../app/csv-import/CsvImportFlowContext", () => ({ useCsvImportFlow: () => ({ requestCsvFile: mocks.csv }) }));
vi.mock("../../../shared/rosters/privateRoster", async original => ({
    ...await original<typeof import("../../../shared/rosters/privateRoster")>(), loadRostersFromWorkspace: mocks.roster,
}));
vi.mock("../../../lib/storage/sessionStorage", async importOriginal => ({
    ...await importOriginal<typeof import("../../../lib/storage/sessionStorage")>(), setCurrentSessionId: mocks.session,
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

function Destination() {
    const { pathname, search } = useLocation();
    return <output aria-label="Destination">{pathname + search}</output>;
}

function renderDashboard() {
    return customRender(
        <MemoryRouter initialEntries={["/"]}>
            <Destination />
            <DashboardPage />
        </MemoryRouter>,
    );
}

describe("SwimmingDashboard (capability-driven Dashboard)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.workspace.mockImplementation(() => ({ accountId: mocks.useAuth().user.id, isLocked: false }));
        mocks.roster.mockReset();
        mocks.useAuth.mockReset();
        mocks.mine.mockReset().mockResolvedValue({ sessions: [] });
        mocks.fetchInstructorSessions.mockReset();
    });

    afterEach(() => {
        vi.useRealTimers();
        cleanup();
    });

    it("plain instructor can upload CSV and checks for owned sessions", async () => {
        mocks.useAuth.mockReturnValue({
            user: { id: "user-1" },
            profile: { id: "user-1" },
            loading: false,
            capabilities: capsBase,
            workflowCapabilities: { instructor: true, supervisor: false },
        });
        mocks.fetchInstructorSessions.mockResolvedValue({ sessions: [] });

        renderDashboard();

        expect(await screen.findByText(/Upload a CSV to get started/)).toBeInTheDocument();
        expect(mocks.mine).toHaveBeenCalled();
        expect(screen.queryByRole("link", { name: "Manage Sessions" })).toBeNull();
        expect(screen.queryByRole("link", { name: "New Session" })).toBeNull();
        expect(screen.queryByRole("link", { name: /Instructor workspace/ })).toBeNull();
    });

    it("plain instructor lists assigned sessions linking directly to /instructor/my-classes", async () => {
        mocks.useAuth.mockReturnValue({
            user: { id: "user-1" },
            profile: { id: "user-1" },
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
                    start_date: "2099-01-05",
                    end_date: "2099-03-02",
                    weeks: ["2099-01-05"],
                    session_start_time24: "09:00",
                    session_end_time24: "11:00",
                },
            ],
        });

        renderDashboard();

        mocks.roster.mockResolvedValue({ sessionId: "sess-inst-1" });
        fireEvent.click(await screen.findByRole("button", { name: /Monday · Winter 2026/i }));
        await waitFor(() => expect(mocks.session).toHaveBeenCalledWith("sess-inst-1"));
        expect(mocks.day).toHaveBeenCalledWith("Mo");
        expect(screen.getByLabelText("Destination")).toHaveTextContent("/instructor/my-classes?session=sess-inst-1");
        expect(screen.getByText("Cedar Pool")).toBeInTheDocument();
        expect(mocks.mine).toHaveBeenCalled();
    });

    it("supervisor sees accessible sessions with access badges and no workspace switcher", async () => {
        mocks.useAuth.mockReturnValue({
            user: { id: "user-sup" },
            profile: { id: "user-sup" },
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
                    start_date: "2099-01-06",
                    end_date: "2099-03-03",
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
                    start_date: "2099-01-10",
                    end_date: "2099-03-07",
                    start_time: "13:00:00",
                    end_time: "15:00:00",
                    revision: 2,
                    access: "oversight",
                },
            ],
        });
        mocks.fetchInstructorSessions.mockResolvedValue({ sessions: [] });

        renderDashboard();

        const supSection = screen.getByRole("region", { name: "Active sessions" });
        expect(await within(supSection).findByText("Responsible")).toBeInTheDocument();
        expect(within(supSection).getByText("Oversight")).toBeInTheDocument();
        expect(within(supSection).getByText("Cedar Centre")).toBeInTheDocument();
        expect(within(supSection).getByText("Lake Centre")).toBeInTheDocument();

        mocks.roster.mockResolvedValue({ sessionId: "s-1" });
        fireEvent.click(within(supSection).getByRole("button", { name: /Tuesday · Winter 2026/i }));
        await waitFor(() => expect(mocks.day).toHaveBeenCalledWith("Tu"));
        expect(mocks.session).toHaveBeenCalledWith("s-1");
        expect(screen.getByLabelText("Destination")).toHaveTextContent("/session?open=1");
        expect(screen.queryByRole("link", { name: /Switch to Instructor workspace/ })).toBeNull();
        expect(screen.queryByRole("link", { name: /Manage Sessions|New Session|Staff Management|My Account/ })).toBeNull();
    });

    it("clears prior user session state when userId changes", async () => {
        mocks.useAuth.mockReturnValue({
            user: { id: "user-a" },
            profile: { id: "user-a" },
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
                    start_date: "2099-04-01",
                    end_date: "2099-06-01",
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
            profile: { id: "user-b" },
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

    it("does not call instructor or supervisor session endpoints for an unconfirmed account, and shows centre_name for cross-centre sessions", async () => {
        mocks.useAuth.mockReturnValue({
            user: { id: "user-unconfirmed" },
            profile: { id: "user-unconfirmed" },
            loading: false,
            capabilities: { ...capsBase, accountId: "user-unconfirmed", emailConfirmed: false, roles: [] },
            workflowCapabilities: { instructor: false, supervisor: false },
        });

        const { rerender } = renderDashboard();
        expect(screen.getByText("Confirm your email and sign in again to create or open swimming sessions.")).toBeVisible();
        expect(screen.getByRole("button", { name: "Watch tutorials" })).toBeVisible();
        expect(screen.queryByRole("link")).toBeNull();
        expect(screen.queryByText("Instructor Dashboard")).toBeNull();
        expect(mocks.fetchInstructorSessions).not.toHaveBeenCalled();
        expect(mocks.mine).not.toHaveBeenCalled();

        mocks.useAuth.mockReturnValue({
            user: { id: "user-cross" },
            profile: { id: "user-cross" },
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
                    start_date: "2099-09-10",
                    end_date: "2099-11-19",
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
    it("reopens a past owned session without any programme roles", async () => {
        mocks.useAuth.mockReturnValue({
            user: { id: "user-1" },
            profile: { id: "user-1" },
            loading: false,
            capabilities: { ...capsBase, roles: [] },
            workflowCapabilities: { instructor: false, supervisor: false },
        });
        mocks.mine.mockResolvedValue({ sessions: [
            { id: "owned", weekday: 1, centre_name: "Old Pool", access: "responsible", finalLessonEnd: "2020-01-01T19:00:00Z" },
            { id: "unknown", weekday: 1, centre_name: "Unknown Pool" },
        ] });
        mocks.roster.mockResolvedValue({ sessionId: "owned" });
        renderDashboard();
        expect(await screen.findByText(/Upload a CSV to get started/)).toBeVisible();
        expect(screen.getByRole("button", { name: "Upload CSV" })).toBeVisible();
        fireEvent.click(screen.getByRole("link", { name: "View past sessions" }));
        fireEvent.click(await screen.findByRole("button", { name: /Supervisor.*Old Pool/ }));
        await waitFor(() => expect(screen.getByLabelText("Destination")).toHaveTextContent("/session?open=1"));
        expect(mocks.fetchInstructorSessions).not.toHaveBeenCalled();
    });

    it.each([true, false])("expires only temporary instructor links with supervisor access %s", async (supervisor) => {
        vi.useFakeTimers();
        try {
            mocks.useAuth.mockReturnValue({
                user: { id: "user-1" },
                profile: { id: "user-1" },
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
            expect(screen.getByRole("button", { name: /Temporary Pool/ })).toBeVisible();
            await act(async () => { vi.advanceTimersByTime(1); });
            expect(screen.queryByText("Temporary Pool")).toBeNull();
            expect(screen.getByRole("button", { name: /Permanent Pool/ })).toBeVisible();
            await act(async () => { vi.advanceTimersByTime(60_000); });
            expect(mocks.fetchInstructorSessions).toHaveBeenCalledTimes(2);
            expect(mocks.mine).toHaveBeenCalledTimes(2);
        } finally {
            vi.useRealTimers();
        }
    });

    it("removes a temporary-only session at its coverage deadline", async () => {
        vi.useFakeTimers();
        try {
            mocks.useAuth.mockReturnValue({
                user: { id: "user-1" },
                profile: { id: "user-1" },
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

describe("Home session entry", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.useAuth.mockReturnValue({
            user: { id: "user-1" },
            profile: { id: "user-1" }, capabilities: capsBase,
            workflowCapabilities: { instructor: true, supervisor: true },
        });
        mocks.workspace.mockReturnValue({ accountId: "user-1", isLocked: false });
        mocks.fetchInstructorSessions.mockResolvedValue({ sessions: [
            { id: "a", session_day: "Monday", location: "Duplicate Pool" },
            { id: "b", session_day: "Wednesday", location: "Teaching Pool" },
        ] });
        mocks.mine.mockResolvedValue({ sessions: [
            { id: "a", weekday: 1, centre_name: "Supervised Pool", access: "responsible" },
            { id: "b", weekday: 3, centre_name: "Linked Pool", access: "linked" },
        ] });
    });
    afterEach(() => { cleanup(); vi.useRealTimers(); });

    it("uses one role per session and targets only the requested roster", async () => {
        mocks.roster.mockResolvedValue({ sessionId: "a" });
        renderDashboard();
        const card = await screen.findByRole("button", { name: /Instructor.*Teaching Pool/ });
        expect(screen.getByRole("button", { name: /Supervisor.*Supervised Pool/ })).toBeVisible();
        expect(screen.queryByText(/Duplicate Pool|Linked Pool/)).toBeNull();
        fireEvent.click(card);
        fireEvent.click(await screen.findByRole("button", { name: "Upload session CSV" }));
        expect(mocks.roster).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "b" }));
        expect(mocks.session).not.toHaveBeenCalled();
        const target = mocks.csv.mock.calls[0][0];
        expect(target.sessionId).toBe("b");
        expect(target.expectedRole).toBe("Instructor");
        act(() => target.onImported());
        expect(mocks.session).toHaveBeenCalledWith("b");
        expect(mocks.day).toHaveBeenCalledWith("We");
    });

    it("opens the selected session automatically when the signed-in account’s roster is ready", async () => {
        mocks.workspace.mockReturnValue({ accountId: "user-1", isLocked: true, state: "preparing" });
        mocks.roster.mockResolvedValue({ sessionId: "b" });
        const { rerender } = renderDashboard();
        fireEvent.click(await screen.findByRole("button", { name: /Teaching Pool.*Open session/ }));
        expect(mocks.roster).not.toHaveBeenCalled();

        mocks.workspace.mockReturnValue({ accountId: "user-1", isLocked: false });
        rerender(<MemoryRouter><Destination /><DashboardPage /></MemoryRouter>);
        await waitFor(() => expect(mocks.session).toHaveBeenCalledWith("b"));
        expect(mocks.csv).not.toHaveBeenCalled();
    });

    it("waits for roster access and allows cancellation", async () => {
        mocks.workspace.mockReturnValue({ accountId: "user-1", isLocked: true, state: "preparing" });
        renderDashboard();
        fireEvent.click(await screen.findByRole("button", { name: /Teaching Pool/ }));
        expect(screen.getByText("Loading roster…")).toBeVisible();
        expect(screen.queryByText(/unlock/i)).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
        expect(mocks.roster).not.toHaveBeenCalled();
        expect(mocks.csv).not.toHaveBeenCalled();
        expect(mocks.session).not.toHaveBeenCalled();
    });

    it("does not expose an unverified assignment if supervisor discovery fails", async () => {
        mocks.mine.mockRejectedValueOnce(new Error("offline"));
        renderDashboard();
        fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
        expect(screen.queryByText("Duplicate Pool")).toBeNull();
        expect(await screen.findByText("Supervised Pool")).toBeVisible();
        expect(mocks.roster).not.toHaveBeenCalled();
    });

    it("prefers teaching to oversight and opens pure oversight without a private check", async () => {
        mocks.mine.mockResolvedValue({ sessions: [
            { id: "b", weekday: 3, centre_name: "Oversight Pool", access: "oversight", linked: true },
            { id: "c", weekday: 2, centre_name: "Management Pool", access: "oversight" },
        ] });
        renderDashboard();
        expect(await screen.findByRole("button", { name: /Instructor.*Teaching Pool/ })).toBeVisible();
        fireEvent.click(screen.getByRole("button", { name: /Management Pool/ }));
        expect(mocks.session).toHaveBeenCalledWith("c");
        expect(screen.getByLabelText("Destination")).toHaveTextContent("/manage-sessions?session=c");
        expect(mocks.roster).not.toHaveBeenCalled();
        expect(mocks.csv).not.toHaveBeenCalled();
    });

    it.each([
        ["Supervised Pool", "a", ["a"]],
        ["Teaching Pool", "b", ["one", "two"]],
    ] as const)("loads phone preview swimmers into the private workspace for %s", async (pool, sessionId, keys) => {
        vi.stubEnv("VITE_SYNTHETIC_AUTH", "true");
        vi.stubEnv("VITE_PHONE_FIXTURE", "demo");
        const putRoster = vi.fn();
        mocks.workspace.mockReturnValue({ accountId: "user-1", isLocked: false, putRoster });
        mocks.roster.mockResolvedValue(null);
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
            instructor: "Jordan", accountIds: ["user-1"], sessionId,
            classes: ["one", "two"].map(class_id => ({
                class_id, code: class_id, level: "Splash 1", students: [{ name: "Sam", enrolment_id: class_id }],
            })),
        })));
        try {
            renderDashboard();
            fireEvent.click(await screen.findByRole("button", { name: new RegExp(pool) }));
            await waitFor(() => expect(mocks.session).toHaveBeenCalledWith(sessionId));
            expect(putRoster.mock.calls.map(([key]) => key)).toEqual(keys);
            expect(putRoster.mock.calls.flatMap(([, value]) => value.students.map((s: { id: string }) => s.id)))
                .toEqual(["one", "two"]);
            expect(putRoster.mock.calls[0][1].students[0].instructor).toBe("Jordan");
        } finally {
            vi.unstubAllEnvs();
            vi.unstubAllGlobals();
        }
    });

    it.each([
        ["false", "demo", "a", "user-1", 0],
        ["true", "", "a", "user-1", 0],
        ["true", "demo", "other", "user-1", 1],
        ["true", "demo", "html", "user-1", 1],
        ["true", "demo", "a", "other", 1],
    ] as const)("rejects a mismatched preview context (%s, %s, %s, %s)", async (synthetic, password, sessionId, id, calls) => {
        vi.stubEnv("VITE_SYNTHETIC_AUTH", synthetic);
        vi.stubEnv("VITE_PHONE_FIXTURE", password);
        const putRoster = vi.fn();
        mocks.workspace.mockReturnValue({ accountId: "user-1", isLocked: false, putRoster });
        mocks.roster.mockResolvedValue(null);
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(sessionId === "html" ? new Response("<html></html>", { headers: { "Content-Type": "text/html" } }) : Response.json({ accountIds: [id], sessionId, classes: [] })));
        try {
            renderDashboard();
            fireEvent.click(await screen.findByRole("button", { name: /Supervised Pool/ }));
            expect(await screen.findByRole("button", { name: "Claim a shared roster" })).toBeVisible();
            expect(fetch).toHaveBeenCalledTimes(calls);
            expect(putRoster).not.toHaveBeenCalled();
        } finally {
            vi.unstubAllEnvs();
            vi.unstubAllGlobals();
        }
    });

    it.each(["Supervised Pool", "Teaching Pool"])("opens the exact missing session for a claim at %s", async pool => {
        mocks.roster.mockResolvedValue(null);
        renderDashboard();
        fireEvent.click(await screen.findByRole("button", { name: new RegExp(pool) }));
        fireEvent.click(await screen.findByRole("button", { name: "Claim a shared roster" }));
        expect(mocks.session).toHaveBeenCalledWith(pool === "Supervised Pool" ? "a" : "b");
        expect(screen.getByLabelText("Destination").textContent).toBe(pool === "Supervised Pool" ? "/session?open=1" : "/instructor/my-classes?session=b");
        expect(mocks.csv).not.toHaveBeenCalled();
    });

    it("requires CSV recovery on Home after an interrupted upload", async () => {
        mocks.roster.mockResolvedValue(null);
        renderDashboard();
        fireEvent.click(await screen.findByRole("button", { name: /Supervised Pool/ }));
        await screen.findByRole("button", { name: "Claim a shared roster" });
        const partial = beginRosterImport("a");
        try {
            act(() => partial.fail());
            expect(screen.getByText(/last import was interrupted/)).toBeVisible();
            expect(screen.queryByRole("button", { name: "Claim a shared roster" })).toBeNull();
            expect(screen.getByRole("button", { name: "Upload session CSV" })).toBeVisible();
        } finally {
            partial.finish();
        }
    });

    it("explains an unavailable archive while allowing an ended session to import", async () => {
        mocks.mine.mockResolvedValue({ sessions: [
            { id: "a", weekday: 1, centre_name: "Archive Pool", access: "responsible", archived_at: "2026-01-01" },
            { id: "c", weekday: 3, centre_name: "Ended Pool", access: "responsible", finalLessonEnd: "2020-02-12T19:00:00Z" },
        ] });
        mocks.roster.mockResolvedValue(null);
        renderDashboard();
        fireEvent.click(screen.getByRole("link", { name: "View past sessions" }));
        fireEvent.click(await screen.findByRole("button", { name: /Archive Pool/ }));
        expect(await screen.findByText(/CSV uploads are unavailable/)).toBeVisible();
        expect(screen.queryByRole("button", { name: "Upload session CSV" })).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: /Ended Pool/ }));
        fireEvent.click(await screen.findByRole("button", { name: "Upload session CSV" }));
        expect(mocks.csv).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "c", expectedRole: "Supervisor" }));
        mocks.roster.mockResolvedValue({ sessionId: "a" });
        fireEvent.click(screen.getByRole("button", { name: /Archive Pool/ }));
        await waitFor(() => expect(mocks.session).toHaveBeenCalledWith("a"));
    });

    it("rechecks a remaining linked class at coverage expiry and refreshes on resume", async () => {
        vi.useFakeTimers();
        mocks.mine.mockResolvedValue({ sessions: [] });
        mocks.fetchInstructorSessions.mockResolvedValueOnce({ sessions: [
            { id: "b", session_day: "Wednesday", location: "Covered Pool", windowEnd: new Date(Date.now() + 10).toISOString() },
        ] });
        await act(async () => { renderDashboard(); });
        expect(screen.getByText("Covered Pool")).toBeVisible();
        await act(async () => { vi.advanceTimersByTime(10); });
        expect(screen.queryByText("Covered Pool")).toBeNull();
        expect(screen.getByText("Teaching Pool")).toBeVisible();
        mocks.fetchInstructorSessions.mockResolvedValue({ sessions: [] });
        await act(async () => { window.dispatchEvent(new Event("focus")); });
        expect(screen.queryByText("Teaching Pool")).toBeNull();
    });

    it("uses authoritative lesson ends for each feed and weekday fallback for an unmaterialized term", async () => {
        vi.useFakeTimers();
        const finalLessonEnd = "2026-01-12T15:00:00Z";
        vi.setSystemTime(Date.parse(finalLessonEnd) - 1);
        mocks.mine.mockResolvedValue({ sessions: [
            { id: "a", weekday: 1, centre_name: "Earlier Pool", access: "responsible", finalLessonEnd, end_date: "2026-01-18", end_time: "11:00" },
            { id: "c", weekday: 1, centre_name: "Monday Pool", access: "responsible", end_date: "2026-01-18", end_time: "11:00" },
        ] });
        mocks.fetchInstructorSessions.mockResolvedValue({ sessions: [
            { id: "b", session_day: "Monday", location: "Teaching Pool", finalLessonEnd, end_date: "2026-01-18", session_end_time24: "12:00" },
        ] });
        await act(async () => { renderDashboard(); });
        expect(screen.getByText("Earlier Pool")).toBeVisible();
        expect(screen.getByText("Teaching Pool")).toBeVisible();
        await act(async () => { vi.advanceTimersByTime(1); });
        expect(screen.queryByText("Earlier Pool")).toBeNull();
        expect(screen.queryByText("Teaching Pool")).toBeNull();
        expect(screen.getByText("Monday Pool")).toBeVisible();
        await act(async () => { vi.advanceTimersByTime(3_600_000); });
        expect(screen.queryByText("Monday Pool")).toBeNull();
    });

    it.each([
        ["2026-01-12", "16:00:00"],
        ["2026-07-13", "15:00:00"],
    ])("moves to Past at Toronto lesson end on %s and remains accessible", async (date, utc) => {
        vi.useFakeTimers();
        vi.setSystemTime(Date.parse(date + "T" + utc + "Z") - 1000);
        mocks.mine.mockResolvedValue({ sessions: [
            { id: "a", weekday: 1, centre_name: "Final Pool", access: "responsible", end_date: date, end_time: "11:00:00" },
            { id: "old", weekday: 1, centre_name: "Archived Pool", access: "responsible", archived_at: date },
        ] });
        mocks.roster.mockResolvedValue({ sessionId: "a" });
        await act(async () => { renderDashboard(); });
        expect(screen.getByText("Final Pool")).toBeVisible();
        expect(screen.queryByText("Archived Pool")).toBeNull();
        await act(async () => { vi.advanceTimersByTime(1000); });
        expect(screen.queryByText("Final Pool")).toBeNull();
        fireEvent.click(screen.getByRole("link", { name: "View past sessions" }));
        expect(screen.getByText("Archived Pool")).toBeVisible();
        await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Final Pool/ })); });
        expect(mocks.session).toHaveBeenCalledWith("a");
        expect(mocks.mine).toHaveBeenCalledOnce();
    });
});
