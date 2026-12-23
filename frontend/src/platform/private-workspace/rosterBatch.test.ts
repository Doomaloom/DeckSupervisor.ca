import { expect, it, vi } from "vitest";
import type { KeyProvider, ReleasedKey } from "./keys";
import { WorkspaceError } from "./errors";
import { Sealer } from "./sealing";
import { ACCOUNT_A, ACCOUNT_B, FakeBrowser, WORK_1, WORK_2, reachableMarkers, sampleRoster } from "./testing/harness";

const session = "60000000-0000-4000-8000-000000000001";
type Batch = NonNullable<KeyProvider["rosterKeys"]>;

it("warms a supervisor session once and reuses the key for subsequent saves", async () => {
    const { browser, batch } = fixture();
    const { workspace } = await browser.openUnlocked();
    await workspace.prepareRosterKeys(session);
    expect(browser.provider.calls.create).toBe(1);
    expect(await workspace.listHandles("roster")).toHaveLength(0);
    await workspace.putRoster(session, { sessionId: session });
    await workspace.prepareRosterKeys(session);
    expect(browser.provider.calls.create).toBe(1);
    expect(batch).not.toHaveBeenCalled();
});

it("checks each session import once and reuses the result for a cold or warm save", async () => {
    const browser = new FakeBrowser();
    const { workspace } = await browser.openUnlocked();
    for (const count of [1, 2]) {
        await workspace.prepareSessionRosterKey(session);
        expect(browser.provider.calls.create).toBe(count);
        await workspace.putRoster(session, { sessionId: session });
        expect(browser.provider.calls.create).toBe(count);
    }
    browser.provider.denyAccount(ACCOUNT_A);
    await expect(workspace.prepareSessionRosterKey(session)).rejects.toMatchObject({ code: "key-denied" });
});

it("discards a session key arriving after an account switch", async () => {
    const browser = new FakeBrowser();
    const { workspace } = await browser.openUnlocked();
    const material = new Uint8Array(32).fill(7);
    vi.spyOn(browser.provider, "create").mockImplementationOnce(async () => {
        await workspace.switchScope({ kind: "account", accountId: ACCOUNT_B });
        return { keyRef: "late", material, expiresAtWall: browser.clock.wallNow() + 60000 };
    });
    await expect(workspace.prepareSessionRosterKey(session)).rejects.toMatchObject({ code: "locked" });
    expect(material.every(b => b === 0)).toBe(true);
    expect(await workspace.unlock()).toEqual([]);
});

it("shares a pending roster release only until lock and wipes its late response", async () => {
    const browser = new FakeBrowser();
    const { workspace } = await browser.openUnlocked();
    const { workspace: writer } = await browser.openUnlocked();
    for (let i = 0; i < 4; i++) await writer.putRoster(WORK_1, sampleRoster());
    const handles = await workspace.listHandles("roster");
    const release = browser.provider.release.bind(browser.provider);
    let resume!: () => void;
    const gate = new Promise<void>(resolve => { resume = resolve; });
    let late!: ReleasedKey;
    const requests = vi.spyOn(browser.provider, "release").mockImplementationOnce(async request => {
        late = await release(request);
        await gate;
        return late;
    });
    const reading = Promise.allSettled(handles.map(handle => workspace.load(handle)));
    await vi.waitFor(() => expect(requests).toHaveBeenCalledOnce());
    workspace.lock();
    const restoring = workspace.unlock();
    try {
        await vi.waitFor(() => expect(requests).toHaveBeenCalledTimes(2));
    } finally {
        resume();
    }
    for (const result of await reading) expect(result).toMatchObject({ status: "rejected", reason: { code: "locked" } });
    expect(late.material.every(byte => byte === 0)).toBe(true);
    const recovered = await restoring;
    expect(recovered).toHaveLength(4);
    expect(workspace.peek(recovered[0])).toEqual(sampleRoster());
});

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

it.each([1, 2, 20, 80])("sends the session ID for %i assigned class keys and reuses live keys", async count => {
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
    expect(workspace.peek(restored[0])).toEqual({ sessionId: session });
    expect(batch).toHaveBeenCalledTimes(2);
    expect(batch.mock.calls[1][0].sessionId).toBeUndefined();
    expect(batch.mock.calls[1][0].workIds.slice().sort()).toEqual(ids);
    expect(browser.provider.calls.release).toBe(count);
    expect(keys.every(k => k.material.every(byte => byte === 0))).toBe(true);
});

it("keeps a lone roster on failed verification and retires it only on explicit denial", async () => {
    const { browser, batch } = fixture();
    const { workspace } = await browser.openUnlocked();
    await workspace.putRoster(WORK_1, sampleRoster());
    workspace.lock();
    const removed = browser.idb.deletes;
    batch.mockRejectedValueOnce(new WorkspaceError("key-denied")).mockResolvedValueOnce([null]);
    await expect(workspace.unlock()).rejects.toMatchObject({ code: "key-denied" });
    expect(browser.idb.deletes).toBe(removed);

    expect(await workspace.unlock()).toEqual([]);
    expect(browser.idb.deletes).toBe(removed + 1);
    expect(browser.idb.rows()).toHaveLength(0);
    expect(reachableMarkers(workspace)).toEqual([]);
    workspace.lock();
    expect(await workspace.unlock()).toEqual([]);
    expect(batch).toHaveBeenCalledTimes(2);
    expect(browser.provider.calls.release).toBe(0);
});

it.each(["restore", "damaged record", "lock", "account change"])(
    "bounds cold verification, preserves handle order and stops on invalidation (%s)", async outcome => {
        const { browser, batch } = fixture();
        const { workspace } = await browser.openUnlocked();
        for (let i = 0; i < 6; i++) {
            await workspace.putRoster(i % 2 === 0 ? WORK_1 : WORK_2, { ...sampleRoster(), index: i });
        }
        workspace.lock();
        if (outcome === "damaged record") {
            const [key, row] = browser.idb.rows()[4] as [string, { revision: number }];
            browser.idb.setRaw(key, { ...row, revision: row.revision + 1 });
        }
        let resume!: () => void;
        const gate = new Promise<void>(resolve => { resume = resolve; });
        const open = Sealer.prototype.open;
        const spy = vi.spyOn(Sealer.prototype, "open").mockImplementationOnce(async function (this: Sealer, ...args) {
            const value = await open.call(this, ...args);
            await gate;
            return value;
        });
        try {
            const restoring = workspace.unlock();
            await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(4));
            expect(batch).toHaveBeenCalledOnce();
            if (outcome === "lock" || outcome === "account change") {
                const rejected = expect(restoring).rejects.toMatchObject({ code: "locked" });
                if (outcome === "lock") workspace.lock();
                else await workspace.switchScope({ kind: "account", accountId: ACCOUNT_B });
                resume();
                await rejected;
                expect(spy).toHaveBeenCalledTimes(4);
                expect(workspace.getState()).toBe("locked");
                expect(reachableMarkers(workspace)).toEqual([]);
                expect(browser.idb.rows()).toHaveLength(outcome === "lock" ? 6 : 0);
                return;
            }
            resume();
            const restored = await restoring;
            expect(spy).toHaveBeenCalledTimes(6);
            // One group per work ID. Completion order must not reorder records.
            expect(restored.map(h => workspace.peek<{ index: number }>(h).index)).toEqual(
                outcome === "damaged record" ? [0, 2, 1, 3, 5] : [0, 2, 4, 1, 3, 5]);
            expect(browser.idb.rows()).toHaveLength(restored.length);
        } finally {
            resume();
            spy.mockRestore();
        }
    },
);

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
