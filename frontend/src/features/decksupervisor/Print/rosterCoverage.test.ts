import { expect, it, vi } from "vitest";
import { loadRostersFromWorkspace } from "../../../shared/rosters/privateRoster";
import { registerRostersInWorkspace } from "../Rosters/v2RosterSync";

vi.mock("../../../lib/serverApi", async original => ({
    ...await original<typeof import("../../../lib/serverApi")>(),
    enrolmentsApi: { resolveBatch: async () => ({ revisions: {}, classes: [{ class_id: "a", revision: 1, enrolment_ids: [] }] }) },
}));

it("records only imported classes, even if their rosters are empty", async () => {
    const putRoster = vi.fn();
    await registerRostersInWorkspace({
        sessionId: "session",
        rosters: [{ code: "101", serviceName: "Splash 1", day: "Mo", time: "09:00 - 09:30",
            instructor: "Pat", schedule: "", location: "", students: [] }],
        serverClasses: [{ code: "101", id: "a" }, { code: "102", id: "b" }],
        workspace: { putRoster, isLocked: false },
        sessionRevision: 1,
    });
    expect(putRoster).toHaveBeenCalledWith("session", expect.objectContaining({ loadedClassIds: ["a"] }));
});

it("merges only fresh handoffs, infers older records and invalidates only replaced revisions", async () => {
    const payloads: Record<string, unknown> = {
        session: { updatedAt: 2, students: [{ class_id: "a" }, { class_id: "b" }], classes: [{ class_id: "c" }],
            printRevisions: { a: "old", b: "current" } },
        a: { updatedAt: 3, students: [] },
        // An equally recent handoff must keep the full import and print revision.
        b: { updatedAt: 2, students: [] },
        d: { updatedAt: 3, students: [] },
        stale: { updatedAt: 1, students: [] },
    };
    const result = await loadRostersFromWorkspace({ sessionId: "session", workspace: {
        isLocked: false,
        listRosterHandles: vi.fn().mockResolvedValue(Object.keys(payloads).map(workId => ({ workId }))),
        loadRoster: async <T,>({ workId }: { workId: string }) =>
            ({ sessionId: "session", ...(payloads[workId] as object) }) as T,
    } });
    expect(result?.loadedClassIds?.sort()).toEqual(["a", "b", "c", "d"]);
    expect(result?.printRevisions).toEqual({ b: "current" });
    expect(result?.students).toEqual([{ class_id: "b" }]);
});
