import { act, renderHook, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enrolmentsApi, rosterEditsApi } from "../../../../lib/serverApi";
import { FakeLocks } from "../../../../platform/private-workspace/testing/fakeBrowser";
import { makeFamilyMember } from "../../../../shared/rosters/privateStudents";
import { gate } from "../../../../test/fakeBackend";
import type { RosterStudent } from "../types";
import { useRosterEdits } from "./useRosterEdits";
import { usePrivateStudents } from "./usePrivateStudents";

const workspace = vi.hoisted(() => ({
    isLocked: false, listRosterHandles: async () => [{ workId: "session" }],
    loadRoster: vi.fn(), updateRecord: vi.fn(), pendingEditsSummary: { items: [] },
}));
vi.mock("./useRosterIdentity", () => ({
    useRosterIdentity: () => ({ workspace, isGuest: false, locked: false, accountId: "user" }),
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
    stored = [original, other, member];
    workspace.loadRoster.mockImplementation(async () => ({ sessionId: "session", updatedAt: 1, students: stored }));
    workspace.updateRecord.mockImplementation(async (_, payload) => { stored = payload.students; });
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
    vi.spyOn(rosterEditsApi, "clearStudent").mockResolvedValue(undefined);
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
