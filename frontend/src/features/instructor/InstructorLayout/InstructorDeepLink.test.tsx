import { StrictMode } from "react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SessionBoundary } from "../../../app/SessionBoundary";
import { usePageHandoff } from "../../../app/hooks/usePageHandoff";
import type { AccountCapabilities } from "../../../lib/serverApi";
import { gate, installFakeBackend, jsonResponse } from "../../../test/fakeBackend";
import { readyStore } from "../../../test/readyStore";
import { act, customRender, fireEvent, renderHook, screen, waitFor } from "../../../test/render";
import { useInstructorSession } from "../session/InstructorSessionContext";
import { beginInstructorOpening, InstructorOpeningContext, type InstructorOpening } from "../session/instructorOpening";
import InstructorLayout from "./InstructorLayout.component";

const mocks = vi.hoisted(() => ({
    auth: {
        user: { id: "staff" }, loading: false, isGuest: false, capabilities: { accountId: "staff" },
        workflowCapabilities: { instructor: true, supervisor: true }, signOut: vi.fn(),
    },
    handles: vi.fn(async (id: string) => [{ workId: id }]),
    read: vi.fn(async ({ workId }: { workId: string }) => ({ sessionId: workId, students: [] })),
}));
vi.mock("../../../app/providers/AuthContext", () => ({ useAuth: () => mocks.auth }));
vi.mock("../../../app/csv-import/CsvImportFlowContext", () => ({ useCsvImportFlow: () => ({}) }));
vi.mock("../../../app/providers/PrivateWorkspaceContext", () => ({
    usePrivateWorkspace: () => ({
        accountId: "staff", isLocked: false, state: "unlocked", listRosterHandles: mocks.handles, loadRoster: mocks.read,
    }),
}));

const first = "00000000-0000-4000-8000-000000000001";
const second = "00000000-0000-4000-8000-000000000002";
const assignments = "GET /api/instructor/sessions?classesFor=" + first;
const mine = "GET /api/sessions/mine";
const link = (id: string) => "/instructor/my-classes?session=" + id;
const schedule = {
    sessions: [first, second].map(id => ({
        id, location: id === first ? "Cedar" : "Birch", session_day: "Mo", session_season: "Spring",
        session_year: 2026, start_date: null, end_date: null, weeks: [],
    })),
    classes: [{ id: "A", session_id: first, instructor: "Private coach" }],
};
const roles = (access = "linked") => ({
    sessions: [{ id: first, access, weekday: 1, start_time: "10:00", end_time: "11:00" }], centres: [],
});
let backend: ReturnType<typeof installFakeBackend>;
const requests = () => backend.calls.map(c => c.method + " " + c.path).sort();

function TeachingPage() {
    const { classes, reloadCoverage } = useInstructorSession();
    return <section aria-label="Private page">
        {classes[0]?.instructor}
        <button onClick={reloadCoverage}>Recheck coverage</button>
    </section>;
}

function openLink(takeOpening: (() => InstructorOpening | undefined) | null = null) {
    const router = createMemoryRouter([{
        path: "/instructor/my-classes",
        element: <InstructorLayout><SessionBoundary><TeachingPage /></SessionBoundary></InstructorLayout>,
    }], { initialEntries: [link(first)] });
    customRender(<StrictMode>
        <InstructorOpeningContext.Provider value={takeOpening}>
            <RouterProvider router={router} />
        </InstructorOpeningContext.Provider>
    </StrictMode>, { store: readyStore() });
    return router;
}

function expectMasked() {
    expect(screen.queryByLabelText("Current session")).toBeNull();
    expect(screen.queryByLabelText("Private page")).toBeNull();
    expect(screen.queryByText(/Private coach/)).toBeNull();
}

beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    backend = installFakeBackend();
    mocks.auth.workflowCapabilities.supervisor = true;
});
afterEach(() => vi.unstubAllGlobals());

it.each(["assignments", "role"])("starts both checks together and stays masked when %s arrive first", async firstReply => {
    const scheduleGate = gate<Response>(), roleGate = gate<Response>();
    backend.route(assignments, () => scheduleGate.promise);
    backend.route(mine, () => roleGate.promise);
    openLink();
    await waitFor(() => expect(requests()).toEqual([assignments, mine]));
    expectMasked();
    const finishSchedule = () => scheduleGate.release(jsonResponse(schedule));
    const finishRole = () => roleGate.release(jsonResponse(roles()));
    await act(async () => firstReply === "role" ? finishRole() : finishSchedule());
    expectMasked();
    expect(mocks.handles).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(requests()).toEqual([assignments, mine]);
    await act(async () => firstReply === "role" ? finishSchedule() : finishRole());
    expect(await screen.findByText("Private coach")).toBeVisible();
    expect(screen.getByLabelText("Current session")).toHaveTextContent("Cedar");
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(requests()).toEqual([assignments, mine]);
});

it("keeps one verified teaching page when the phone drawer becomes a desktop sidebar", async () => {
    const desktop = new EventTarget();
    vi.stubGlobal("matchMedia", (query: string) => query === "(min-width: 48rem)" ? desktop : new EventTarget());
    backend.route(assignments, () => jsonResponse(schedule));
    backend.route(mine, () => jsonResponse(roles()));
    openLink();
    const page = await screen.findByLabelText("Private page");
    const navigation = screen.getByRole("navigation", { name: "Instructor navigation" });
    const button = screen.getByRole("button", { name: "Open menu" });
    expect(screen.getByRole("banner")).toHaveTextContent("Instructor • My Classes • Cedar");
    fireEvent.click(button);
    expect(screen.getByRole("main")).toHaveAttribute("inert");
    act(() => { desktop.dispatchEvent(new Event("change")); });
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("main")).not.toHaveAttribute("inert");
    expect(screen.getByRole("navigation")).toBe(navigation);
    expect(screen.getByLabelText("Private page")).toBe(page);
    expect(screen.getByLabelText("Current session")).toHaveTextContent("Cedar");
    expect(requests()).toEqual([assignments, mine]);
});

it("clears a verified role when coverage reloads and rechecks the new assignment", async () => {
    const nextSchedule = gate<Response>(), nextRole = gate<Response>();
    backend.route(assignments, () => jsonResponse(schedule), () => nextSchedule.promise);
    backend.route(mine, () => jsonResponse(roles()), () => nextRole.promise);
    openLink();
    fireEvent.click(await screen.findByRole("button", { name: "Recheck coverage" }));
    expectMasked();
    await act(async () => nextSchedule.release(jsonResponse(schedule)));
    await waitFor(() => expect(backend.callsTo(mine)).toHaveLength(2));
    expectMasked();
    await act(async () => nextRole.release(jsonResponse(roles("responsible"))));
    expect(await screen.findByText("Choose a session on Home")).toBeVisible();
    expectMasked();
    expect(backend.callsTo(assignments)).toHaveLength(2);
});

it("does not apply an earlier link's role to a different selection", async () => {
    const pending = gate<Response>();
    backend.route(assignments, () => jsonResponse(schedule));
    backend.route(mine, () => pending.promise);
    backend.route("GET /api/instructor/sessions/" + second + "/classes", () => jsonResponse({ classes: [] }));
    const router = openLink();
    await waitFor(() => expect(requests()).toEqual([assignments, mine]));
    await act(async () => { await router.navigate(link(second)); });
    await act(async () => pending.release(jsonResponse(roles())));
    expect(await screen.findByText("Choose a session on Home")).toBeVisible();
    expectMasked();
    expect(mocks.handles).not.toHaveBeenCalled();
    expect(backend.callsTo(mine)).toHaveLength(1);
});

it("rejects a role response without a matching teaching assignment", async () => {
    backend.route(mine, () => jsonResponse(roles()));
    backend.route(assignments, () => jsonResponse({ sessions: [], classes: [] }));
    openLink();
    expect(await screen.findByRole("link", { name: "Choose a session" })).toBeVisible();
    expectMasked();
    expect(mocks.handles).not.toHaveBeenCalled();
    expect(requests()).toEqual([assignments, mine]);
});

it("retries only the failed role check without displaying the schedule in the meantime", async () => {
    backend.route(assignments, () => jsonResponse(schedule));
    backend.route(mine, () => jsonResponse({}, 503), () => jsonResponse(roles()));
    openLink();
    const retry = await screen.findByRole("button", { name: "Retry" });
    expectMasked();
    expect(mocks.handles).not.toHaveBeenCalled();
    fireEvent.click(retry);
    expect(await screen.findByText("Private coach")).toBeVisible();
    expect(requests()).toEqual([assignments, mine, mine]);
});

it("keeps the single read for instructor-only links", async () => {
    mocks.auth.workflowCapabilities.supervisor = false;
    backend.route(assignments, () => jsonResponse(schedule));
    openLink();
    expect(await screen.findByText("Private coach")).toBeVisible();
    expect(requests()).toEqual([assignments]);
});

it("uses the CSV assignment read once after import and still verifies the teaching role", async () => {
    const role = gate<Response>();
    backend.route(assignments, () => jsonResponse(schedule));
    backend.route(mine, () => role.promise);
    const { result } = renderHook(() => usePageHandoff<InstructorOpening>());
    const finish = beginInstructorOpening(result.current, mocks.auth.capabilities as AccountCapabilities, 0, first);
    await waitFor(() => expect(requests()).toEqual([assignments]));
    finish();
    openLink(result.current.take);
    await waitFor(() => expect(requests()).toEqual([assignments, mine]));
    expectMasked();
    expect(result.current.take()).toBeUndefined();
    await act(async () => role.release(jsonResponse(roles())));
    expect(await screen.findByText("Private coach")).toBeVisible();
    expect(requests()).toEqual([assignments, mine]);
});

it.each(["blur", "unfinished", "identity", "session", "generation"])(
    "ignores a pending CSV schedule after %s and makes a separate fresh read",
    async reason => {
        mocks.auth.workflowCapabilities.supervisor = false;
        const stale = gate<Response>();
        const session = reason === "session" ? second : first;
        const url = "GET /api/instructor/sessions?classesFor=" + session;
        const empty = () => jsonResponse({ sessions: [], classes: [] });
        backend.route(url, () => stale.promise, empty);
        if (url !== assignments) backend.route(assignments, empty);
        const { result } = renderHook(() => usePageHandoff<InstructorOpening>());
        const account = reason === "identity" ? { ...mocks.auth.capabilities } : mocks.auth.capabilities;
        const finish = beginInstructorOpening(result.current, account as AccountCapabilities, reason === "generation" ? 1 : 0, session);
        if (reason === "blur") fireEvent(window, new Event("blur"));
        if (reason !== "unfinished") finish();
        openLink(result.current.take);
        expect(await screen.findByRole("link", { name: "Choose a session" })).toBeVisible();
        await act(async () => stale.release(jsonResponse(schedule)));
        expectMasked();
        expect(requests()).toEqual([assignments, url].sort());
    },
);
