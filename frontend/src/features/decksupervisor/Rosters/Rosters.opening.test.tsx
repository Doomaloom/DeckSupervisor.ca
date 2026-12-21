import { act, renderHook, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setCurrentSessionId } from "../../../lib/storage/sessionStorage";
import { gate, installFakeBackend, jsonResponse, textResponse } from "../../../test/fakeBackend";
import { useRostersLogic } from "./Rosters.logic";

const mocks = vi.hoisted(() => ({
    day: "Sa",
    auth: {
        accountType: "part_time", isGuest: false, loading: false, user: { id: "a" },
        capabilities: { accountId: "a", roles: [], designations: [], emailConfirmed: true },
    },
    workspace: {
        accountId: "a", isLocked: false, state: "ready", onClear: () => () => {}, setLocalTeamRoster: vi.fn(),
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
const show = () => renderHook(() => {
    const view = useRostersLogic();
    if (view.view !== "partTime") throw new Error("Expected session rosters");
    return view;
}, { wrapper: StrictMode });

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
    const { result } = show();
    await waitFor(() => expect(mocks.workspace.loadRoster).toHaveBeenCalled());
    expect(result.current.rosters).toEqual([]);
    expect(requests()).toEqual([opening]);
    await act(async () => pending.release(jsonResponse(snapshot)));
    await waitFor(() => expect(result.current.rosters[0]?.students[0]).toMatchObject({
        instructor: "Coach", class_level: "Swimmer 2", level: "Swimmer 3",
    }));
    expect(result.current.customRosters).toMatchObject([{
        serviceName: "Opening", instructor: "Coach", sourceCodes: ["101"], studentIds: ["local"], revision: 1,
    }]);
    expect(requests()).toEqual([opening]);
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
