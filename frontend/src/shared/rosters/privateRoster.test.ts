import { expect, it, vi } from "vitest";
import { FakeBrowser, WORK_1, WORK_2 } from "../../platform/private-workspace/testing/harness";
import type { PrivateWorkspace } from "../../platform/private-workspace";
import { beginRosterImport, loadRostersFromWorkspace } from "./privateRoster";

function read(ws: PrivateWorkspace, sessionId = WORK_1, requireSessionRecord = false) {
    return loadRostersFromWorkspace({
        sessionId, requireSessionRecord,
        workspace: {
            isLocked: ws.getState() !== "unlocked",
            listRosterHandles: id => ws.listHandles("roster", id),
            loadRoster: handle => ws.load(handle),
        },
    });
}

const roster = (sessionId: string, updatedAt: number) => ({
    sessionId, updatedAt,
    students: [{ class_id: WORK_2, name: "Roster " + updatedAt }],
});

it.each([1, 50])("decrypts one selected roster among %i unrelated records after import and unlock", async count => {
    const browser = new FakeBrowser();
    const { workspace } = await browser.openUnlocked();
    for (let i = 0; i < count; i++) {
        await workspace.putRoster(i.toString().padStart(32, "0"), roster(WORK_2, i));
    }
    await workspace.putRoster(WORK_1, roster(WORK_1, 100));
    const load = vi.spyOn(workspace, "load");
    expect((await read(workspace))?.updatedAt).toBe(100);
    expect(load).toHaveBeenCalledOnce();
    workspace.lock();
    expect(await read(workspace)).toBeNull();
    await workspace.unlock();
    load.mockClear();
    expect((await read(workspace))?.updatedAt).toBe(100);
    expect(load).toHaveBeenCalledOnce();
    expect(await workspace.listHandles("roster")).toHaveLength(count + 1);
});

it("discovers another tab's handoff and its replacements without trusting a mutable preview", async () => {
    const browser = new FakeBrowser();
    const { workspace: first } = await browser.openUnlocked();
    await first.putRoster(WORK_1, roster(WORK_1, 10));
    const { workspace: second } = await browser.openUnlocked();
    const previous = await second.putRoster(WORK_2, roster(WORK_2, 11));
    expect((await read(first))?.updatedAt).toBe(10);
    const [local] = await first.listHandles("roster", WORK_2);
    first.peek<{sessionId: string}>(local).sessionId = WORK_1;
    expect(await first.listHandles("roster", WORK_1)).toHaveLength(1);
    await second.updateRecord(previous, roster(WORK_1, 12));
    const updated = await read(first);
    expect(updated?.students.map(s => s.name)).toEqual(["Roster 12"]);
    expect(updated?.updatedAt).toBe(12);
});

it("ignores incomplete imports and distinguishes a handoff from an authenticated session record", async () => {
    const { workspace } = await new FakeBrowser().openUnlocked();
    const token = beginRosterImport(WORK_1);
    try {
        await workspace.putRoster(WORK_2, roster(WORK_1, 1));
        expect(await read(workspace)).toBeNull();
    } finally {
        token.finish();
    }
    expect((await read(workspace))?.updatedAt).toBe(1);
    expect(await read(workspace, WORK_1, true)).toBeNull();
    await workspace.putRoster(WORK_1, roster(WORK_1, 2));
    expect((await read(workspace, WORK_1, true))?.updatedAt).toBe(2);
});
