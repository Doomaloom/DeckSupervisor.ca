import { describe, expect, it } from "vitest";
import { type MemoryKeyProvider, type KeyProvider, type KeyRequest, type ReleasedKey } from "./keys";
import { ACCOUNT_A, ACCOUNT_B, FakeBrowser, WORK_1, WORK_2, advanceActive, expectNoMarkers, nodeCrypto, sampleRoster } from "./testing/harness";
import { HOUR, MINUTE } from "./types";
import type { WorkspaceEvent } from "./types";

type Row = Record<string, unknown>;
const acct = (accountId: string) => ({ kind: "account" as const, accountId });

async function populate(b: FakeBrowser) {
    const t = await b.openUnlocked();
    await t.workspace.putRoster(WORK_1, sampleRoster());
    await t.workspace.putPendingEdit({ workId: WORK_1, editId: "e0000000-0000-4000-8000-000000000001", revision: 4, value: { present: [1, 2] } });
    await t.workspace.putPendingEdit({ workId: WORK_2, editId: "e0000000-0000-4000-8000-000000000002", revision: 9, value: { skill: "ok" } });
    await t.workspace.sealHandoff("a0000000-0000-4000-8000-000000000001", sampleRoster());
    return t;
}

describe("sign-out", () => {
    it("summarises what will be discarded and what is kept, with counts only", async () => {
        const b = new FakeBrowser();
        const t = await populate(b);
        const summary = t.workspace.summarizeSignOut();
        expect(summary).toEqual({
            rosterRecords: 1,
            handoffDrafts: 1,
            pendingEditsRetained: 2,
            pendingEditsExpireAtWall: b.clock.wall + 24 * HOUR,
            warn: true,
        });
        expect(expectNoMarkers(JSON.stringify(summary))).toEqual([]);
    });

    it("warns about nothing when nothing would be lost", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        expect(t.workspace.summarizeSignOut().warn).toBe(false);
    });

    it("clears names, keys, previews and unsent handoffs, retaining only encrypted pending edits", async () => {
        const b = new FakeBrowser();
        const t = await populate(b);
        let previewsRevoked = 0;
        t.workspace.onClear(() => previewsRevoked++);
        const result = await t.workspace.signOut();
        expect(result).toEqual({ rosterDiscarded: 1, handoffsDiscarded: 1, pendingEditsRetained: 2 });
        expect(previewsRevoked).toBeGreaterThan(0);
        expect(t.workspace.getState()).toBe("locked");
        expect(t.workspace.getSnapshot().scopeKind).toBe("none");
        expect((t.workspace as unknown as { keyring: { size: number } }).keyring.size).toBe(0);
        const rows = b.idb.rows() as Array<[string, Row]>;
        expect(rows.map(([, r]) => r.purpose)).toEqual(["pending_edits", "pending_edits"]);
        await expect(t.workspace.putRoster(WORK_1, 1)).rejects.toMatchObject({ code: "not-ready" });
    });

    it("retained records carry only opaque work ID, revision, expiry and edit ID: no name in keys or metadata", async () => {
        const b = new FakeBrowser();
        const t = await populate(b);
        await t.workspace.signOut();
        const rows = b.idb.rows() as Array<[string, Row]>;
        const allowed = ["accountId", "ciphertext", "createdAtWall", "expiresAtWall", "format", "iv", "keyRef", "purpose", "recordId", "revision", "schemaEpoch", "workId"].sort();
        for (const [key, row] of rows) {
            expect(Object.keys(row).sort()).toEqual(allowed);
            const metadata = JSON.stringify([key, row.accountId, row.workId, row.recordId, row.keyRef, row.revision, row.schemaEpoch, row.purpose]);
            expect(expectNoMarkers(metadata)).toEqual([]);
            expect(`${key}${JSON.stringify(row.workId)}${row.recordId}`).toMatch(/^[\w\-"[\],]*$/); // ids are UUID/token characters only
            expect(row.recordId).toMatch(/^e0000000-0000-4000-8000-00000000000[12]$/);
            expect([WORK_1, WORK_2]).toContain(row.workId);
        }
        expect(expectNoMarkers(b.idb.dumpText())).toEqual([]);
        expect(b.idb.dumpText()).not.toContain("a0000000-0000-4000-8000-000000000001");
    });

    it("a sign-out in progress still leaves nothing readable if the process dies right after the lock", async () => {
        const b = new FakeBrowser();
        const t = await populate(b);
        t.workspace.lock("sign-out");
        expect(expectNoMarkers(JSON.stringify(t.workspace))).toEqual([]);
        expect((t.workspace as unknown as { plain: Map<string, unknown> }).plain.size).toBe(0);
    });
});

describe("account switch", () => {
    it("the next account starts empty and cannot see, list or open the first account's pending edits", async () => {
        const b = new FakeBrowser();
        const t = await populate(b);
        await t.workspace.switchScope(acct(ACCOUNT_B));
        expect(t.workspace.getState()).toBe("locked");
        await t.workspace.unlock();
        expect(await t.workspace.listPendingEdits()).toEqual([]);
        expect(await t.workspace.listHandles("roster")).toEqual([]);
        expect(t.workspace.summarizeSignOut()).toMatchObject({ rosterRecords: 0, pendingEditsRetained: 0 });
        expect((b.idb.rows() as Array<[string, Row]>).filter(([, r]) => r.purpose !== "pending_edits")).toHaveLength(0);
        // A's pending edits are still there, isolated, for A.
        expect(b.idb.rows()).toHaveLength(2);
        // B writing the same work ID gets a separate record and cannot overwrite A's
        await t.workspace.putPendingEdit({ workId: WORK_1, editId: "e0000000-0000-4000-8000-000000000001", revision: 1, value: { b: true } });
        expect(b.idb.rows()).toHaveLength(3);
    });

    it("a same-course roster is not carried into the new workspace (acceptance example)", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        await t.workspace.putRoster(WORK_1, sampleRoster());
        await t.workspace.switchScope(acct(ACCOUNT_A)); // same account signs in again on the same browser
        await t.workspace.unlock();
        expect(await t.workspace.listHandles("roster")).toEqual([]);
        expect(b.idb.rows()).toHaveLength(0);
    });

    it("the other account cannot replay: a copied record fails authentication and is purged", async () => {
        // A key service that hands the SAME key to every account isolates the associated data as the only barrier.
        const material = nodeCrypto.getRandomValues(new Uint8Array(32));
        const shared: KeyProvider = {
            create: async (_r: KeyRequest): Promise<ReleasedKey> => ({ keyRef: "shared-key", material: material.slice(), expiresAtWall: Date.UTC(2099, 0, 1) }),
            release: async (_r: KeyRequest): Promise<ReleasedKey> => ({ keyRef: "shared-key", material: material.slice(), expiresAtWall: Date.UTC(2099, 0, 1) }),
        };
        const b = new FakeBrowser();
        const a = await b.openUnlocked({ provider: shared as unknown as MemoryKeyProvider });
        await a.workspace.putPendingEdit({ workId: WORK_1, editId: "e0000000-0000-4000-8000-000000000001", revision: 1, value: { present: true } });
        await a.workspace.signOut();
        const [[key, row]] = b.idb.rows() as Array<[string, Row]>;
        // the attacker rewrites the plaintext owner and the slot key to B's
        const forgedKey = JSON.stringify([ACCOUNT_B, "pending_edits", WORK_1, "e0000000-0000-4000-8000-000000000001"]);
        b.idb.setRaw(forgedKey, { ...row, accountId: ACCOUNT_B });
        expect(key).not.toBe(forgedKey);
        const other = b.tab({ scope: acct(ACCOUNT_B), provider: shared as unknown as MemoryKeyProvider });
        await other.workspace.prepare();
        await other.workspace.unlock();
        const [info] = await other.workspace.listPendingEdits();
        await expect(other.workspace.load(info.handle)).rejects.toMatchObject({ code: "integrity-failure" });
        expect(other.events.some((e: WorkspaceEvent) => e.type === "purged" && e.reason === "integrity-failure")).toBe(true);
        expect((b.idb.rows() as Array<[string, Row]>).some(([k]) => k === forgedKey)).toBe(false);
        expect(await other.workspace.listPendingEdits()).toEqual([]);
        expect(() => other.workspace.peek(info.handle)).toThrowError(expect.objectContaining({ code: "handle-revoked" }));
    });

    it("a value moved to another slot (swapped records) is detected and purged", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        await t.workspace.putPendingEdit({ workId: WORK_1, editId: "e0000000-0000-4000-8000-000000000001", revision: 1, value: { n: 1 } });
        await t.workspace.putPendingEdit({ workId: WORK_1, editId: "e0000000-0000-4000-8000-000000000002", revision: 1, value: { n: 2 } });
        const rows = b.idb.rows() as Array<[string, Row]>;
        b.idb.setRaw(rows[0][0], rows[1][1]);
        t.workspace.lock();
        await t.workspace.unlock();
        const infos = await t.workspace.listPendingEdits();
        expect(infos.map((i) => i.editId)).toEqual(["e0000000-0000-4000-8000-000000000002"]);
        await t.workspace.settled();
        expect(b.idb.rows()).toHaveLength(1);
        expect(t.events.some((e: WorkspaceEvent) => e.type === "purged" && e.reason === "integrity-failure")).toBe(true);
    });
});

describe("returning after sign-out", () => {
    it("the same account recovers its pending edits after 9 hours, after review, and nothing else", async () => {
        const b = new FakeBrowser();
        const t = await populate(b);
        await t.workspace.signOut();
        await b.clock.advance(9 * HOUR);
        await t.workspace.switchScope(acct(ACCOUNT_A));
        await t.workspace.unlock();
        const infos = await t.workspace.listPendingEdits();
        expect(infos.map((i) => [i.workId, i.editId, i.revision])).toEqual([
            [WORK_1, "e0000000-0000-4000-8000-000000000001", 4],
            [WORK_2, "e0000000-0000-4000-8000-000000000002", 9],
        ]);
        expect(await t.workspace.load(infos[0].handle)).toEqual({ present: [1, 2] });
        expect(await t.workspace.listHandles("roster")).toEqual([]);
        expect(infos[0].expiresAtWall - b.clock.wall).toBe(15 * HOUR);
        await t.workspace.discard(infos[0].handle); // accepted or discarded edits are retired
        expect(await t.workspace.listPendingEdits()).toHaveLength(1);
    });

    it("a different account signing in meanwhile does not destroy the original user's edits", async () => {
        const b = new FakeBrowser();
        const t = await populate(b);
        await t.workspace.signOut();
        await b.clock.advance(HOUR);
        await t.workspace.switchScope(acct(ACCOUNT_B));
        await t.workspace.unlock();
        await b.clock.advance(8 * HOUR);
        await t.workspace.switchScope(acct(ACCOUNT_A));
        await t.workspace.unlock();
        expect(await t.workspace.listPendingEdits()).toHaveLength(2);
    });

    it("at 23:59:59.999 the edits are recoverable and at 24:00:00 they are gone", async () => {
        const b = new FakeBrowser();
        const t = await populate(b);
        await t.workspace.signOut();
        await b.clock.advance(24 * HOUR - 1);
        await t.workspace.switchScope(acct(ACCOUNT_A));
        await t.workspace.unlock();
        expect(await t.workspace.listPendingEdits()).toHaveLength(2);
        await advanceActive(b, [t], 1);
        await t.workspace.settled();
        expect(await t.workspace.listPendingEdits()).toEqual([]);
        expect(b.idb.rows()).toHaveLength(0);
    });

    it("after 24 hours a fresh sign-in finds nothing and the bytes are purged at start", async () => {
        const b = new FakeBrowser();
        const t = await populate(b);
        await t.workspace.signOut();
        b.clock.sleep(24 * HOUR, true);
        await t.workspace.switchScope(acct(ACCOUNT_A));
        await t.workspace.unlock();
        expect(await t.workspace.listPendingEdits()).toEqual([]);
        expect(b.idb.rows()).toHaveLength(0);
    });

    it("the server refusing the pending-edit key (lost access) makes the edits unopenable", async () => {
        const b = new FakeBrowser();
        const t = await populate(b);
        await t.workspace.signOut();
        await t.workspace.switchScope(acct(ACCOUNT_A));
        await t.workspace.unlock();
        const [info] = await t.workspace.listPendingEdits();
        t.workspace.lock();
        await t.workspace.unlock();
        const [again] = await t.workspace.listPendingEdits();
        b.provider.revokeAll();
        await expect(t.workspace.load(again.handle)).rejects.toMatchObject({ code: "key-missing" });
        expect(info.workId).toBe(again.workId);
    });

    it("an offline unlock is refused: recovery needs the server", async () => {
        const b = new FakeBrowser();
        const t = await populate(b);
        await t.workspace.signOut();
        await t.workspace.switchScope(acct(ACCOUNT_A));
        t.page.goOffline();
        await expect(t.workspace.unlock()).rejects.toMatchObject({ code: "offline" });
        expect(await b.clock.advance(MINUTE)).toBeUndefined();
    });
});
