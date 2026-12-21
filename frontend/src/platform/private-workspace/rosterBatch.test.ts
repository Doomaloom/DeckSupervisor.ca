import { expect, it, vi } from "vitest";
import type { KeyProvider, ReleasedKey } from "./keys";
import { WorkspaceError } from "./errors";
import { ACCOUNT_A, FakeBrowser, WORK_1, WORK_2 } from "./testing/harness";

const session = "60000000-0000-4000-8000-000000000001";
type Batch = NonNullable<KeyProvider["rosterKeys"]>;

function fixture() {
    const browser = new FakeBrowser();
    const individual = browser.provider;
    const keys: ReleasedKey[] = [];
    const batch = vi.fn<Batch>(async ({ workIds, sessionId, schemaEpoch, accountId }) => {
        return Promise.all(workIds.map(async workId => {
            const request = { accountId, workId, schemaEpoch, purpose: "roster" as const };
            const key = sessionId ? await individual.create(request) : await individual.release(request);
            keys.push(key);
            return key;
        }));
    });
    Object.assign(individual, { rosterKeys: batch });
    return { browser, batch, keys };
}

it.each([2, 20, 80])("uses one batch for %i classes per import or unlock and reuses live keys", async count => {
    const { browser, batch, keys } = fixture();
    const ids = Array.from({ length: count }, (_, i) => i.toString().padStart(32, "0"));
    const { workspace } = await browser.openUnlocked();
    await workspace.prepareRosterKeys(session, ids);
    await Promise.all(ids.map(id => workspace.putRoster(id, { sessionId: session })));
    await workspace.prepareRosterKeys(session, ids);
    expect(batch).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ sessionId: session, accountId: ACCOUNT_A, workIds: ids }));
    expect(browser.provider.calls.create).toBe(count);
    workspace.lock();
    const restored = await workspace.unlock();
    expect(restored).toHaveLength(count);
    expect(batch).toHaveBeenCalledTimes(2);
    expect(batch.mock.calls[1][0].sessionId).toBeUndefined();
    expect(batch.mock.calls[1][0].workIds.sort()).toEqual(ids);
    expect(browser.provider.calls.release).toBe(count);
    expect(keys.every(k => k.material.every(byte => byte === 0))).toBe(true);
});

it("keeps encrypted records on a whole-request denial, then retires only a specifically denied item", async () => {
    const { browser, batch } = fixture();
    const { workspace } = await browser.openUnlocked();
    for (const id of [WORK_1, WORK_2]) await workspace.putRoster(id, { sessionId: session });
    workspace.lock();
    const removed = browser.idb.deletes;
    batch.mockRejectedValueOnce(new WorkspaceError("offline")).mockRejectedValueOnce(new WorkspaceError("key-denied"));
    for (const code of ["offline", "key-denied"]) {
        await expect(workspace.unlock()).rejects.toMatchObject({ code });
        expect(workspace.getState()).toBe("locked");
        expect(browser.idb.deletes).toBe(removed);
    }
    batch.mockImplementationOnce(async ({ workIds, accountId, schemaEpoch }) =>
        Promise.all(workIds.map(workId => workId === WORK_1 ? null :
            browser.provider.release({ workId, accountId, schemaEpoch, purpose: "roster" }))));
    expect((await workspace.unlock()).map(h => h.workId)).toEqual([WORK_2]);
    expect(browser.idb.deletes).toBe(removed + 1);
});

it("discards every buffer if the workspace locks while waiting for a response", async () => {
    const { browser, batch } = fixture();
    const { workspace } = await browser.openUnlocked();
    const released = [WORK_1, WORK_2].map(keyRef => ({
        material: new Uint8Array(32).fill(1), keyRef, expiresAtWall: browser.clock.wallNow() + 60000,
    }));
    batch.mockImplementationOnce(async () => {
        workspace.lock();
        return released;
    });
    await expect(workspace.prepareRosterKeys(session, [WORK_1, WORK_2])).rejects.toMatchObject({ code: "locked" });
    expect(released.every(k => k.material.every(byte => byte === 0))).toBe(true);
    expect(workspace.getState()).toBe("locked");
});
