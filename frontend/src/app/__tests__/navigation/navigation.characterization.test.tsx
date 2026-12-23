import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT navigation behaviour of the real App on the real (jsdom) browser history:
// deep links, back/forward, reload (re-mount at the same URL) and the instructor ?session= deep link.
// ?share= and ?popout=1 are pinned in plannerQuery.characterization.test.tsx.

type AuthValue = {
    user: { id: string } | null;
    loading: boolean;
    isGuest: boolean;
    capabilities?: { accountId: string; emailConfirmed: boolean; roles: { role: string; programId: string; scopes: object[] }[] };
    workflowCapabilities: { instructor: boolean; supervisor: boolean };
};
const store = vi.hoisted(() => {
    let value: unknown;
    const listeners = new Set<() => void>();
    return {
        get: () => value,
        set(next: unknown) {
            value = next;
            listeners.forEach((l) => l());
        },
        subscribe(l: () => void) {
            listeners.add(l);
            return () => void listeners.delete(l);
        },
    };
});
const api = vi.hoisted(() => ({
    fetchInstructorSessions: vi.fn(),
    fetchInstructorClasses: vi.fn(),
    sessionsApi: { mine: vi.fn() },
    listRosterHandles: vi.fn(async (id: string) => [{ workId: id }]),
    loadRoster: vi.fn(async ({ workId }: { workId: string }) => ({ sessionId: workId, students: [] })),
}));

vi.mock("../../providers/AuthContext", async () => {
    const { useSyncExternalStore } = await import("react");
    return { useAuth: () => useSyncExternalStore(store.subscribe, store.get) as AuthValue };
});
vi.mock("../../../lib/serverApi", () => api);
vi.mock("../../providers/PrivateWorkspaceContext", () => ({
    usePrivateWorkspace: () => ({
        accountId: (store.get() as AuthValue).user?.id,
        state: "unlocked",
        isLocked: false,
        listRosterHandles: api.listRosterHandles,
        loadRoster: api.loadRoster,
    }),
}));
vi.mock("../../csv-import/CsvImportFlowContext", () => ({
    CsvImportFlowProvider: ({ children }: { children: React.ReactNode }) => <div data-testid="csv-provider">{children}</div>,
    useCsvImportFlow: () => ({ requestCsvFile: vi.fn() }),
}));
const page = vi.hoisted(() => (name: string) => ({ default: () => <p>{name}</p> }));
vi.mock("../../../shared/pages/ForgotPassword/ForgotPassword.component", () => page("ForgotPasswordPage"));
vi.mock("../../../shared/pages/ResetPassword/ResetPassword.component", () => page("ResetPasswordPage"));
vi.mock("../../../features/instructor/MyClasses/MyClasses.component", () => page("MyClasses"));
vi.mock("../../../features/instructor/PrintPlans/PrintPlans.component", () => page("PrintPlans"));
vi.mock("../../../features/instructor/ActivityLibrary/ActivityLibrary.component", () => page("ActivityLibrary"));
vi.mock("../../../features/instructor/LessonPlans/LessonPlans.component", () => page("LessonPlans"));
vi.mock("../../../features/instructor/Attendance/Attendance.component", () => page("Attendance"));
vi.mock("../../../features/decksupervisor/ManageSessions/ManageSessions.component", () => page("ManageSessionsPage"));
vi.mock("../../../features/decksupervisor/DeviceExport/DeviceExport.component", () => page("DeviceExportPage"));
vi.mock("../../../features/decksupervisor/Print/Print.component", () => page("PrintPage"));
vi.mock("../../../features/decksupervisor/Schematic/Schematic.component", () => page("SchematicPage"));
vi.mock("../../../features/decksupervisor/ReportCards/ReportCards.component", () => page("ReportCardsPage"));
vi.mock("../../../features/decksupervisor/StaffNotes/StaffNotes.component", () => page("StaffNotesPage"));
vi.mock("../../../features/decksupervisor/FullTimerTools/FullTimerTools.component", () => page("FullTimerToolsPage"));
vi.mock("../../../features/decksupervisor/Requests/Requests.component", () => page("RequestsPage"));
vi.mock("../../../shared/pages/SignIn/SignIn.component", () => page("SignInPage"));
vi.mock("../../../shared/pages/Account/Account.component", () => page("AccountPage"));
vi.mock("../../../features/decksupervisor/Team/Team.component", () => page("TeamPage"));
vi.mock("../../../features/decksupervisor/SessionPlanning/SessionPlanning.component", () => page("SessionPlanningPage"));
vi.mock("../../../features/results/Results.component", () => ({ SupervisorResults: () => <p>SupervisorResults</p> }));

// Pages used as navigation hubs. Doing this with vi.doMock after resetModules shares one module instance with App.
function mockHubs() {
    vi.doMock("../../../features/decksupervisor/Dashboard/Dashboard.component", async () => {
        const { Link } = await import("react-router-dom");
        return {
            default: () => (
                <div>
                    <p>DashboardPage</p>
                    <Link to="/rosters?x=1">to rosters</Link>
                    <Link to="/reset-password">to reset</Link>
                    <Link to="/instructor/my-classes">to instructor</Link>
                </div>
            ),
        };
    });
    vi.doMock("../../../features/decksupervisor/Rosters/Rosters.component", async () => {
        const { Link, useLocation } = await import("react-router-dom");
        return {
            default: () => {
                const location = useLocation();
                return (
                    <div>
                        <p>RostersPage</p>
                        <span data-testid="search">{location.search}</span>
                        <Link to="/account">to account</Link>
                    </div>
                );
            },
        };
    });
}

const caps = { instructor: true, supervisor: true };
const userA = (id = "user-a"): AuthValue => ({ user: { id }, loading: false, isGuest: false,
    capabilities: { accountId: id, emailConfirmed: true, roles: [] },
    workflowCapabilities: caps });
const sessionRecord = (id: string) => ({ id, session_day: "Monday", session_season: "Fall", session_year: 2026, location: "Pool", start_date: "2026-10-05", end_date: "2026-10-26", weeks: ["2026-10-05"] });

// Recreate these wrappers after resetModules so they share the live router and session contexts.
// The probe stays above the page guard so even a rejected selection can be observed.
function mockShells() {
    vi.doMock("../../layout/Layout", async () => {
        const { NavigationSessionContext } = await import("../../layout/useNavigationSession");
        return {
            default: ({children}: {children: React.ReactNode}) => (
                <div data-testid="layout">
                    <NavigationSessionContext.Provider value={{
                        loading: false, session: { id: "supervisor-session", role: "Supervisor", label: "Pool" },
                    }}>
                        {children}
                    </NavigationSessionContext.Provider>
                </div>
            ),
        };
    });
    vi.doMock("../../../features/instructor/InstructorLayout/InstructorWorkspace/InstructorWorkspace.component", async original => {
        const { InstructorWorkspace } = await original<typeof import("../../../features/instructor/InstructorLayout/InstructorWorkspace/InstructorWorkspace.component")>();
        const { useInstructorSession } = await import("../../../features/instructor/session/InstructorSessionContext");
        const { Link } = await import("react-router-dom");
        return {
            InstructorWorkspace: function WorkspaceProbe({ children }: {children: React.ReactNode}) {
                const session = useInstructorSession();
                return (
                    <div data-testid="instructor-workspace">
                        <span data-testid="sid">{session.sessionsLoading ? "loading" : session.sessionId || "none"}</span>
                        <button onClick={() => session.selectSession("s2")}>pick s2</button>
                        <button onClick={() => session.selectSession("s1")}>pick s1</button>
                        <Link to="/instructor?session=s2">link s2</Link>
                        <Link to="/instructor?session=nope">link nope</Link>
                        <Link to="/">to dashboard</Link>
                        <InstructorWorkspace>{children}</InstructorWorkspace>
                    </div>
                );
            },
        };
    });
}

async function mount(url?: string) {
    vi.resetModules();
    mockHubs();
    mockShells();
    if (url !== undefined) window.history.replaceState({}, "", url);
    const { default: App } = await import("../../App");
    // The store and its provider are built after the reset, from the same fresh module instances as App.
    const { customRender } = await import("../../../test/render");
    const { readyStore } = await import("../../../test/readyStore");
    return customRender(<App />, { store: readyStore() });
}
const sid = () => screen.getByTestId("sid");

beforeEach(() => {
    store.set(userA());
    sessionStorage.clear();
    const ids = ["s1", "s2"];
    api.listRosterHandles.mockClear();
    api.loadRoster.mockClear();
    api.sessionsApi.mine.mockReset().mockResolvedValue({
        sessions: ids.map(id => ({ id, access: "linked", weekday: 1, start_time: "09:00", end_time: "09:30" })),
        centres: [],
    });
    api.fetchInstructorSessions.mockReset().mockImplementation(async (classesFor?: string) => ({
        sessions: ids.map(sessionRecord),
        ...(classesFor ? { classes: [] } : {}),
    }));
    api.fetchInstructorClasses.mockReset().mockResolvedValue({ classes: [] });
});
afterEach(() => {
    cleanup();
    window.history.replaceState({}, "", "/");
});

describe("deep links and reload", () => {
    it.each([
        ["/rosters?x=1", "RostersPage"],
        ["/account", "AccountPage"],
        ["/session-planning?share=ABC&popout=1", "SessionPlanningPage"],
        ["/requests", "RequestsPage"],
    ])("opens %s directly, without passing through the dashboard", async (url, text) => {
        if (url === "/requests") {
            store.set({
                ...userA(),
                capabilities: {
                    accountId: "user-a",
                    emailConfirmed: true,
                    roles: [{ role: "programmer", programId: "00000000-0000-0000-0000-000000005001", scopes: [{ centreId: "c" }] }],
                },
            });
        }
        await mount(url);
        expect(await screen.findByText(text)).toBeVisible();
        expect(screen.queryByText("DashboardPage")).toBeNull();
        expect(window.location.pathname + window.location.search).toBe(url);
    });

    it("opens a nested instructor deep link inside the instructor shell", async () => {
        await mount("/instructor/lesson-plans?session=s1");
        const workspace = await screen.findByTestId("instructor-workspace");
        expect(await within(workspace).findByText("LessonPlans")).toBeVisible();
    });

    it("an unknown deep link renders not-found and leaves the URL untouched (no redirect)", async () => {
        await mount("/does/not/exist?a=b");
        expect(screen.getByRole("heading", { name: "Page not found" })).toBeVisible();
        expect(window.location.pathname + window.location.search).toBe("/does/not/exist?a=b");
    });

    it("reload equivalence: re-mounting at the current URL renders the same page, query included", async () => {
        const user = userEvent.setup();
        await mount("/");
        await user.click(screen.getByRole("link", { name: "to rosters" }));
        expect(await screen.findByText("RostersPage")).toBeVisible();
        const before = document.body.innerHTML;
        cleanup();
        await mount(); // same window.location, as after a reload
        expect(await screen.findByText("RostersPage")).toBeVisible();
        expect(screen.getByTestId("search")).toHaveTextContent("?x=1");
        expect(document.body.innerHTML).toBe(before);
    });
});

describe("back and forward", () => {
    it("walks back and forward through in-app navigation, switching shells as it goes", async () => {
        const user = userEvent.setup();
        await mount("/");
        await user.click(screen.getByRole("link", { name: "to rosters" }));
        await screen.findByText("RostersPage");
        await user.click(screen.getByRole("link", { name: "to account" }));
        await screen.findByText("AccountPage");
        expect(window.location.pathname).toBe("/account");

        act(() => window.history.back());
        await screen.findByText("RostersPage");
        expect(screen.getByTestId("search")).toHaveTextContent("?x=1");
        act(() => window.history.back());
        await screen.findByText("DashboardPage");
        act(() => window.history.forward());
        await screen.findByText("RostersPage");
        act(() => window.history.forward());
        await screen.findByText("AccountPage");
        expect(within(screen.getByTestId("layout")).getByText("AccountPage")).toBeVisible();
    });

    it("moves between the main shell and the shell-less reset page in both directions", async () => {
        const user = userEvent.setup();
        await mount("/");
        expect(screen.getByTestId("layout")).toBeVisible();
        await user.click(screen.getByRole("link", { name: "to reset" }));
        await screen.findByText("ResetPasswordPage");
        expect(screen.queryByTestId("layout")).toBeNull();
        expect(screen.queryByTestId("csv-provider")).toBeNull();
        act(() => window.history.back());
        await screen.findByText("DashboardPage");
        expect(within(screen.getByTestId("csv-provider")).getByTestId("layout")).toBeVisible();
    });
});

describe("instructor ?session= deep link", () => {
    it("selects the session named in the URL, persists it, and leaves the query in the URL", async () => {
        await mount("/instructor?session=s2");
        await waitFor(() => expect(sid()).toHaveTextContent("s2"));
        expect(await screen.findByText("MyClasses")).toBeVisible();
        expect(api.fetchInstructorSessions).toHaveBeenCalledExactlyOnceWith("s2");
        expect(api.fetchInstructorClasses).not.toHaveBeenCalled();
        expect(api.listRosterHandles).toHaveBeenCalledExactlyOnceWith("s2");
        expect(sessionStorage.getItem("instructor-session:user-a")).toBe("s2");
        expect(window.location.pathname + window.location.search).toBe("/instructor/my-classes?session=s2");
    });

    it("takes precedence over the remembered selection for the user", async () => {
        sessionStorage.setItem("instructor-session:user-a", "s1");
        await mount("/instructor?session=s2");
        await waitFor(() => expect(sid()).toHaveTextContent("s2"));
        expect(sessionStorage.getItem("instructor-session:user-a")).toBe("s2");
    });

    it("falls back to the remembered selection when the URL has no session", async () => {
        sessionStorage.setItem("instructor-session:user-a", "s1");
        await mount("/instructor/my-classes");
        await waitFor(() => expect(sid()).toHaveTextContent("s1"));
    });

    it("an unknown session id in the URL clears the selection even when a valid one was remembered", async () => {
        sessionStorage.setItem("instructor-session:user-a", "s1");
        await mount("/instructor?session=nope");
        await waitFor(() => expect(sid()).toHaveTextContent("none"));
        await waitFor(() => expect(sessionStorage.getItem("instructor-session:user-a")).toBeNull());
        expect(window.location.search).toBe("?session=nope");
        expect(screen.getByRole("link", { name: "Choose a session" })).toHaveAttribute("href", "/");
        expect(screen.queryByText("MyClasses")).toBeNull();
        expect(api.fetchInstructorClasses).not.toHaveBeenCalled();
        expect(api.listRosterHandles).not.toHaveBeenCalled();
    });

    it("is applied once per navigation: a manual pick sticks across re-renders, a new navigation re-applies the link", async () => {
        const user = userEvent.setup();
        await mount("/instructor?session=s2");
        await waitFor(() => expect(sid()).toHaveTextContent("s2"));
        await user.click(screen.getByRole("button", { name: "pick s1" }));
        await waitFor(() => expect(sid()).toHaveTextContent("s1"));
        // unrelated re-render (same user, new auth object): the link is not re-applied
        act(() => store.set(userA()));
        expect(sid()).toHaveTextContent("s1");
        // clicking the same link again is a new navigation (new location key) and re-applies it
        await user.click(screen.getByRole("link", { name: "link s2" }));
        await waitFor(() => expect(sid()).toHaveTextContent("s2"));
        expect(window.location.pathname + window.location.search).toBe("/instructor/my-classes?session=s2");
    });

    it("an unknown id reached by a later navigation clears the selection, and navigating to a URL without a session keeps what is selected", async () => {
        const user = userEvent.setup();
        await mount("/instructor?session=s2");
        await waitFor(() => expect(sid()).toHaveTextContent("s2"));
        await user.click(screen.getByRole("link", { name: "link nope" }));
        await waitFor(() => expect(sid()).toHaveTextContent("none"));
        await user.click(screen.getByRole("button", { name: "pick s1" }));
        await waitFor(() => expect(sid()).toHaveTextContent("s1"));
        await user.click(screen.getByRole("link", { name: "to dashboard" }));
        await screen.findByText("DashboardPage");
        await user.click(screen.getByRole("link", { name: "to instructor" }));
        await waitFor(() => expect(sid()).toHaveTextContent("s1"));
    });
});
