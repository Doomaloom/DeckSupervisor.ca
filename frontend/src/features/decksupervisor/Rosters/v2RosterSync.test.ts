import { describe, expect, it, vi } from "vitest";
import { loadRostersFromWorkspace } from "./v2RosterSync";

describe("authorized class roster recovery", () => {
    it("does not let an older handoff replace a newer session import", async () => {
        const payloads: Record<string, unknown> = {
            session: { sessionId: "session", updatedAt: 20, students: [{ name: "New", class_id: "a" }] },
            a: { sessionId: "session", updatedAt: 10, students: [{ name: "Old", class_id: "a" }] },
        };
        const workspace = {
            isLocked: false,
            listRosterHandles: vi.fn().mockResolvedValue([{ workId: "session" }, { workId: "a" }]),
            loadRoster: vi.fn(async (handle: { workId: string }) => payloads[handle.workId]),
        };
        const result = await loadRostersFromWorkspace({ sessionId: "session", workspace: workspace as never });
        expect(result?.students.map((student) => student.name)).toEqual(["New"]);
    });

    it("combines readable classes for the requested session and ignores revoked and other-session records", async () => {
        const handles = ["a", "b", "revoked", "other"].map((workId) => ({ workId }));
        const payloads: Record<string, unknown> = {
            a: { sessionId: "session", updatedAt: 1, students: [{ name: "A", class_id: "a" }] },
            b: { sessionId: "session", updatedAt: 2, students: [{ name: "B", class_id: "b" }] },
            other: { sessionId: "other", updatedAt: 3, students: [{ name: "Other" }] },
        };
        const workspace = {
            isLocked: false,
            listRosterHandles: vi.fn().mockResolvedValue(handles),
            loadRoster: vi.fn(async (handle: { workId: string }) => {
                if (handle.workId === "revoked") throw new Error("denied");
                return payloads[handle.workId];
            }),
        };
        const result = await loadRostersFromWorkspace({ sessionId: "session", workspace: workspace as never });
        expect(result?.students.map((student) => student.name)).toEqual(["A", "B"]);
    });
});
