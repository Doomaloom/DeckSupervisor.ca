import { act, renderHook, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SwimmingSessionDetail } from "../../../../lib/serverApi";
import { getStudentsForDay, setStudentsForDay } from "../../../../lib/storage/storage";
import { setStorageScope } from "../../../../lib/storage/storageScope";
import { gate, installFakeBackend, jsonResponse, textResponse } from "../../../../test/fakeBackend";
import { installLocalStorage } from "../../../../test/storage";
import type { RosterStudent } from "../types";
import { useRosterData } from "./useRosterData";

const auth = vi.hoisted(() => ({ guest: false }));
const workspace = vi.hoisted(() => ({
    accountId: "user",
    isLocked: false,
    listRosterHandles: vi.fn(async (session: string) => [{ workId: session }]),
    loadRoster: vi.fn(),
}));
vi.mock("../../../../app/providers/AuthContext", () => ({
    useAuth: () =>
        auth.guest
            ? { isGuest: true, user: null }
            : { user: { id: "user" }, isGuest: false, capabilities: { accountId: "user" } },
}));
vi.mock("../../../../app/providers/PrivateWorkspaceContext", () => ({
    usePrivateWorkspace: () => workspace,
}));

const SESSION = "sess-1";
const EDITS = `GET /api/roster-edits?sessionId=${SESSION}`;
const student = (id: string): RosterStudent => ({
    id,
    service_name: "Splash 4",
    code: "1001",
    day: "Th",
    time: "09:00-09:30",
    location: "Pool A",
    schedule: "Morning",
    name: "Pat Fake",
    phone: "",
    instructor: "Coach Amy",
    level: "Splash 4",
    registered_level: "Splash 4",
    waitlist: false,
});
const detail = (id: string) =>
    ({
        session: { id },
        access: { mode: "responsible" },
        instructors: [],
        classes: [{ id: "class", code: "1001" }],
    }) as unknown as SwimmingSessionDetail;
const selected = detail(SESSION);
const edits = { classes: [{ class_id: "class", level: "Splash 5" }], enrolments: [] };
let backend: ReturnType<typeof installFakeBackend>;

beforeEach(() => {
    backend = installFakeBackend();
    installLocalStorage();
    window.sessionStorage.clear();
    setStorageScope("roster-data-char");
    setStudentsForDay("Th", [student("guest")], SESSION);
    auth.guest = false;
    workspace.accountId = "user";
    workspace.loadRoster
        .mockReset()
        .mockImplementation(async ({ workId }) => ({ sessionId: workId, students: [student(workId)] }));
    backend.route(EDITS, () => jsonResponse(edits));
});
afterEach(() => vi.unstubAllGlobals());

it("a bare session detail needs just one authenticated edits read and leaves guest data intact", async () => {
    const { result } = renderHook(() => useRosterData("Th", SESSION, selected));
    await waitFor(() => expect(result.current.students[0]?.level).toBe("Splash 5"));
    expect(backend.callsTo(EDITS)).toHaveLength(1);
    expect(backend.calls).toHaveLength(1);
    expect(backend.fetchMock.mock.calls[0][1]?.credentials).toBe("include");
    expect(getStudentsForDay("Th", SESSION)).toEqual([student("guest")]);
});

it("a guest reads nothing from the server or the private workspace", () => {
    auth.guest = true;
    workspace.accountId = "";
    const { result } = renderHook(() => useRosterData("Th", SESSION, null));
    expect(result.current.students).toEqual([student("guest")]);
    expect(backend.calls).toEqual([]);
    expect(workspace.loadRoster).not.toHaveBeenCalled();
});

it("StrictMode issues a single edits read after the local roster loads", async () => {
    const { result } = renderHook(() => useRosterData("Th", SESSION, selected), { wrapper: StrictMode });
    await waitFor(() => expect(result.current.students[0]?.level).toBe("Splash 5"));
    expect(backend.callsTo(EDITS)).toHaveLength(1);
});

it("uses the opening edits directly when available", async () => {
    const snapshot = { ...selected, edits };
    const { result } = renderHook(() => useRosterData("Th", SESSION, snapshot));
    await waitFor(() => expect(result.current.students[0]?.level).toBe("Splash 5"));
    expect(backend.calls).toEqual([]);
});

it("keeps the unedited private roster hidden if the initial level read fails", async () => {
    backend.route(EDITS, () => textResponse("Offline", 503));
    const { result } = renderHook(() => useRosterData("Th", SESSION, selected));
    await waitFor(() => expect(result.current.openingFailed).toBe(true));
    expect(result.current.students).toEqual([]);
    expect(result.current.verified).toBe(false);
});

it("ignores late edits after a switch and never applies them to the new session", async () => {
    const slow = gate<Response>();
    backend.route(EDITS, () => slow.promise);
    backend.route("GET /api/roster-edits?sessionId=other", () =>
        jsonResponse({ classes: [], enrolments: [] }),
    );
    const { result, rerender } = renderHook(
        (current: SwimmingSessionDetail) => useRosterData("Th", current.session.id, current),
        { initialProps: selected },
    );
    await waitFor(() => expect(backend.callsTo(EDITS)).toHaveLength(1));
    expect(result.current.students).toEqual([]);
    rerender(detail("other"));
    await waitFor(() => expect(result.current.students[0]?.id).toBe("other"));
    await act(async () => slow.release(jsonResponse(edits)));
    expect(result.current.students[0].level).toBe("Splash 4");
    expect(getStudentsForDay("Th", SESSION)).toEqual([student("guest")]);
});
