import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

// Keep the actual browser router, auth provider, lesson blocker and sign-in form.
// Skip loading a private roster and unrelated workspace data.
const pass = ({ children }: { children: ReactNode }) => children;
vi.mock("../../layout/Layout", () => ({ default: pass }));
vi.mock("../../csv-import/CsvImportFlowContext", () => ({ CsvImportFlowProvider: pass }));
vi.mock("../../SessionBoundary", () => ({ SessionBoundary: pass }));
vi.mock("../../pages/deferred", () => ({ preloadSelectedPage: vi.fn() }));
vi.mock("../../../features/instructor/session/InstructorSessionContext", () => ({ InstructorSessionProvider: pass }));
vi.mock("../../../features/instructor/InstructorLayout/InstructorWorkspace/InstructorWorkspace.component",
    () => ({ InstructorWorkspace: pass }));

const user = { id: "instructor", email: "teacher@example.test" };
function signedIn() {
    return Response.json({
        session: { user, expires_at: Date.now() / 1000 + 3600 },
        account: {
            profile: { ...user, first_name: "Test", last_name: "Teacher" },
            capabilities: { accountId: user.id, emailConfirmed: true, designations: [], roles: [{ role: "instructor", programId: null }] },
        },
    }, { headers: { "X-Session-Remaining-Ms": "900000" } });
}
function unauthorized(expired: boolean) {
    return new Response("Unauthorized", { status: 401, headers: expired ? { "X-Session-Remaining-Ms": "0" } : {} });
}

async function mount(path: string, bootstrap: Response) {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async (url: string) => {
        if (url === "/api/account/bootstrap") return bootstrap;
        if (url === "/api/auth/session") return unauthorized(true);
        if (url === "/api/auth/sign-in") return signedIn();
        throw new Error("Unexpected call to " + url);
    });
    vi.stubGlobal("fetch", fetchMock);
    // App constructs its router at module load, using the current browser URL.
    vi.resetModules();
    window.history.replaceState(null, "", path);
    const { Link, useLocation } = await import("react-router-dom");
    const { GroupedNavigation } = await import("../../layout/GroupedNavigation");
    const { default: SignIn } = await import("../../../shared/pages/SignIn/SignIn.component");
    const { default: TeamPrompt } = await import("../../../features/decksupervisor/Team/TeamSignInPrompt.component");
    const { useLessonEditorLogic } = await import("../../../features/instructor/LessonPlans/LessonEditor/LessonEditor.logic");
    const loadPlan = async () => ({ plan: null });
    function Lesson() {
        const editor = useLessonEditorLogic({ sessionId: "s1", classId: "c1", week: "2026-10-05", level: "", lessonDuration: 30, loadPlan });
        if (editor.view !== "ready") return null;
        return <>
            <button onClick={() => editor.setRows([{ skill: "Float", activity: "Practice", location: "Lane", duration: 5 }])}>Edit</button>
            <Link to="/team">Leave lesson</Link>
        </>;
    }
    function Pages() {
        const { pathname } = useLocation();
        if (pathname === "/instructor/lesson-plans") return <Lesson />;
        if (pathname === "/sign-in") return <SignIn />;
        if (pathname === "/rosters") return <p>Rosters page</p>;
        if (pathname === "/team") return <><GroupedNavigation onNavigate={() => {}} /><TeamPrompt /></>;
        return <p>Home page</p>;
    }
    vi.doMock("../../routes", () => ({ default: Pages }));
    const { default: App } = await import("../../App");
    const { AuthProvider } = await import("../../providers/AuthContext");
    await act(async () => { render(<AuthProvider initialPage="account"><App /></AuthProvider>); });
    return fetchMock;
}

async function signIn() {
    expect(window.location.pathname).toBe("/sign-in");
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: user.email } });
    fireEvent.change(screen.getByLabelText(/^(Create a password|Password)$/), { target: { value: "test-pass" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Sign in" })); });
}

afterEach(() => {
    sessionStorage.clear();
    window.history.replaceState(null, "", "/");
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

it("protects a dirty lesson on ordinary navigation but expires silently and signs in on Home", async () => {
    const path = "/instructor/lesson-plans?session=s1#week";
    const requests = await mount(path, signedIn());
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(899_999); });
    fireEvent.click(screen.getByText("Edit"));
    fireEvent.click(screen.getByText("Leave lesson"));
    expect(confirm).toHaveBeenCalledWith("Discard unsaved lesson plan changes?");
    expect(window.location.href).toMatch(path);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(requests.mock.calls.map(([url]) => url)).toEqual(["/api/account/bootstrap", "/api/auth/session"]);
    expect(confirm).toHaveBeenCalledOnce();
    expect(window.history.state.usr).toBeNull();
    await signIn();
    expect(window.location.pathname).toBe("/");
    expect(screen.getByText("Home page")).toBeVisible();
});

const deepLink = "/team?check=deep#section";
it.each(["Sign In", "Go to Sign In"])("returns an ordinary guest via %s with query and fragment", async name => {
    sessionStorage.setItem("decksupervisor:guest-tab", "chosen");
    await mount(deepLink, unauthorized(false));
    fireEvent.click(screen.getByRole("link", { name }));
    await signIn();
    expect(window.location.href).toMatch(deepLink);
});

it("drops the requested destination on an expired bootstrap", async () => {
    await mount(deepLink, unauthorized(true));
    await signIn();
    expect(window.location.pathname).toBe("/");
});

const rosters = "/rosters?filter=morning#class";

it("preserves a direct Rosters link through sign-in without starting a guest visit", async () => {
    await mount(rosters, unauthorized(false));
    expect(screen.queryByText("Rosters page")).toBeNull();
    expect(sessionStorage.getItem("decksupervisor:guest-tab")).toBeNull();
    await signIn();
    expect(window.location.href).toMatch(rosters);
    expect(screen.getByText("Rosters page")).toBeVisible();
    expect(sessionStorage.getItem("decksupervisor:guest-tab")).toBeNull();
});

it("opens a direct Rosters link only after guest choice and restores that choice on reload", async () => {
    await mount(rosters, unauthorized(false));
    expect(window.location.pathname).toBe("/sign-in");
    expect(screen.queryByText("Rosters page")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Continue as guest" }));
    expect(window.location.href).toMatch(rosters);
    expect(screen.getByText("Rosters page")).toBeVisible();
    cleanup();
    await mount(rosters, unauthorized(false));
    expect(screen.getByText("Rosters page")).toBeVisible();
    cleanup();
    // Simulate window.open copying the opener's sessionStorage into a new tab.
    const marker = sessionStorage.getItem("decksupervisor:guest-tab");
    expect(marker).toBeTruthy();
    vi.stubGlobal("opener", { sessionStorage: { getItem: () => marker } });
    await mount(rosters, unauthorized(false));
    expect(window.location.pathname).toBe("/sign-in");
    expect(screen.queryByText("Rosters page")).toBeNull();
});

it("falls back to Home when choosing guest for an instructor-only link", async () => {
    await mount("/instructor/lesson-plans?session=s1", unauthorized(false));
    fireEvent.click(screen.getByRole("button", { name: "Continue as guest" }));
    expect(window.location.pathname).toBe("/");
    expect(screen.getByText("Home page")).toBeVisible();
});
