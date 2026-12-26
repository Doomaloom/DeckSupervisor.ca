import { MemoryRouter } from "react-router-dom";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import { StrictMode, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NavigationSessionContext } from "../../../app/layout/useNavigationSession";
import type { SwimmingSessionDetail } from "../../../lib/serverApi";
import { setCurrentSessionId } from "../../../lib/storage/sessionStorage";
import { gate, installFakeBackend, jsonResponse, textResponse } from "../../../test/fakeBackend";
import { useRostersLogic } from "./Rosters.logic";
import RostersPage from "./Rosters.component";
import { useRosterData } from "./hooks/useRosterData";
import type { RosterStudent } from "./types";

const mocks = vi.hoisted(() => ({
    day: "Sa",
    auth: {
        isGuest: false, loading: false, user: { id: "a" },
        capabilities: { accountId: "a", roles: [], designations: [], emailConfirmed: true },
    },
    workspace: {
        accountId: "a", isLocked: false, state: "ready", onClear: () => () => {}, setLocalTeamRoster: vi.fn(),
        pendingEditsSummary: { count: 0 },
        listRosterHandles: async (sessionId: string) => [{ workId: sessionId }],
        loadRoster: vi.fn(),
    },
}));
vi.mock("../../../app/providers/AuthContext", () => ({ useAuth: () => mocks.auth }));
vi.mock("../../../app/providers/DayContext", () => ({ useDay: () => ({ selectedDay: mocks.day }) }));
vi.mock("../../../app/providers/PrivateWorkspaceContext", () => ({ usePrivateWorkspace: () => mocks.workspace }));
vi.mock("../../../app/hooks/useCurrentTeam", () => ({ useCurrentTeam: () => ({ currentTeam: null, currentTeamId: null }) }));
vi.mock("../../../app/hooks/useCurrentTerm", () => ({ useCurrentTerm: () => ({ currentTerm: null }) }));
vi.mock("../../../lib/browser/appNotice", () => ({ showAppNotice: vi.fn() }));

const opening = "GET /api/sessions/current/s?include=rosters";
const edits = "GET /api/roster-edits?sessionId=s";
const groups = "GET /api/sessions/s/custom-rosters";
const student = {
    id: "local", enrolment_id: "enrolment", code: "101", name: "Pat Example",
    day: "Sa", time: "09:00-09:30", location: "Pool", schedule: "Sa", phone: "", instructor: "",
    level: "Swimmer 1", service_name: "Swimmer 1", waitlist: false,
};
const detail = {
    session: { id: "s", weekday: 6, year: 2026, season: "Fall", start_date: "2026-09-05" },
    access: { mode: "responsible" }, instructors: [{ id: "coach", display_name: "Coach" }],
    classes: [{ id: "class", code: "101", session_instructor_id: "coach" }], pools: [],
};
const levels = (level: string) => ({
    classes: [{ class_id: "class", level: "Swimmer 2" }],
    enrolments: [{ class_id: "class", enrolment_id: "enrolment", level }],
});
const group = (label: string, revision: number) => ({
    id: "group", label, session_id: "s", session_instructor_id: "coach", revision, weekday: null,
    class_ids: ["class"], enrolment_ids: ["enrolment"],
});
const snapshot = { ...detail, edits: levels("Swimmer 3"), groups: [group("Opening", 1)] };
let backend: ReturnType<typeof installFakeBackend>;
const requests = () => backend.calls.map(c => c.method + " " + c.path);
const supervisor = ({ children }: { children: ReactNode }) => <StrictMode>
    <NavigationSessionContext.Provider value={{ loading: false, session: { id: "s", role: "Supervisor", label: "Saturday" } }}>
        {children}
    </NavigationSessionContext.Provider>
</StrictMode>;
const show = (seen?: string[]) => renderHook(() => {
    const view = useRostersLogic();
    if (view.view !== "partTime") throw new Error("Expected session rosters");
    if (seen) seen.push(...view.rosters.flatMap(r => r.students.map(s => s.level)));
    return view;
}, { wrapper: supervisor });

beforeEach(() => {
    window.sessionStorage.clear();
    setCurrentSessionId("s");
    backend = installFakeBackend();
    mocks.day = "Sa";
    mocks.workspace.isLocked = false;
    mocks.workspace.loadRoster.mockReset().mockImplementation(async ({ workId }) => ({ sessionId: workId, students: [student] }));
});
afterEach(() => vi.unstubAllGlobals());

it("waits for the verified session and applies both projections from one request", async () => {
    const pending = gate<Response>();
    backend.route(opening, () => pending.promise);
    const seen: string[] = [];
    const { result } = show(seen);
    await waitFor(() => expect(mocks.workspace.loadRoster).toHaveBeenCalled());
    expect(result.current.rosters).toEqual([]);
    expect(result.current.opening).toBe("loading");
    expect(result.current.canEditRosters).toBe(false);
    expect(result.current.localUploadReady).toBe(false);
    expect(requests()).toEqual([opening]);
    await act(async () => pending.release(jsonResponse(snapshot)));
    await waitFor(() => expect(result.current.rosters[0]?.students[0]).toMatchObject({
        instructor: "Coach", class_level: "Swimmer 2", level: "Swimmer 3",
    }));
    expect(result.current.customRosters).toMatchObject([{
        serviceName: "Opening", instructor: "Coach", sourceCodes: ["101"], studentIds: ["local"], revision: 1,
    }]);
    expect(result.current.filteredRosters.map(item => item.roster.code)).toEqual(["101"]);
    expect(result.current.sortedRosterItems.map(item => item.roster.code)).toEqual(["101"]);
    expect(new Set(seen)).toEqual(new Set(["Swimmer 3"]));
    expect(result.current.opening).toBeUndefined();
    expect(result.current.canEditRosters).toBe(true);
    expect(requests()).toEqual([opening]);
});

it("shows a loading status instead of an empty or interactive roster and masks a later role downgrade", async () => {
    const pending = gate<Response>();
    const recheck = gate<Response>();
    backend.route(opening, () => pending.promise, () => recheck.promise);
    render(<MemoryRouter><RostersPage /></MemoryRouter>, { wrapper: supervisor });
    expect(screen.getByText("Loading rosters…")).toBeVisible();
    expect(screen.queryByText(/No rosters loaded/)).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    await act(async () => pending.release(jsonResponse(snapshot)));
    expect(await screen.findByRole("button", { name: "Roster Handoff" })).toBeEnabled();
    expect(screen.getAllByText(student.name).length).toBeGreaterThan(0);
    await act(async () => setCurrentSessionId("s"));
    expect(screen.queryByText(student.name)).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    await act(async () => recheck.release(jsonResponse({ ...detail, access: { mode: "linked" } })));
    expect(await screen.findByText(/Couldn’t verify roster access/)).toBeVisible();
    expect(screen.queryByText(student.name)).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(requests()).toEqual([opening, opening]);
});

it("keeps the raw roster and actions hidden if a fallback edit read is slow or denied", async () => {
    const pending = gate<Response>();
    backend.route(opening, () => jsonResponse({ ...detail, groups: [] }));
    backend.route(edits, () => pending.promise);
    const { result } = show();
    await waitFor(() => expect(requests()).toEqual([opening, edits]));
    expect(result.current.rosters).toEqual([]);
    expect(result.current.localUploadReady).toBe(false);
    expect(result.current.canEditRosters).toBe(false);
    await act(async () => pending.release(textResponse("Forbidden", 403)));
    expect(result.current.opening).toBe("unavailable");
    expect(result.current.rosters).toEqual([]);
    expect(result.current.canViewContacts).toBe(false);
});

it("limits mixed coverage to supervised classes, including handoff and duplicate review details", async () => {
    const linked = { ...student, id: "other", name: "Instructor only", class_id: "linked", code: "102" };
    const removed = { ...student, id: "retired", name: "Retired", class_id: "retired" };
    mocks.workspace.loadRoster.mockResolvedValue({
        sessionId: "s", students: [student, linked, removed],
        reviewItems: ["class", "linked", "retired"].map(classId => ({ classId, candidateNames: [classId] })),
    });
    backend.route(opening, () => jsonResponse({
        ...snapshot,
        access: { mode: "covering", linked: true, supervisorWindowEnd: new Date(Date.now() + 60000).toISOString() },
        classes: [
            { ...detail.classes[0], supervisor_covered: true, assigned: false },
            { id: "linked", code: "102", supervisor_covered: false, assigned: true },
        ],
    }));
    const seen: string[] = [];
    const { result } = show(seen);
    await waitFor(() => expect(result.current.opening).toBeUndefined());
    expect(result.current.rosters.flatMap(r => r.students.map(s => s.name))).toEqual([student.name]);
    expect(result.current.handoffClasses.map(c => c.class_id)).toEqual(["class"]);
    expect(result.current.enrolmentReviewItems.map(i => i.classId)).toEqual(["class"]);
    expect(new Set(seen)).toEqual(new Set(["Swimmer 3"]));
    expect(requests()).toEqual([opening]);
});

it("masks the roster as soon as a covering supervisor's window ends, even with a teaching assignment", async () => {
    const deadline = Date.now() + 60000;
    backend.route(opening, () => jsonResponse({
        ...snapshot,
        access: { mode: "covering", linked: true, supervisorWindowEnd: new Date(deadline).toISOString() },
        classes: [{ ...detail.classes[0], supervisor_covered: true, assigned: true }],
    }));
    const { result, rerender } = show();
    await waitFor(() => expect(result.current.rosters).toHaveLength(1));
    const clock = vi.spyOn(Date, "now").mockReturnValue(deadline);
    try {
        rerender();
        expect(result.current.opening).toBe("unavailable");
        expect(result.current.canEditRosters).toBe(false);
        expect(result.current.rosters).toEqual([]);
        expect(result.current.handoffClasses).toEqual([]);
    } finally {
        clock.mockRestore();
    }
    expect(requests()).toEqual([opening]);
});

it("drops retired class IDs on opening but accepts new classes from a later verified CSV replacement", async () => {
    const retired = { ...student, id: "retired", class_id: "removed", name: "Old class" };
    mocks.workspace.loadRoster.mockResolvedValue({ sessionId: "s", students: [retired, student] });
    backend.route(edits, () => jsonResponse({ classes: [], enrolments: [] }));
    const { result } = renderHook(() => useRosterData("Sa", "s", snapshot as unknown as SwimmingSessionDetail));
    await waitFor(() => expect(result.current.verified).toBe(true));
    expect(result.current.students.map(s => s.id)).toEqual([student.id]);
    const replacement: RosterStudent = { ...student, id: "new", class_id: "new-class", code: "205" };
    await act(async () => result.current.setStudents([replacement]));
    expect(result.current.students.map(s => s.id)).toEqual(["new"]);
    expect(requests()).toEqual([edits]);
});

it.each([
    [detail, [edits, groups], "Swimmer 4", "Fallback"],
    [{ ...detail, edits: snapshot.edits }, [groups], "Swimmer 3", "Fallback"],
    [{ ...detail, groups: snapshot.groups }, [edits], "Swimmer 4", "Opening"],
] as const)("reads only missing sections from a partial or bare detail %#", async (response, extra, level, label) => {
    backend.route(opening, () => jsonResponse(response));
    backend.route(edits, () => jsonResponse(levels("Swimmer 4")));
    backend.route(groups, () => jsonResponse({ groups: [group("Fallback", 2)] }));
    const { result } = show();
    await waitFor(() => expect(result.current.rosters[0]?.students[0]?.level).toBe(level));
    expect(result.current.customRosters[0]?.serviceName).toBe(label);
    expect(requests().sort()).toEqual([opening, ...extra].sort());
});

it("resolves the same response locally when the workspace arrives last", async () => {
    const pending = gate<unknown>();
    mocks.workspace.loadRoster.mockReturnValue(pending.promise);
    backend.route(opening, () => jsonResponse(snapshot));
    const { result } = show();
    await waitFor(() => expect(result.current.customRosters[0]?.serviceName).toBe("Opening"));
    expect(result.current.rosters).toEqual([]);
    expect(result.current.opening).toBe("loading");
    expect(result.current.canEditRosters).toBe(false);
    await act(async () => pending.release({ sessionId: "s", students: [student] }));
    await waitFor(() => expect(result.current.rosters[0]?.students[0]?.level).toBe("Swimmer 3"));
    expect(result.current.customRosters[0]).toMatchObject({ sourceCodes: ["101"], studentIds: ["local"] });
    expect(requests()).toEqual([opening]);
});

it("treats empty arrays as loaded and never requests a missing section before authorization", async () => {
    backend.route(opening, () => jsonResponse({ ...detail, edits: { classes: [], enrolments: [] }, groups: [] }));
    const page = show();
    await waitFor(() => expect(page.result.current.rosters[0]?.students[0]?.instructor).toBe("Coach"));
    expect(requests()).toEqual([opening]);
    const denied = "GET /api/sessions/current/other?include=rosters";
    backend.route(denied, () => textResponse("Forbidden", 403));
    await act(async () => setCurrentSessionId("other"));
    expect(page.result.current.rosters).toEqual([]);
    expect(page.result.current.customRosters).toEqual([]);
    expect(page.result.current.localUploadReady).toBe(false);
    expect(requests()).toEqual([opening, denied]);
});

it("refreshes current revisions after a conflict and on day changes without replaying the opening response", async () => {
    backend.route(opening, () => jsonResponse(snapshot));
    backend.route("POST /api/custom-rosters", () => textResponse("Conflict", 409));
    backend.route(groups, () => jsonResponse({ groups: [group("Concurrent edit", 2)] }),
        () => jsonResponse({ groups: [group("Later edit", 3)] }));
    backend.route(edits, () => jsonResponse(levels("Swimmer 5")));
    const { result, rerender } = show();
    await waitFor(() => expect(result.current.rosters[0]?.students[0]?.level).toBe("Swimmer 3"));
    await act(async () => result.current.saveCustomRosters([{ ...result.current.customRosters[0], serviceName: "Edit" }]));
    expect(result.current.customRosters[0]).toMatchObject({ serviceName: "Concurrent edit", revision: 2 });
    mocks.day = "Tu";
    rerender();
    await waitFor(() => expect(result.current.customRosters[0]).toMatchObject({ serviceName: "Later edit", revision: 3 }));
    expect(result.current.rosters[0]?.students[0]?.level).toBe("Swimmer 5");
    expect(backend.callsTo(opening)).toHaveLength(1);
    expect(backend.callsTo(groups)).toHaveLength(2);
    expect(backend.callsTo(edits)).toHaveLength(1);
});

it("reads fresh levels and groups if a workspace unlocks under the same session", async () => {
    backend.route(opening, () => jsonResponse(snapshot));
    backend.route(edits, () => jsonResponse(levels("Swimmer 6")));
    backend.route(groups, () => jsonResponse({ groups: [group("After unlock", 4)] }));
    const { result, rerender } = show();
    await waitFor(() => expect(result.current.rosters[0]?.students[0]?.level).toBe("Swimmer 3"));
    mocks.workspace.isLocked = true;
    rerender();
    expect(result.current.rosters).toEqual([]);
    expect(result.current.customRosters).toEqual([]);
    mocks.workspace.isLocked = false;
    rerender();
    await waitFor(() => expect(result.current.rosters[0]?.students[0]?.level).toBe("Swimmer 6"));
    expect(result.current.customRosters[0]).toMatchObject({ serviceName: "After unlock", revision: 4 });
    expect(requests().sort()).toEqual([opening, groups, edits].sort());
});

it("keeps the private service and family link when preparing a mixed-level handoff", async () => {
    const original = { ...student, service_name: "Private Lesson" };
    const sibling = { ...original, id: "added", enrolment_id: "added", manual: true, booking_id: "enrolment" };
    mocks.workspace.loadRoster.mockResolvedValue({ sessionId: "s", students: [original, sibling] });
    backend.route(opening, () => jsonResponse({ ...snapshot, edits: levels("Splash 2A") }));
    const { result } = show();
    await waitFor(() => expect(result.current.handoffClasses).toMatchObject([{
        level: "Private Lesson",
        students: [{ level: "Splash 2A" }, { manual: true, booking_id: "enrolment" }],
    }]));
});

it("reloads saved teaching levels when a refreshed CSV keeps the same family members", async () => {
    const original = { ...student, service_name: "Private Lesson", class_id: "class" };
    const sibling = { ...original, id: "added", enrolment_id: "added", manual: true, booking_id: "enrolment" };
    mocks.workspace.loadRoster.mockResolvedValue({ sessionId: "s", students: [original, sibling] });
    backend.route(edits, () => jsonResponse({
        classes: [], enrolments: [{ class_id: "class", enrolment_id: "added", level: "Splash 2A" }],
    }));
    const { result } = renderHook(() => useRosterData("Sa", "s", snapshot as unknown as SwimmingSessionDetail));
    await waitFor(() => expect(result.current.verified).toBe(true));
    await act(async () => result.current.replaceImportedStudents([original, sibling]));
    await waitFor(() => expect(result.current.students[1]?.level).toBe("Splash 2A"));
    expect(requests()).toEqual([edits]);
});
