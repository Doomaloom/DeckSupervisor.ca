import { StrictMode } from "react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import DashboardPage from "../../features/decksupervisor/Dashboard/Dashboard.component";
import InstructorLayout from "../../features/instructor/InstructorLayout/InstructorLayout.component";
import { handleRemoteSignOut, refreshSession } from "../../lib/auth/authClient";
import SignInPage from "../../shared/pages/SignIn/SignIn.component";
import { notifySessionDataWritten } from "../../lib/sessionDataEvents";
import { gate, installFakeBackend, jsonResponse, textResponse } from "../../test/fakeBackend";
import { act, cleanup, customRender, fireEvent, screen, waitFor } from "../../test/render";
import Layout from "../layout/Layout";
import { AuthProvider, useAuth } from "./AuthContext";
import { DayProvider } from "./DayContext";

const workspace = vi.hoisted(() => ({ accountId: "one", isLocked: false, state: "unlocked" }));
vi.mock("./PrivateWorkspaceContext", () => ({ usePrivateWorkspace: () => workspace }));
vi.mock("../csv-import/CsvImportFlowContext", () => ({ useCsvImportFlow: () => ({ requestCsvFile: vi.fn() }) }));

const user = { id: "one", email: "one@example.invalid" };
const account = {
    profile: { ...user, first_name: "Test", last_name: "One" },
    capabilities: { accountId: user.id, emailConfirmed: true, roles: [{ role: "instructor", programId: null }], designations: [] },
};
const library = {
    sessions: [{ id: "own", weekday: 2, centre_name: "Home Pool", access: "responsible" }], centres: [],
    assignments: [{ id: "own", session_day: "Tuesday", location: "Duplicate" },
        { id: "teach", session_day: "Monday", location: "Teaching Pool" }],
};
const fresh = {
    sessions: [], centres: [], assignments: [{ id: "new", session_day: "Monday", location: "Fresh Pool" }],
};
const startup = "/api/account/bootstrap?include=home";
const fallback = "/api/account?include=home";
const combined = "/api/sessions/mine?include=instructor";
const paths = [startup];

function Shell() {
    const { initialHome, loading } = useAuth();
    return <>
        <output data-testid="offered" aria-busy={loading}>{String(!!initialHome)}</output>
        <Link to="/">Home link</Link>
        <Link to="/elsewhere">Leave</Link>
        <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/sign-in" element={<SignInPage />} />
            <Route path="/elsewhere" element={<p>Other page</p>} />
        </Routes>
    </>;
}

function app(at = "/") {
    return <StrictMode><AuthProvider initialPage={at === "/" ? "home" : "account"}>
        <DayProvider><MemoryRouter initialEntries={[at]}><Shell /></MemoryRouter></DayProvider>
    </AuthProvider></StrictMode>;
}

function backend(initial: unknown = { ...account, home: library }) {
    const fake = installFakeBackend();
    fake.route("GET /api/auth/session", () => jsonResponse({ session: { user } }));
    fake.route("GET " + startup, () => jsonResponse({ session: { user }, account: initial }));
    fake.route("GET " + fallback, () => jsonResponse(initial));
    fake.route("GET /api/account/bootstrap", () => jsonResponse({ session: { user }, account }));
    fake.route("GET /api/account", () => jsonResponse(account));
    fake.route("GET " + combined, () => jsonResponse(fresh));
    return { ...fake, paths: () => fake.calls.map(request => request.path) };
}

beforeEach(() => {
    workspace.accountId = user.id;
    workspace.isLocked = false;
    workspace.state = "unlocked";
});
afterEach(() => {
    cleanup();
    handleRemoteSignOut();
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

it("opens both feeds in one request, then makes one fresh read per focus or new visit", async () => {
    const fake = backend();
    const { store } = customRender(app());
    await screen.findByText("Home Pool");
    expect(screen.getByText("Teaching Pool")).toBeVisible();
    expect(screen.queryByText("Duplicate")).toBeNull();
    expect(screen.getByTestId("offered")).toHaveTextContent("false");
    expect(fake.paths()).toEqual(paths);
    expect(JSON.stringify(store.getState())).not.toContain("Teaching Pool");
    expect(JSON.stringify(window.history.state)).not.toContain("Teaching Pool");
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(screen.getByText("Fresh Pool")).toBeVisible();
    expect(screen.queryByText("Home Pool")).toBeNull();
    fireEvent.click(screen.getByText("Leave"));
    fireEvent.click(screen.getByText("Home link"));
    await screen.findByText("Fresh Pool");
    expect(fake.paths()).toEqual([...paths, combined, combined]);
});

it.each(["missing", "wrong profile", "wrong capabilities"])("rechecks an unusable startup account (%s)", async reason => {
    const fake = backend();
    const initial = reason === "missing" ? undefined : {
        ...account, home: fresh,
        ...reason === "wrong profile" ? { profile: { ...account.profile, id: "other" } }
            : { capabilities: { ...account.capabilities, accountId: "other" } },
    };
    fake.route("GET " + startup, () => jsonResponse({ session: { user }, account: initial }));
    customRender(app());
    await screen.findByText("Home Pool");
    expect(screen.queryByText("Fresh Pool")).toBeNull();
    expect(fake.paths()).toEqual([startup, fallback]);
});

it("does not fall back to a second identity read when startup fails", async () => {
    const fake = backend();
    fake.route("GET " + startup, () => textResponse("Not found", 404));
    customRender(app());
    await waitFor(() => expect(screen.getByTestId("offered")).toHaveAttribute("aria-busy", "false"));
    expect(screen.queryByText("Home Pool")).toBeNull();
    expect(fake.paths()).toEqual([startup]);
});

it.each(["included", "missing account", "wrong account"] as const)("hands off Home only on the first verified login (%s)", async mode => {
    const fake = backend();
    const signIn = "/api/auth/sign-in";
    fake.route("GET /api/account/bootstrap", () => jsonResponse({ session: null }));
    const included = {
        ...account, home: library,
        capabilities: { ...account.capabilities, accountId: mode === "wrong account" ? "two" : user.id },
    };
    fake.route("POST " + signIn, () => jsonResponse({
        session: { user }, account: mode === "missing account" ? undefined : included,
    }));
    const { store } = customRender(app("/sign-in"));
    await waitFor(() => expect(fake.paths()).toEqual(["/api/account/bootstrap"]));
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: user.email } });
    fireEvent.change(screen.getByLabelText(/^(Create a password|Password)$/), { target: { value: "synthetic" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByText(mode === "included" ? "Home Pool" : "Fresh Pool");
    const calls = ["/api/account/bootstrap", signIn, ...(mode === "included" ? [] : ["/api/account", combined])];
    expect(fake.paths()).toEqual(calls);
    expect(fake.callsTo("POST " + signIn)[0].body).toMatchObject({ include: "home" });
    expect(JSON.stringify(store.getState())).not.toContain("Teaching Pool");
    expect(JSON.stringify(window.history.state)).not.toContain("Teaching Pool");
    fireEvent.click(screen.getByText("Leave"));
    await screen.findByText("Other page");
    fireEvent.click(screen.getByText("Home link"));
    await screen.findByText("Fresh Pool");
    expect(fake.paths()).toEqual([...calls, combined]);
    expect(screen.queryByText("Home Pool")).toBeNull();
});

it("keeps deep links and later auth checks account-only", async () => {
    const fake = backend();
    customRender(app("/elsewhere"));
    await waitFor(() => expect(fake.paths()).toEqual(["/api/account/bootstrap"]));
    await act(async () => { await refreshSession(); });
    expect(fake.paths()).toEqual(["/api/account/bootstrap", "/api/auth/session", "/api/account"]);
});

it("opens the name prompt on Home after creating an account from an instructor link", async () => {
    const fake = backend();
    fake.route("GET /api/account/bootstrap", () => jsonResponse({ session: null }));
    fake.route("POST /api/auth/sign-up", () => jsonResponse({ session: { user } }));
    fake.route("GET /api/account", () => jsonResponse({
        profile: { ...user, first_name: "", last_name: "" },
        capabilities: { ...account.capabilities, roles: [] },
    }));
    customRender(<AuthProvider initialPage="account">
        <DayProvider>
            <MemoryRouter initialEntries={["/instructor/my-classes?session=teach"]}>
                <Routes>
                    <Route path="/instructor/my-classes" element={<InstructorLayout>Classes</InstructorLayout>} />
                    <Route path="/sign-in" element={<SignInPage />} />
                    <Route path="/" element={<Layout>Home</Layout>} />
                </Routes>
            </MemoryRouter>
        </DayProvider>
    </AuthProvider>);
    fireEvent.click(await screen.findByRole("link", { name: "Sign in" }));
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: user.email } });
    fireEvent.change(screen.getByLabelText("Create a password"), { target: { value: "synthetic" } });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByRole("heading", { name: "Complete your profile" })).toBeVisible();
    expect(fake.paths()).toEqual(["/api/account/bootstrap", "/api/auth/sign-up", "/api/account"]);
});

it("does not include instructor data on refresh for a supervisor-only account", async () => {
    const fake = backend({ ...account, capabilities: { ...account.capabilities, roles: [] }, home: library });
    fake.route("GET /api/sessions/mine", () => jsonResponse({ sessions: [], centres: [] }));
    customRender(app());
    await screen.findByText("Home Pool");
    expect(screen.queryByText("Teaching Pool")).toBeNull();
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(fake.paths()).toEqual([...paths, "/api/sessions/mine"]);
});

it.each(["absent", "expired", "written", "navigated"])("rejects stale or missing Home data (%s)", async reason => {
    const pending = gate<void>();
    const home = reason === "absent" ? undefined : reason === "expired"
        ? { ...library, assignments: [{ ...library.assignments[1], windowEnd: new Date(0).toISOString() }] }
        : library;
    const fake = backend();
    fake.route("GET " + startup, async () => {
        await pending.promise;
        return jsonResponse({ session: { user }, account: { ...account, home } });
    });
    customRender(app());
    await waitFor(() => expect(fake.paths()).toEqual(paths));
    if (reason === "written") notifySessionDataWritten("session");
    if (reason === "navigated") {
        fireEvent.click(screen.getByText("Leave"));
        fireEvent.click(screen.getByText("Home link"));
    }
    await act(async () => pending.release());
    await screen.findByText("Fresh Pool");
    expect(screen.queryByText("Home Pool")).toBeNull();
    expect(fake.paths()).toEqual([...paths, combined]);
});

it("discards delayed Home data when the account changes during sign-in", async () => {
    const pending = gate<void>();
    const other = { ...user, id: "two" };
    const fake = backend();
    fake.route("GET " + startup, () => jsonResponse({ session: { user } }));
    fake.route("GET " + fallback, async () => {
        await pending.promise;
        return jsonResponse({ ...account, home: library });
    });
    customRender(app());
    await waitFor(() => expect(fake.paths()).toEqual([...paths, fallback]));
    workspace.accountId = other.id;
    fake.route("GET /api/auth/session", () => jsonResponse({ session: { user: other } }));
    fake.route("GET /api/account", () => jsonResponse({
        profile: { ...account.profile, id: other.id },
        capabilities: { ...account.capabilities, accountId: other.id },
    }));
    await act(async () => { await refreshSession(); });
    await screen.findByText("Fresh Pool");
    await act(async () => pending.release());
    expect(screen.queryByText("Home Pool")).toBeNull();
    expect(screen.getByText("Fresh Pool")).toBeVisible();
    expect(fake.paths()).toEqual([...paths, fallback, "/api/auth/session", "/api/account", combined]);
});

it("rechecks both feeds once at the first live coverage boundary", async () => {
    vi.useFakeTimers();
    const deadline = new Date(Date.now() + 1000).toISOString();
    const fake = backend({ ...account, home: {
        ...library, assignments: [{ ...library.assignments[1], windowEnd: deadline }],
    } });
    await act(async () => { customRender(app()); });
    expect(screen.getByText("Teaching Pool")).toBeVisible();
    expect(fake.paths()).toEqual(paths);
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(screen.queryByText("Teaching Pool")).toBeNull();
    expect(screen.getByText("Fresh Pool")).toBeVisible();
    expect(fake.paths()).toEqual([...paths, combined]);
});

it("checks again after a manual unlock without reusing the initial account result", async () => {
    const fake = backend();
    const view = customRender(app());
    await screen.findByText("Home Pool");
    workspace.isLocked = true;
    workspace.state = "locked";
    view.rerender(app());
    workspace.isLocked = false;
    workspace.state = "unlocked";
    view.rerender(app());
    await screen.findByText("Fresh Pool");
    expect(screen.queryByText("Home Pool")).toBeNull();
    expect(fake.paths()).toEqual([...paths, combined]);
});

it("waits for the compatibility assignment check and hides both feeds when it fails", async () => {
    const pending = gate<void>();
    const fake = backend(account);
    fake.route("GET " + combined, () => jsonResponse({ sessions: library.sessions, centres: [] }));
    fake.route("GET /api/instructor/sessions", async () => { await pending.promise; return textResponse("offline", 503); });
    customRender(app());
    await waitFor(() => expect(fake.paths()).toEqual([...paths, combined, "/api/instructor/sessions"]));
    expect(screen.queryByText("Home Pool")).toBeNull();
    await act(async () => pending.release());
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not verify");
    expect(screen.queryByText("Home Pool")).toBeNull();
});
