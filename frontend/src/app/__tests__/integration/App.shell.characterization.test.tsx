import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT shell composition in App.tsx (Workspace): which routes render inside
// Layout / InstructorLayout, where CsvImportFlowProvider sits, the instructor-session key by user id,
// and the single catch-all router that createBrowserRouter receives.
// The real App is re-imported per test (vi.resetModules) because the browser router is created at import time.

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
const spy = vi.hoisted(() => ({ routes: [] as unknown[][] }));

vi.mock("../../providers/AuthContext", async () => {
    const { useSyncExternalStore } = await import("react");
    return { useAuth: () => useSyncExternalStore(store.subscribe, store.get) as AuthValue };
});
vi.mock("../../../lib/serverApi", () => api);
vi.mock("react-router-dom", async (original) => {
    const actual = await original<typeof import("react-router-dom")>();
    return {
        ...actual,
        createBrowserRouter: (routes: unknown[], ...rest: unknown[]) => {
            spy.routes.push(routes);
            return (actual.createBrowserRouter as (...a: unknown[]) => unknown)(routes, ...rest);
        },
    };
});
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
vi.mock("../../../features/decksupervisor/Dashboard/Dashboard.component", () => page("DashboardPage"));
vi.mock("../../../features/decksupervisor/ManageSessions/ManageSessions.component", () => page("ManageSessionsPage"));
vi.mock("../../../features/decksupervisor/DeviceExport/DeviceExport.component", () => page("DeviceExportPage"));
vi.mock("../../../features/decksupervisor/Setup/SessionSetup", () => ({
    SessionPage: () => null,
    SessionPrint: () => <p>SessionPrint</p>,
}));
vi.mock("../../../features/decksupervisor/Print/Print.component", () => page("PrintPage"));
vi.mock("../../../features/decksupervisor/Rosters/Rosters.component", () => page("RostersPage"));
vi.mock("../../../features/decksupervisor/Schematic/Schematic.component", () => page("SchematicPage"));
vi.mock("../../../features/decksupervisor/ReportCards/ReportCards.component", () => page("ReportCardsPage"));
vi.mock("../../../features/decksupervisor/StaffNotes/StaffNotes.component", () => page("StaffNotesPage"));
vi.mock("../../../features/decksupervisor/FullTimerTools/FullTimerTools.component", () => page("FullTimerToolsPage"));
vi.mock("../../../features/decksupervisor/Requests/Requests.component", () => page("RequestsPage"));
vi.mock("../../../features/decksupervisor/Staff/Staff", () => page("StaffPage"));
vi.mock("../../../shared/pages/Account/Account.component", () => page("AccountPage"));
vi.mock("../../../features/decksupervisor/Team/Team.component", () => page("TeamPage"));
vi.mock("../../../features/decksupervisor/SessionPlanning/SessionPlanning.component", () => page("SessionPlanningPage"));
vi.mock("../../../features/results/Results.component", () => ({ SupervisorResults: () => <p>SupervisorResults</p> }));
const on = { instructor: true, supervisor: true };
const off = { instructor: false, supervisor: false };
const userA = (extra: Partial<AuthValue> = {}): AuthValue => ({ user: { id: "user-a" }, loading: false, isGuest: false,
    capabilities: { accountId: extra.user?.id ?? "user-a", emailConfirmed: true, roles: [] },
    workflowCapabilities: on, ...extra });
const programmer = userA({
    capabilities: {
        accountId: "user-a",
        emailConfirmed: true,
        roles: [{ role: "programmer", programId: "00000000-0000-0000-0000-000000005001", scopes: [{ centreId: "c" }] }],
    },
});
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
        return {
            InstructorWorkspace: function WorkspaceProbe({ children }: {children: React.ReactNode}) {
                const session = useInstructorSession();
                return (
                    <div data-testid="instructor-workspace">
                        <span data-testid="sid">{session.sessionsLoading ? "loading" : session.sessionId || "none"}</span>
                        <button onClick={() => session.selectSession("s2")}>pick s2</button>
                        <InstructorWorkspace>{children}</InstructorWorkspace>
                    </div>
                );
            },
        };
    });
}

async function mountAt(url: string) {
    vi.resetModules();
    mockShells();
    window.history.replaceState({}, "", url);
    const { default: App } = await import("../../App");
    // The store and its provider are built after the reset, from the same fresh module instances as App.
    const { customRender } = await import("../../../test/render");
    const { readyStore } = await import("../../../test/readyStore");
    return customRender(<App />, { store: readyStore() });
}

beforeEach(() => {
    store.set(userA());
    spy.routes.length = 0;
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

describe("router configuration", () => {
    it("hands createBrowserRouter a single catch-all route and nothing else", async () => {
        await mountAt("/");
        expect(spy.routes).toHaveLength(1);
        const routes = spy.routes[0] as { path?: string; children?: unknown; index?: unknown; loader?: unknown }[];
        expect(routes).toHaveLength(1);
        expect(routes[0].path).toBe("*");
        expect(routes[0].children).toBeUndefined();
        expect(routes[0].index).toBeUndefined();
        expect(routes[0].loader).toBeUndefined();
    });
});

describe("shell placement", () => {
    const outsideShell = ["/forgot-password", "/reset-password"];
    it.each(outsideShell)("%s renders outside Layout, InstructorLayout and CsvImportFlowProvider", async (path) => {
        await mountAt(path);
        expect(screen.getByText(path === "/reset-password" ? "ResetPasswordPage" : "ForgotPasswordPage")).toBeVisible();
        expect(screen.queryByTestId("layout")).toBeNull();
        expect(screen.queryByTestId("csv-provider")).toBeNull();
        expect(screen.queryByTestId("instructor-workspace")).toBeNull();
        // the only wrapper is a plain padded div
        const wrapper = screen.getByText(/Page$/).parentElement!;
        expect(wrapper.className).toBe("min-h-screen bg-bg p-4 md:p-8");
    });

    it.each([
        ["/", "DashboardPage"],
        ["/account", "AccountPage"],
        ["/team", "TeamPage"],
        ["/results", "SupervisorResults"],
        ["/manage-sessions", "ManageSessionsPage"],
        ["/device-exports", "DeviceExportPage"],
        ["/print", "SessionPrint"],
        ["/rosters", "RostersPage"],
        ["/schematic", "SchematicPage"],
        ["/report-cards", "ReportCardsPage"],
        ["/staff-notes", "StaffNotesPage"],
        ["/session-planning", "SessionPlanningPage"],
        ["/requests", "RequestsPage"],
        ["/full-timer-tools", "FullTimerToolsPage"],
    ])("%s renders inside CsvImportFlowProvider > Layout", async (path, text) => {
        if (path === "/requests" || path === "/full-timer-tools") {
            store.set(programmer);
        }
        await mountAt(path);
        const csv = screen.getByTestId("csv-provider");
        const layout = within(csv).getByTestId("layout");
        expect(await within(layout).findByText(text)).toBeVisible();
        expect(screen.queryByTestId("instructor-workspace")).toBeNull();
    });

    it("renders the not-found page inside the main Layout for an unknown path", async () => {
        await mountAt("/nope");
        const layout = within(screen.getByTestId("csv-provider")).getByTestId("layout");
        expect(within(layout).getByRole("heading", { name: "Page not found" })).toBeVisible();
    });

    it.each([
        ["/instructor/my-classes", "MyClasses"],
        ["/instructor/activity-library", "ActivityLibrary"],
        ["/instructor/lesson-plans", "LessonPlans"],
        ["/instructor/attendance", "Attendance"],
        ["/instructor/print", "PrintPlans"],
    ])("%s renders inside CsvImportFlowProvider and InstructorWorkspace", async (path, text) => {
        if (path !== "/instructor/activity-library") sessionStorage.setItem("instructor-session:user-a", "s1");
        await mountAt(path);
        const csv = screen.getByTestId("csv-provider");
        const workspace = await within(csv).findByTestId("instructor-workspace");
        expect(await within(workspace).findByText(text)).toBeVisible();
        expect(screen.queryByTestId("layout")).toBeNull();
    });

    it.each(["guest", "signed in"])("opens the dashboard at the bare instructor URL when %s", async mode => {
        if (mode === "guest") sessionStorage.setItem("decksupervisor:guest-tab", "chosen");
        if (mode === "guest") store.set({ user: null, isGuest: true, loading: false, workflowCapabilities: off });
        await mountAt("/instructor");
        expect(await screen.findByText("DashboardPage")).toBeVisible();
        expect(window.location.pathname).toBe("/");
        expect(api.fetchInstructorSessions).not.toHaveBeenCalled();
        expect(api.listRosterHandles).not.toHaveBeenCalled();
    });

    it("places mixed-case My Classes links inside the instructor session provider", async () => {
        await mountAt("/Instructor/my-classes?session=s2");
        const workspace = await screen.findByTestId("instructor-workspace");
        expect(await within(workspace).findByText("MyClasses")).toBeVisible();
        await waitFor(() => expect(sessionStorage.getItem("instructor-session:user-a")).toBe("s2"));
    });

    it("keeps unrelated paths in the default shell", async () => {
        await mountAt("/instructors-extra");
        const layout = screen.getByTestId("layout");
        expect(within(layout).getByRole("heading", { name: "Page not found" })).toBeVisible();
        expect(screen.queryByTestId("instructor-workspace")).toBeNull();
    });

    // characterization: current behaviour, see report
    it("only exact, case-sensitive /reset-password and /forgot-password escape the shell: a trailing slash or upper case still matches the route but renders inside Layout", async () => {
        await mountAt("/reset-password/");
        expect(within(within(screen.getByTestId("csv-provider")).getByTestId("layout")).getByText("ResetPasswordPage")).toBeVisible();
        cleanup();
        await mountAt("/Forgot-Password");
        expect(within(within(screen.getByTestId("csv-provider")).getByTestId("layout")).getByText("ForgotPasswordPage")).toBeVisible();
    });

    it("selects the shell from the pathname only, ignoring the query string", async () => {
        await mountAt("/reset-password?token_hash=abc&type=recovery");
        expect(screen.queryByTestId("csv-provider")).toBeNull();
        cleanup();
        await mountAt("/?next=/instructor");
        expect(within(screen.getByTestId("csv-provider")).getByTestId("layout")).toBeVisible();
    });
});

describe("InstructorLayout gate (shell level for /instructor*)", () => {
    const cases: [string, AuthValue][] = [
        ["loading", { user: null, loading: true, isGuest: true, workflowCapabilities: off }],
        ["guest", { user: null, loading: false, isGuest: true, workflowCapabilities: off }],
        ["signed in, instructor capability off", userA({ workflowCapabilities: off })],
        ["supervisor-only capability", userA({ workflowCapabilities: { instructor: false, supervisor: true } })],
    ];
    it("shows a loading card while auth is loading, even when a user is present", async () => {
        store.set({ ...cases[0][1], user: { id: "user-a" } });
        await mountAt("/instructor/my-classes");
        expect(screen.getByRole("status")).toHaveTextContent("Loading account…");
        expect(screen.queryByTestId("instructor-workspace")).toBeNull();
        expect(screen.queryByText("MyClasses")).toBeNull();
        expect(screen.queryByTestId("csv-provider")).toBeNull();
        expect(api.fetchInstructorSessions).not.toHaveBeenCalled();
    });
    it("shows standalone sign-in to new tabs, without rendering the page or fetching sessions", async () => {
        store.set(cases[1][1]);
        await mountAt("/instructor/my-classes");
        expect(await screen.findByRole("heading", { name: "Sign in" })).toBeVisible();
        expect(screen.queryByTestId("csv-provider")).toBeNull();
        expect(screen.queryByText("MyClasses")).toBeNull();
        expect(api.fetchInstructorSessions).not.toHaveBeenCalled();
    });
    it.each([cases[2], cases[3]])("shows 'Instructor access unavailable' for %s", async (_name, value) => {
        store.set(value);
        await mountAt("/instructor/my-classes");
        expect(screen.getByRole("heading", { name: "Instructor access unavailable" })).toBeVisible();
        expect(screen.getByRole("link", { name: "Account" })).toHaveAttribute("href", "/account");
        expect(screen.queryByText("MyClasses")).toBeNull();
        expect(api.fetchInstructorSessions).not.toHaveBeenCalled();
    });
    it("lets a signed-in instructor through", async () => {
        store.set(userA());
        await mountAt("/instructor/print?session=s2");
        expect(await screen.findByText("PrintPlans")).toBeVisible();
        expect(api.listRosterHandles).toHaveBeenCalledExactlyOnceWith("s2");
    });
    it("keeps class content and private rosters closed until a session is selected", async () => {
        await mountAt("/instructor/print");
        const choose = await screen.findByRole("link", { name: "Choose a session" });
        expect(choose).toHaveAttribute("href", "/");
        expect(screen.queryByText("PrintPlans")).toBeNull();
        expect(api.fetchInstructorClasses).not.toHaveBeenCalled();
        expect(api.listRosterHandles).not.toHaveBeenCalled();
    });
    it("blocks an account with the instructor flag off", async () => {
        store.set(userA({ workflowCapabilities: off }));
        await mountAt("/instructor/my-classes");
        expect(screen.getByRole("heading", { name: "Instructor access unavailable" })).toBeVisible();
    });
    it("waits for auth before mounting Home", async () => {
        store.set({ user: null, loading: true, isGuest: true, workflowCapabilities: off });
        await mountAt("/");
        expect(screen.queryByText("DashboardPage")).toBeNull();
        expect(screen.getByText("Loading account…")).toBeVisible();
    });
});

describe("voluntary sign-in from an active guest visit", () => {
    const denied = userA({ workflowCapabilities: off });

    it.each([
        ["/staff", "StaffPage"],
        ["/requests", "RequestsPage"],
        ["/full-timer-tools", "FullTimerToolsPage"],
    ])("returns to %s when allowed and Home otherwise", async (path, destination) => {
        for (const account of [programmer, denied]) {
            sessionStorage.setItem("decksupervisor:guest-tab", "chosen");
            store.set({ user: null, isGuest: true, loading: false, workflowCapabilities: off,
                signIn: async () => store.set(account) });
            const url = path + "?source=guest#details";
            await mountAt(url);
            expect(await screen.findByRole("heading", { name: "Sign in" })).toBeVisible();
            expect(window.location.pathname).toBe("/sign-in");
            expect(screen.queryByTestId("csv-provider")).toBeNull();
            const user = userEvent.setup();
            await user.type(screen.getByLabelText("Email address"), "staff@example.test");
            await user.type(screen.getByLabelText("Password"), "test-password");
            await user.click(screen.getByRole("button", { name: "Sign in" }));
            expect(await screen.findByText(account === programmer ? destination : "DashboardPage")).toBeVisible();
            expect(window.location.pathname + window.location.search + window.location.hash)
                .toBe(account === programmer ? url : "/");
            expect(sessionStorage.getItem("decksupervisor:guest-tab")).toBeNull();
            cleanup();
        }
    });
});

describe("keying by user", () => {
    it("re-keys the instructor session provider when the user id changes: selection and fetch state do not carry over", async () => {
        const user = userEvent.setup();
        await mountAt("/instructor/my-classes");
        await waitFor(() => expect(screen.getByTestId("sid")).toHaveTextContent("none"));
        await user.click(screen.getByRole("button", { name: "pick s2" }));
        await waitFor(() => expect(screen.getByTestId("sid")).toHaveTextContent("s2"));
        expect(sessionStorage.getItem("instructor-session:user-a")).toBe("s2");
        expect(api.fetchInstructorSessions).toHaveBeenCalledTimes(1);
        expect(await screen.findByText("MyClasses")).toBeVisible();

        act(() => store.set(userA({ user: { id: "user-b" } })));
        await waitFor(() => expect(api.fetchInstructorSessions).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(screen.getByTestId("sid")).toHaveTextContent("none"));
        // user-a's remembered session is untouched, user-b has none
        expect(sessionStorage.getItem("instructor-session:user-a")).toBe("s2");
        expect(sessionStorage.getItem("instructor-session:user-b")).toBeNull();
        expect(screen.queryByText("MyClasses")).toBeNull();
        expect(api.listRosterHandles).toHaveBeenCalledExactlyOnceWith("s2");
    });

    it("keeps the provider (and its selection) when the same user id re-renders with a new auth object", async () => {
        const user = userEvent.setup();
        await mountAt("/instructor/my-classes");
        await waitFor(() => expect(screen.getByTestId("sid")).toHaveTextContent("none"));
        await user.click(screen.getByRole("button", { name: "pick s2" }));
        await waitFor(() => expect(screen.getByTestId("sid")).toHaveTextContent("s2"));
        act(() => store.set(userA()));
        expect(screen.getByTestId("sid")).toHaveTextContent("s2");
        expect(api.fetchInstructorSessions).toHaveBeenCalledTimes(1);
    });

    it("restores a per-user remembered session when the user comes back", async () => {
        sessionStorage.setItem("instructor-session:user-a", "s1");
        await mountAt("/instructor/my-classes");
        await waitFor(() => expect(screen.getByTestId("sid")).toHaveTextContent("s1"));
    });
});
