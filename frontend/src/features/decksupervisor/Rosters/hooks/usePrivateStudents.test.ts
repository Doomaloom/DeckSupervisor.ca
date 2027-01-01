import { act, renderHook, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enrolmentsApi, rosterEditsApi } from "../../../../lib/serverApi";
import { getStudentsForDay, setStudentsForDay } from "../../../../lib/storage/storage";
import { FakeLocks } from "../../../../platform/private-workspace/testing/fakeBrowser";
import { makeFamilyMember } from "../../../../shared/rosters/privateStudents";
import { gate } from "../../../../test/fakeBackend";
import type { RosterStudent } from "../types";
import { useRosterEdits } from "./useRosterEdits";
import { usePrivateStudents } from "./usePrivateStudents";

const workspace = vi.hoisted(() => ({
    guest: false, isLocked: false, listRosterHandles: async () => [{ workId: "session" }],
    loadRoster: vi.fn(), updateRecord: vi.fn(), pendingEditsSummary: { items: [] },
}));
vi.mock("./useRosterIdentity", () => ({
    useRosterIdentity: () => ({ workspace, isGuest: workspace.guest, locked: false, accountId: workspace.guest ? null : "user" }),
}));

const original = {
    id: "one", enrolment_id: "one", class_id: "first", name: "Jan King", code: "101",
    service_name: "Private Lesson", day: "Sa", time: "09:00-09:30", location: "Pool",
    schedule: "Sa", instructor: "Sky", phone: "", waitlist: false, level: "Splash 1",
};
const other = { ...original, name: "Kai Ford", id: "two", enrolment_id: "two", class_id: "second", code: "102" };
const member = { ...makeFamilyMember(original, "Pat King", "Splash 2A", "sibling"), enrolment_id: "sibling" };
const roster = (s: RosterStudent) => ({ ...s, serviceName: s.service_name, students: [s] });
let stored: RosterStudent[];

beforeEach(() => {
    vi.clearAllMocks();
    workspace.guest = false;
    stored = [original, other, member];
    workspace.loadRoster.mockImplementation(async () => ({ sessionId: "session", updatedAt: 1, students: stored }));
    workspace.updateRecord.mockImplementation(async (_, payload) => { stored = payload.students; });
    let revision = 5;
    vi.stubGlobal("fetch", vi.fn(async (path: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body ?? "{}"));
        if (path.endsWith("/enrolments")) {
            return Response.json({ enrolments: [{ match_key: body.match_keys[0], enrolment_id: "added" }] });
        }
        if (!path.endsWith("/result-roster")) throw new Error("Unexpected request");
        if (init.method === "PUT") return Response.json({ revision: ++revision, level: body.familyMember.level ?? null });
        return Response.json({ revision, confirmed: true, enrolmentIds: ["one", "two", "sibling", "other-device"] });
    }));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function setup() {
    return renderHook(() => {
        const [students, setStudents] = useState(stored);
        const options = { sessionId: "session", selectedDay: "Sa", canEdit: true, setStudents };
        const edits = useRosterEdits({ ...options, students, currentUserId: "user" });
        const actions = usePrivateStudents({ ...options, customRosters: [], hasPendingLevelChange: edits.hasPendingLevelChange });
        return { actions, students, edits };
    });
}

it.each([true, false])("preserves simultaneous saves to different classes (Web Locks = %s)", async enabled => {
    const locks = enabled ? new FakeLocks() : undefined;
    vi.stubGlobal("navigator", { locks });
    const first = setup();
    const second = setup();
    const wait = gate<void>();
    vi.spyOn(enrolmentsApi, "registerStudent").mockImplementation(async (id, key) => {
        if (id === "first") await wait.promise;
        return { enrolments: [{ enrolment_id: id + "-added", match_key: key }] };
    });
    await act(async () => {
        const a = first.result.current.actions.add(roster(original), "Sam King", original.level);
        const b = second.result.current.actions.add(roster(other), "Jan Ford", other.level);
        await waitFor(() => expect(enrolmentsApi.registerStudent).toHaveBeenCalled());
        wait.release();
        await Promise.all([a, b]);
    });
    expect(stored.map(s => s.id)).toEqual(["one", "two", "sibling", "first-added", "second-added"]);
    if (locks) expect(locks.requests).toEqual(["roster-write:session", "roster-write:session"]);
});

it("sends only an opaque family change and the chosen level, preserving bookings from other devices", async () => {
    const { result } = setup();
    await act(async () => result.current.actions.add(roster(original), "Sam King", "Splash 3"));
    const added = stored.at(-1)!;
    expect(added).toMatchObject({ name: "Sam King", booking_id: "one", enrolment_id: "added", level: "Splash 3" });
    await act(async () => result.current.actions.remove(roster(original), added));
    expect(stored).toEqual([original, other, member]);
    const calls = vi.mocked(fetch).mock.calls;
    expect(JSON.stringify(calls)).not.toMatch(/King|Ford|other-device/);
    const writes = calls.filter(([, init]) => init?.method === "PUT");
    expect(writes.map(([path, init]) => [path, JSON.parse(String(init?.body))])).toEqual([
        ["/api/classes/first/result-roster", { expectedRevision: 5, familyMember: {
            bookingId: "one", enrolmentId: "added", add: true, level: "Splash 3",
        } }],
        ["/api/classes/first/result-roster", { expectedRevision: 6, familyMember: {
            bookingId: "one", enrolmentId: "added", add: false,
        } }],
    ]);
});

it.each(["missing booking", "conflict", "offline"])("leaves the encrypted and visible copies intact after %s", async failure => {
    const { result } = setup();
    if (failure === "missing booking") {
        vi.mocked(fetch).mockResolvedValueOnce(Response.json({ confirmed: true, revision: 8, enrolmentIds: ["different"] }));
    } else {
        vi.spyOn(enrolmentsApi, "changeFamilyMember").mockRejectedValueOnce(
            failure === "conflict" ? { status: 409 } : new Error("offline"),
        );
    }
    await act(async () => {
        const saving = failure === "offline" ? result.current.actions.remove(roster(original), member)
            : result.current.actions.add(roster(original), "Sam King", "Splash 3");
        await expect(saving).rejects.toThrow(failure === "offline" ? "Could not confirm" : "roster changed");
    });
    if (failure === "missing booking") expect(fetch).toHaveBeenCalledOnce();
    expect(workspace.updateRecord).not.toHaveBeenCalled();
    expect(result.current.students).toEqual([original, other, member]);
});

it("recovers a failed device write by retrying the same alias and using the current shared level", async () => {
    const { result } = setup();
    const add = () => result.current.actions.add(roster(original), "Sam King", "Splash 3");
    workspace.updateRecord.mockRejectedValueOnce(new Error("storage full"));
    await act(async () => { await expect(add()).rejects.toThrow("shared roster was updated"); });
    expect(stored).toHaveLength(3);
    vi.spyOn(enrolmentsApi, "changeFamilyMember").mockResolvedValueOnce({ revision: 6, level: "Splash 4" });
    await act(async () => add());
    expect(stored.at(-1)).toMatchObject({ enrolment_id: "added", name: "Sam King", level: "Splash 4" });
    const registrations = vi.mocked(fetch).mock.calls.filter(([path]) => String(path).endsWith("/enrolments"));
    expect(registrations).toHaveLength(2);
    expect(registrations[0][1]?.body).toEqual(registrations[1][1]?.body);
});

it("keeps guest add and remove operations entirely on this device", async () => {
    workspace.guest = true;
    setStudentsForDay("Sa", [original], "session");
    const { result } = setup();
    await act(async () => result.current.actions.add(roster(original), "Sam King", "Splash 3"));
    const added = getStudentsForDay("Sa", "session")[1];
    expect(added).toMatchObject({ name: "Sam King", manual: true, level: "Splash 3" });
    await act(async () => result.current.actions.remove(roster(original), added));
    expect(getStudentsForDay("Sa", "session")).toEqual([original]);
    expect(fetch).not.toHaveBeenCalled();
    expect(workspace.updateRecord).not.toHaveBeenCalled();
});

it("protects a swimmer through an in-flight edit and failure until Retry succeeds", async () => {
    const { result } = setup();
    const wait = gate<void>();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const save = vi.spyOn(rosterEditsApi, "setStudentLevel").mockReturnValueOnce(wait.promise).mockResolvedValue(undefined);
    const remove = () => result.current.actions.remove(roster(original), member);
    act(() => result.current.edits.handleStudentLevelChange(member.id, "Splash 3"));
    await act(async () => { await expect(remove()).rejects.toThrow("level changes"); });
    await act(async () => wait.fail(new Error("offline")));
    expect(result.current.edits.saveStates[original.code].failures).toHaveLength(1);
    await act(async () => { await expect(remove()).rejects.toThrow("retry failed changes"); });
    expect(workspace.updateRecord).not.toHaveBeenCalled();

    await act(async () => result.current.edits.retrySave(original.code, member.id));
    await act(async () => { await remove(); });
    expect(stored).toEqual([original, other]);
    act(() => result.current.edits.retrySave(original.code, member.id));
    expect(save).toHaveBeenCalledTimes(2);
});
