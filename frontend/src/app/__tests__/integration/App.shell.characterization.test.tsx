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
    accountType: string | null;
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
const api = vi.hoisted(() => ({ fetchInstructorSessions: vi.fn(), fetchInstructorClasses: vi.fn() }));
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
vi.mock("../../layout/Layout", () => ({
    default: ({ children }: { children: React.ReactNode }) => <div data-testid="layout">{children}</div>,
}));
vi.mock("../../csv-import/CsvImportFlowContext", () => ({
    CsvImportFlowProvider: ({ children }: { children: React.ReactNode }) => <div data-testid="csv-provider">{children}</div>,
}));
vi.mock("../../../features/instructor/InstructorLayout/InstructorWorkspace/InstructorWorkspace.component", () => ({
    InstructorWorkspace: ({ children }: { children: React.ReactNode }) => <div data-testid="instructor-workspace">{children}</div>,
}));
const page = vi.hoisted(() => (name: string) => ({ default: () => <p>{name}</p> }));
vi.mock("../../../shared/pages/ForgotPassword/ForgotPassword.component", () => page("ForgotPasswordPage"));
vi.mock("../../../shared/pages/ResetPassword/ResetPassword.component", () => page("ResetPasswordPage"));
vi.mock("../../../features/instructor/PrintPlans/PrintPlans.component", () => page("PrintPlans"));
vi.mock("../../../features/instructor/ActivityLibrary/ActivityLibrary.component", () => page("ActivityLibrary"));
vi.mock("../../../features/instructor/LessonPlans/LessonPlans.component", () => page("LessonPlans"));
vi.mock("../../../features/instructor/MyClasses/MyClasses.component", () => page("MyClasses"));
vi.mock("../../../features/instructor/Attendance/Attendance.component", () => page("Attendance"));
vi.mock("../../../features/decksupervisor/Dashboard/Dashboard.component", () => page("DashboardPage"));
vi.mock("../../../features/decksupervisor/ManageSessions/ManageSessions.component", () => page("ManageSessionsPage"));
vi.mock("../../../features/decksupervisor/DeviceExport/DeviceExport.component", () => page("DeviceExportPage"));
vi.mock("../../../features/decksupervisor/Print/Print.component", () => page("PrintPage"));
vi.mock("../../../features/decksupervisor/Rosters/Rosters.component", () => page("RostersPage"));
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
const on = { instructor: true, supervisor: true };
const off = { instructor: false, supervisor: false };
const userA = (extra: Partial<AuthValue> = {}): AuthValue => ({ user: { id: "user-a" }, loading: false, isGuest: false, accountType: "part_time", workflowCapabilities: on, ...extra });
const sessionRecord = (id: string) => ({ id, session_day: "Monday", session_season: "Fall", session_year: 2026, location: "Pool", start_date: "2026-10-05", end_date: "2026-10-26", weeks: ["2026-10-05"] });

// The instructor home page doubles as a probe of the real InstructorSessionProvider. It is mocked with
// vi.doMock after vi.resetModules so that it shares the module instance the freshly imported App uses.
function mockInstructorHomeProbe() {
    vi.doMock("../../../features/instructor/InstructorHome/InstructorHome.component", async () => {
        const { useInstructorSession } = await import("../../../features/instructor/session/InstructorSessionContext");
        return {
            default: function InstructorHome() {
                const s = useInstructorSession();
                return (
                    <div>
                        <p>InstructorHome</p>
                        <span data-testid="sid">{s.sessionsLoading ? "loading" : s.sessionId || "none"}</span>
                        <button onClick={() => s.selectSession("s2")}>pick s2</button>
                    </div>
                );
            },
        };
    });
}

async function mountAt(url: string) {
    vi.resetModules();
    mockInstructorHomeProbe();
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
    api.fetchInstructorSessions.mockReset().mockResolvedValue({ sessions: [sessionRecord("s1"), sessionRecord("s2")] });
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
        ["/sign-in", "SignInPage"],
        ["/account", "AccountPage"],
        ["/team", "TeamPage"],
        ["/results", "SupervisorResults"],
        ["/manage-sessions", "ManageSessionsPage"],
        ["/device-exports", "DeviceExportPage"],
        ["/print", "PrintPage"],
        ["/rosters", "RostersPage"],
        ["/schematic", "SchematicPage"],
        ["/report-cards", "ReportCardsPage"],
        ["/staff-notes", "StaffNotesPage"],
        ["/session-planning", "SessionPlanningPage"],
        ["/requests", "RequestsPage"],
        ["/full-timer-tools", "FullTimerToolsPage"],
    ])("%s renders inside CsvImportFlowProvider > Layout", async (path, text) => {
        store.set(userA({ accountType: "full_time" }));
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
        ["/instructor", "InstructorHome"],
        ["/instructor/my-classes", "MyClasses"],
        ["/instructor/activity-library", "ActivityLibrary"],
        ["/instructor/lesson-plans", "LessonPlans"],
        ["/instructor/attendance", "Attendance"],
        ["/instructor/print", "PrintPlans"],
    ])("%s renders inside CsvImportFlowProvider > InstructorWorkspace (not Layout)", async (path, text) => {
        await mountAt(path);
        const csv = screen.getByTestId("csv-provider");
        const workspace = await within(csv).findByTestId("instructor-workspace");
        expect(await within(workspace).findByText(text)).toBeVisible();
        expect(screen.queryByTestId("layout")).toBeNull();
    });

    it("places mixed-case My Classes links inside the instructor session provider", async () => {
        await mountAt("/Instructor/my-classes?session=s2");
        const workspace = await screen.findByTestId("instructor-workspace");
        expect(within(workspace).getByText("MyClasses")).toBeVisible();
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
        ["loading", { user: null, loading: true, isGuest: true, accountType: null, workflowCapabilities: off }],
        ["guest", { user: null, loading: false, isGuest: true, accountType: null, workflowCapabilities: off }],
        ["signed in, instructor capability off", userA({ workflowCapabilities: off })],
        ["supervisor-only capability", userA({ workflowCapabilities: { instructor: false, supervisor: true } })],
    ];
    it("shows a loading card while auth is loading, even when a user is present", async () => {
        store.set({ ...cases[0][1], user: { id: "user-a" } });
        await mountAt("/instructor/my-classes");
        expect(screen.getByRole("status")).toHaveTextContent("Loading account…");
        expect(screen.queryByTestId("instructor-workspace")).toBeNull();
        expect(screen.queryByText("MyClasses")).toBeNull();
        // the CSV provider still wraps the gate
        expect(within(screen.getByTestId("csv-provider")).getByRole("status")).toBeVisible();
        expect(api.fetchInstructorSessions).not.toHaveBeenCalled();
    });
    it("shows a sign-in link to guests, without rendering the page or fetching sessions", async () => {
        store.set(cases[1][1]);
        await mountAt("/instructor/my-classes");
        expect(screen.getByRole("heading", { name: "Sign in to Instructor View" })).toBeVisible();
        expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/sign-in");
        expect(screen.queryByText("MyClasses")).toBeNull();
        expect(api.fetchInstructorSessions).not.toHaveBeenCalled();
    });
    it.each([cases[2], cases[3]])("shows 'Instructor access unavailable' for %s", async (_name, value) => {
        store.set(value);
        await mountAt("/instructor");
        expect(screen.getByRole("heading", { name: "Instructor access unavailable" })).toBeVisible();
        expect(screen.getByRole("link", { name: "Account" })).toHaveAttribute("href", "/account");
        expect(screen.queryByText("InstructorHome")).toBeNull();
        expect(api.fetchInstructorSessions).not.toHaveBeenCalled();
    });
    it.each([["part_time"], ["full_time"]])("lets a signed-in %s account with the instructor capability through", async (accountType) => {
        store.set(userA({ accountType }));
        await mountAt("/instructor/print");
        expect(await screen.findByText("PrintPlans")).toBeVisible();
    });
    it("lets the capability flag, not the account type, decide: full-time with the flag off is blocked", async () => {
        store.set(userA({ accountType: "full_time", workflowCapabilities: off }));
        await mountAt("/instructor");
        expect(screen.getByRole("heading", { name: "Instructor access unavailable" })).toBeVisible();
    });
    it("does not gate non-instructor routes at the shell level (Layout is mocked: only that no gate card appears)", async () => {
        store.set({ user: null, loading: true, isGuest: true, accountType: null, workflowCapabilities: off });
        await mountAt("/");
        expect(screen.getByText("DashboardPage")).toBeVisible();
        expect(screen.queryByText("Loading account…")).toBeNull();
    });
});

describe("keying by user", () => {
    it("re-keys the instructor session provider when the user id changes: selection and fetch state do not carry over", async () => {
        const user = userEvent.setup();
        await mountAt("/instructor");
        await waitFor(() => expect(screen.getByTestId("sid")).toHaveTextContent("none"));
        await user.click(screen.getByRole("button", { name: "pick s2" }));
        await waitFor(() => expect(screen.getByTestId("sid")).toHaveTextContent("s2"));
        expect(sessionStorage.getItem("instructor-session:user-a")).toBe("s2");
        expect(api.fetchInstructorSessions).toHaveBeenCalledTimes(1);

        act(() => store.set(userA({ user: { id: "user-b" } })));
        await waitFor(() => expect(api.fetchInstructorSessions).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(screen.getByTestId("sid")).toHaveTextContent("none"));
        // user-a's remembered session is untouched, user-b has none
        expect(sessionStorage.getItem("instructor-session:user-a")).toBe("s2");
        expect(sessionStorage.getItem("instructor-session:user-b")).toBeNull();
    });

    it("keeps the provider (and its selection) when the same user id re-renders with a new auth object", async () => {
        const user = userEvent.setup();
        await mountAt("/instructor");
        await waitFor(() => expect(screen.getByTestId("sid")).toHaveTextContent("none"));
        await user.click(screen.getByRole("button", { name: "pick s2" }));
        await waitFor(() => expect(screen.getByTestId("sid")).toHaveTextContent("s2"));
        act(() => store.set(userA({ accountType: "full_time" })));
        expect(screen.getByTestId("sid")).toHaveTextContent("s2");
        expect(api.fetchInstructorSessions).toHaveBeenCalledTimes(1);
    });

    it("restores a per-user remembered session when the user comes back", async () => {
        sessionStorage.setItem("instructor-session:user-a", "s1");
        await mountAt("/instructor");
        await waitFor(() => expect(screen.getByTestId("sid")).toHaveTextContent("s1"));
    });
});
