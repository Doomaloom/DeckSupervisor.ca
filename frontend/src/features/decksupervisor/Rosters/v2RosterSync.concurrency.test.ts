import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enrolmentsApi, printUpdatesV2Api, resultRosterApi } from "../../../lib/serverApi";
import { registerRostersInWorkspace } from "./v2RosterSync";

function gate() {
    let open!: () => void;
    const wait = new Promise<void>(resolve => { open = resolve; });
    return { wait, open };
}

function fixture() {
    const serverClasses = Array.from({ length: 5 }, (_, i) => ({ code: String(101 + i), id: String(i) }));
    return {
        sessionId: "session",
        serverClasses,
        workspace: { isLocked: false, putRoster: vi.fn() },
        syncPrintHashes: false,
        requireConfirmed: true,
        rosters: serverClasses.map(({ code }) => ({
            code, serviceName: "Swimmer 1", day: "Sa", time: "09:00-09:30",
            location: "Pool", schedule: "Sa", instructor: "",
            students: [{ name: "Session Swimmer", phone: "", instructor: "", level: "Swimmer 1" }],
        })),
    };
}

const revision = { revision: 1, enrolmentIds: [] };
beforeEach(() => {
    vi.spyOn(resultRosterApi, "get").mockResolvedValue(revision);
    vi.spyOn(resultRosterApi, "replace").mockResolvedValue({ revision: 2 });
    vi.spyOn(enrolmentsApi, "register").mockImplementation(async (id, keys) => ({
        enrolments: keys.map(match_key => ({ match_key, enrolment_id: "student-" + id })),
        review: [],
    }));
});
afterEach(() => { vi.restoreAllMocks(); });

it("bounds both phases and preserves CSV order when the first class finishes last", async () => {
    const input = fixture();
    const first = gate(), fifth = gate(), writes = gate(), fourWriting = gate();
    vi.mocked(resultRosterApi.get).mockImplementation(async id => {
        if (id === "0") await first.wait;
        if (id === "4") fifth.open();
        return revision;
    });
    vi.mocked(resultRosterApi.replace).mockImplementation(async () => {
        if (vi.mocked(resultRosterApi.replace).mock.calls.length === 4) fourWriting.open();
        await writes.wait;
        return { revision: 2 };
    });
    const pending = registerRostersInWorkspace(input);
    expect(resultRosterApi.get).toHaveBeenCalledTimes(4);
    await fifth.wait;
    expect(resultRosterApi.replace).not.toHaveBeenCalled();
    first.open();
    await fourWriting.wait;
    expect(resultRosterApi.replace).toHaveBeenCalledTimes(4);
    expect(input.workspace.putRoster).not.toHaveBeenCalled();
    writes.open();
    const saved = await pending;
    const ids = input.serverClasses.map(cls => cls.id);
    expect(saved.students.map(student => student.class_id)).toEqual(ids);
    expect(vi.mocked(resultRosterApi.replace).mock.calls.map(([id]) => id)).toEqual(ids);
});

it("drains pending reads on failure without starting further requests", async () => {
    const input = fixture();
    const reads = gate();
    const error = new Error("conflict");
    vi.mocked(resultRosterApi.get).mockRejectedValueOnce(error).mockImplementation(async () => {
        await reads.wait;
        return revision;
    });
    const pending = registerRostersInWorkspace(input);
    const settled = vi.fn();
    void pending.then(settled, settled);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(settled).not.toHaveBeenCalled();
    reads.open();
    await expect(pending).rejects.toBe(error);
    expect(resultRosterApi.get).toHaveBeenCalledTimes(4);
    expect(enrolmentsApi.register).not.toHaveBeenCalled();
    expect(input.workspace.putRoster).not.toHaveBeenCalled();
});

it("drains in-flight replacements after a conflict and skips queued and downstream writes", async () => {
    const input = { ...fixture(), syncPrintHashes: true };
    const syncHashes = vi.spyOn(printUpdatesV2Api, "syncHashes").mockResolvedValue(undefined);
    const fourWriting = gate(), remaining = gate();
    const conflict = new Error("revision conflict");
    const replace = vi.mocked(resultRosterApi.replace).mockImplementation(async id => {
        if (replace.mock.calls.length === 4) fourWriting.open();
        if (id === "0") {
            await fourWriting.wait;
            throw conflict;
        }
        await remaining.wait;
        return { revision: 2 };
    });
    const pending = registerRostersInWorkspace(input);
    const settled = vi.fn();
    void pending.then(settled, settled);
    await fourWriting.wait;
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(settled).not.toHaveBeenCalled();
    remaining.open();
    await expect(pending).rejects.toBe(conflict);
    expect(replace.mock.calls.map(([id]) => id)).toEqual(["0", "1", "2", "3"]);
    expect(syncHashes).not.toHaveBeenCalled();
    expect(input.workspace.putRoster).not.toHaveBeenCalled();
});

it("stops after losing workspace access during reads", async () => {
    let current = true;
    const pending = registerRostersInWorkspace({ ...fixture(), shouldContinue: () => current });
    current = false;
    await expect(pending).rejects.toThrow(/workspace changed/);
    expect(enrolmentsApi.register).not.toHaveBeenCalled();
    expect(resultRosterApi.replace).not.toHaveBeenCalled();
});

it("blocks every replacement when one booked roster is ambiguous", async () => {
    const input = fixture();
    const last = input.rosters[4];
    last.students.push(last.students[0]);
    await expect(registerRostersInWorkspace(input)).rejects.toThrow(/identity review/);
    expect(resultRosterApi.replace).not.toHaveBeenCalled();
    expect(input.workspace.putRoster).not.toHaveBeenCalled();
});
