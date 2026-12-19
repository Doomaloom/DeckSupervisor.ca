import { describe, expect, it } from "vitest";
import { HOUR, MINUTE, LIMITS } from "./types";
import { ACCOUNT_A, ACCOUNT_B, FakeBrowser, WORK_1, WORK_2, sampleRoster } from "./testing/harness";
import { flush } from "./testing/controlledClock";

const purgedReasons = (events: { type: string; reason?: string }[]) => events.filter((e) => e.type === "purged").map((e) => e.reason);

describe("limits are the documented numbers", () => {
    it("8 hours, 24 hours, 15 minutes", () => {
        expect(LIMITS.roster).toBe(8 * HOUR);
        expect(LIMITS.pending_edits).toBe(24 * HOUR);
        expect(LIMITS.handoff).toBe(15 * MINUTE);
    });
});

describe("roster limit (8 hours)", () => {
    it("is readable 1 ms before 8:00:00 and gone, purged and revoked at exactly 8:00:00", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        const h = await t.workspace.putRoster(WORK_1, sampleRoster());
        await b.clock.advance(8 * HOUR - 1);
        expect(t.workspace.getState()).toBe("unlocked");
        expect(t.workspace.remainingMs(h)).toBe(1);
        expect(t.workspace.peek(h)).toBeTruthy();
        await b.clock.advance(1);
        expect(() => t.workspace.peek(h)).toThrowError(expect.objectContaining({ code: "handle-revoked" }));
        await t.workspace.settled();
        expect(b.idb.rows()).toHaveLength(0);
        expect(purgedReasons(t.events)).toContain("expired");
    });

    it("reports each expired active work once and leaves unrelated rosters readable", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        await t.workspace.putRoster(WORK_1, sampleRoster());
        await t.workspace.putRoster(WORK_1, sampleRoster());
        await b.clock.advance(HOUR);
        const current = await t.workspace.putRoster(WORK_2, sampleRoster());
        await b.clock.advance(7 * HOUR);
        expect(t.events.filter(e => e.type === "roster-expired")).toEqual([{ type: "roster-expired", workIds: [WORK_1] }]);
        expect(t.workspace.peek(current)).toEqual(sampleRoster());
    });

    it("is not extended by reads, edits, unlock or refresh signals", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        const h = await t.workspace.putRoster(WORK_1, sampleRoster());
        const [[, first]] = b.idb.rows() as [[string, { createdAtWall: number; expiresAtWall: number }]];
        await b.clock.advance(4 * HOUR);
        await t.workspace.load(h);
        const h2 = await t.workspace.updateRecord(h, { ...sampleRoster(), edited: true });
        expect(h2.revision).toBe(2);
        const [[, second]] = b.idb.rows() as [[string, { createdAtWall: number; expiresAtWall: number; revision: number }]];
        expect(second.createdAtWall).toBe(first.createdAtWall);
        expect(second.expiresAtWall).toBe(first.expiresAtWall);
        t.workspace.lock();
        await t.workspace.unlock(); // a fresh key release does not extend either
        t.page.emit("online");
        await b.clock.advance(4 * HOUR - 1);
        const [live] = await t.workspace.listHandles("roster");
        expect(t.workspace.remainingMs(live)).toBe(1);
        await b.clock.advance(1);
        await t.workspace.settled();
        expect(b.idb.rows()).toHaveLength(0);
    });

    it("an expired record is never returned, never written back and is purged", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        const h = await t.workspace.putRoster(WORK_1, sampleRoster());
        await b.clock.advance(8 * HOUR);
        const putsBefore = b.idb.puts;
        await expect(t.workspace.updateRecord(h, { late: true })).rejects.toMatchObject({ code: "handle-revoked" });
        await expect(t.workspace.load(h)).rejects.toMatchObject({ code: "handle-revoked" });
        expect(b.idb.puts).toBe(putsBefore);
        expect(b.idb.rows()).toHaveLength(0);
    });

    it("a locked tab still purges at expiry and the roster is not recoverable afterwards", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        await t.workspace.putRoster(WORK_1, sampleRoster());
        t.workspace.lock();
        await b.clock.advance(8 * HOUR - 1);
        expect(t.workspace.getState()).toBe("locked");
        expect(b.idb.rows()).toHaveLength(1);
        await b.clock.advance(1);
        await t.workspace.settled();
        expect(b.idb.rows()).toHaveLength(0);
        expect(t.events.some(e => e.type === "roster-expired")).toBe(false);
        expect(await t.workspace.unlock()).toEqual([]);
    });

    it("a key the server refuses to release (expired) makes the roster unrecoverable and purges it", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        await t.workspace.putRoster(WORK_1, sampleRoster());
        t.workspace.lock();
        b.provider.revokeAll(); // server-side revocation / loss of authority
        expect(t.events.some(e => e.type === "roster-expired")).toBe(false);
        expect(await t.workspace.unlock()).toEqual([]);
        await t.workspace.settled();
        expect(b.idb.rows()).toHaveLength(0);
        expect(purgedReasons(t.events)).toContain("key-unavailable");
    });

    it("recovers after a reload within the window (new tab, same account) and not for another account", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        await t.workspace.putRoster(WORK_1, sampleRoster());
        await b.clock.advance(2 * HOUR);
        const reloaded = b.tab();
        await reloaded.workspace.prepare();
        expect(reloaded.workspace.getState()).toBe("locked"); // starts locked
        const handles = await reloaded.workspace.unlock();
        expect(handles).toHaveLength(1);
        expect(reloaded.workspace.peek<ReturnType<typeof sampleRoster>>(handles[0]).swimmers).toHaveLength(1);
        const other = b.tab({ scope: { kind: "account", accountId: ACCOUNT_B } });
        await other.workspace.prepare();
        expect(await other.workspace.unlock()).toEqual([]);
    });
});

describe("coverage window", () => {
    it("a roster written under a known coverage end expires at the coverage end", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        t.workspace.setPermissionDeadline(b.clock.wall + 30 * MINUTE);
        const h = await t.workspace.putRoster(WORK_1, sampleRoster());
        expect(t.workspace.remainingMs(h)).toBe(30 * MINUTE);
        await b.clock.advance(30 * MINUTE - 1);
        expect(t.workspace.peek(h)).toBeTruthy();
        await b.clock.advance(1);
        expect(() => t.workspace.peek(h)).toThrowError(expect.objectContaining({ code: "handle-revoked" }));
        await t.workspace.settled();
        expect(b.idb.rows()).toHaveLength(0);
    });

    it("a coverage end learned later shortens an existing roster but not pending edits", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        const h = await t.workspace.putRoster(WORK_1, sampleRoster());
        await t.workspace.putPendingEdit({ workId: WORK_1, editId: "e0000000-0000-4000-8000-000000000001", revision: 3, value: { mark: 1 } });
        t.workspace.setPermissionDeadline(b.clock.wall + 10 * MINUTE);
        expect(t.workspace.remainingMs(h)).toBe(10 * MINUTE);
        await b.clock.advance(10 * MINUTE);
        await t.workspace.settled();
        expect(b.idb.rows().map(([, r]) => (r as { purpose: string }).purpose)).toEqual(["pending_edits"]);
    });

    it("a coverage end already in the past refuses to create a roster", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        t.workspace.setPermissionDeadline(b.clock.wall - 1);
        await expect(t.workspace.putRoster(WORK_1, sampleRoster())).rejects.toMatchObject({ code: "expired" });
        expect(b.idb.rows()).toHaveLength(0);
    });
});

describe("pending edit limit (24 hours)", () => {
    const edit = { workId: WORK_1, editId: "e0000000-0000-4000-8000-000000000001", revision: 7, value: { present: true } };

    it("is present at 23:59:59.999 and gone at 24:00:00, and expiry never writes", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        await t.workspace.putPendingEdit(edit);
        t.workspace.lock();
        await b.clock.advance(24 * HOUR - 1);
        const putsBefore = b.idb.puts;
        await t.workspace.unlock();
        const [info] = await t.workspace.listPendingEdits();
        expect(info.revision).toBe(7);
        expect(await t.workspace.load(info.handle)).toEqual({ present: true });
        await b.clock.advance(1);
        await t.workspace.settled();
        expect(await t.workspace.listPendingEdits()).toEqual([]);
        expect(b.idb.rows()).toHaveLength(0);
        expect(b.idb.puts).toBe(putsBefore); // expiry deleted; it never wrote anything
    });

    it("a retry with the same edit ID keeps one record and the original deadline", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        await t.workspace.putPendingEdit(edit);
        await b.clock.advance(3 * HOUR);
        await t.workspace.putPendingEdit({ ...edit, revision: 8 });
        expect(b.idb.rows()).toHaveLength(1);
        const [info] = await t.workspace.listPendingEdits();
        expect(info.revision).toBe(8);
        expect(info.expiresAtWall - b.clock.wall).toBe(21 * HOUR);
    });

    it("an expired edit cannot be resurrected by re-submitting its ID", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        await t.workspace.putPendingEdit(edit);
        await b.clock.advance(24 * HOUR);
        await t.workspace.settled();
        const fresh = b.tab();
        await fresh.workspace.prepare();
        await fresh.workspace.unlock();
        expect(await fresh.workspace.listPendingEdits()).toEqual([]);
    });
});

describe("handoff limit (15 minutes)", () => {
    it("the sender's draft and the sealed content are valid until, not at, 15:00", async () => {
        const b = new FakeBrowser();
        const sender = await b.openUnlocked();
        const recipient = await b.openUnlocked({ scope: { kind: "account", accountId: ACCOUNT_B } });
        const { handle, transport } = await sender.workspace.sealHandoff("a0000000-0000-4000-8000-000000000001", sampleRoster());
        b.provider.allowHandoffRecipient("a0000000-0000-4000-8000-000000000001", ACCOUNT_B);
        expect(transport.expiresAtWall - transport.createdAtWall).toBe(15 * MINUTE);
        await b.clock.advance(15 * MINUTE - 1);
        expect(sender.workspace.peek(handle)).toBeTruthy();
        const claimed = await recipient.workspace.acceptHandoff(transport, WORK_1);
        expect(recipient.workspace.peek<ReturnType<typeof sampleRoster>>(claimed).swimmers[0].level).toBe(3);
        expect(recipient.workspace.remainingMs(claimed)).toBe(8 * HOUR); // 8 hours from the claim
        await b.clock.advance(1);
        await sender.workspace.settled();
        expect(() => sender.workspace.peek(handle)).toThrowError(expect.objectContaining({ code: "handle-revoked" }));
    });

    it("a claim at exactly 15:00 fails, and only one claim can ever succeed", async () => {
        const b = new FakeBrowser();
        const sender = await b.openUnlocked();
        const recipient = await b.openUnlocked({ scope: { kind: "account", accountId: ACCOUNT_B } });
        const { transport } = await sender.workspace.sealHandoff("a0000000-0000-4000-8000-000000000002", sampleRoster());
        b.provider.allowHandoffRecipient("a0000000-0000-4000-8000-000000000002", ACCOUNT_B);
        await b.clock.advance(14 * MINUTE);
        await recipient.workspace.acceptHandoff(transport, WORK_1);
        await expect(recipient.workspace.acceptHandoff(transport, WORK_2)).rejects.toMatchObject({ code: "key-denied" });
        await b.clock.advance(1 * MINUTE);
        await expect(recipient.workspace.acceptHandoff(transport, WORK_2)).rejects.toMatchObject({ code: "expired" });
    });

    it("a different account cannot claim, and a forged epoch is refused", async () => {
        const b = new FakeBrowser();
        const sender = await b.openUnlocked();
        const stranger = await b.openUnlocked({ scope: { kind: "account", accountId: ACCOUNT_B } });
        const { transport } = await sender.workspace.sealHandoff("a0000000-0000-4000-8000-000000000003", sampleRoster());
        await expect(stranger.workspace.acceptHandoff(transport, WORK_1)).rejects.toMatchObject({ code: "key-denied" });
        await expect(stranger.workspace.acceptHandoff({ ...transport, schemaEpoch: "old" }, WORK_1)).rejects.toMatchObject({ code: "wrong-scope" });
    });

    it("tampered transport content or window is refused", async () => {
        const b = new FakeBrowser();
        const sender = await b.openUnlocked();
        const recipient = await b.openUnlocked({ scope: { kind: "account", accountId: ACCOUNT_B } });
        const { transport } = await sender.workspace.sealHandoff("a0000000-0000-4000-8000-000000000004", sampleRoster());
        b.provider.allowHandoffRecipient("a0000000-0000-4000-8000-000000000004", ACCOUNT_B);
        const longer = { ...transport, expiresAtWall: transport.expiresAtWall + HOUR };
        await expect(recipient.workspace.acceptHandoff(longer, WORK_1)).rejects.toMatchObject({ code: "invalid-argument" });
        const swapped = { ...transport, senderAccountId: ACCOUNT_B };
        await expect(recipient.workspace.acceptHandoff(swapped, WORK_1)).rejects.toMatchObject({ code: "integrity-failure" });
    });
});


describe("clock handling", () => {
    it("a wall-clock rollback never extends a record: the monotonic clock still ends it on time", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        const h = await t.workspace.putRoster(WORK_1, sampleRoster());
        await b.clock.advance(1 * HOUR);
        b.clock.jumpWall(-3 * HOUR);
        t.workspace.enforce();
        expect(t.events.some((e) => e.type === "warning" && e.code === "clock-rollback")).toBe(true);
        await b.clock.advance(7 * HOUR - 1);
        expect(t.workspace.peek(h)).toBeTruthy();
        expect(t.workspace.remainingMs(h)).toBe(1);
        await b.clock.advance(1);
        expect(() => t.workspace.peek(h)).toThrowError(expect.objectContaining({ code: "handle-revoked" }));
    });

    it("a forward wall-clock jump expires the roster at the next access, before anything is served", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        const h = await t.workspace.putRoster(WORK_1, sampleRoster());
        b.clock.jumpWall(8 * HOUR);
        expect(() => t.workspace.peek(h)).toThrowError(expect.objectContaining({ code: "handle-revoked" }));
        expect(t.workspace.getState()).toBe("unlocked");
        expect(t.events.some((e) => e.type === "warning" && e.code === "clock-jump")).toBe(true);
        await t.workspace.settled();
        expect(b.idb.rows()).toHaveLength(0);
    });

    it("after a rollback, a reload purges everything instead of trusting the edited clock", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        await t.workspace.putRoster(WORK_1, sampleRoster());
        await t.workspace.putPendingEdit({ workId: WORK_1, editId: "e0000000-0000-4000-8000-000000000001", revision: 1, value: { a: 1 } });
        await b.clock.advance(1 * HOUR);
        b.clock.jumpWall(-2 * HOUR); // the user winds the clock back to extend the data
        t.workspace.enforce();
        await flush();
        const reloaded = b.tab();
        await reloaded.workspace.prepare();
        await reloaded.workspace.settled();
        expect(b.idb.rows()).toHaveLength(0);
        expect(purgedReasons(reloaded.events)).toContain("clock-rollback");
        expect(reloaded.workspace.getWarnings()).toContain("clock-rollback");
        // and the service works again afterwards
        await reloaded.workspace.unlock();
        await expect(reloaded.workspace.putRoster(WORK_1, sampleRoster())).resolves.toBeTruthy();
    });

    it("a record created in the future of the current clock (rollback, no high-water mark) is purged", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        await t.workspace.putRoster(WORK_1, sampleRoster());
        b.idb.databases.forEach((db) => db.stores.get("meta")?.clear()); // no persisted mark: the record's own timestamp is the witness
        b.clock.jumpWall(-HOUR);
        const reloaded = b.tab();
        await reloaded.workspace.prepare();
        expect(b.idb.rows()).toHaveLength(0);
    });
});

describe("sleep, restore and visibility", () => {
    it("after a short sleep the roster remains readable even though no timer has run", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        const h = await t.workspace.putRoster(WORK_1, sampleRoster());
        b.clock.sleep(11 * MINUTE); // suspended: wall moved, monotonic did not, timers late
        expect(t.workspace.peek(h)).toEqual(sampleRoster());
        expect(t.workspace.getState()).toBe("unlocked");
    });

    it("a bfcache restore (pageshow) rechecks expiry before anything renders", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        const h = await t.workspace.putRoster(WORK_1, sampleRoster());
        b.clock.sleep(9 * HOUR);
        t.page.emit("pageshow");
        expect(t.workspace.getState()).toBe("unlocked");
        await t.workspace.settled();
        expect(b.idb.rows()).toHaveLength(0);
        expect(() => t.workspace.peek(h)).toThrowError(expect.objectContaining({ code: "handle-revoked" }));
    });

    it("visibilitychange to visible keeps the session open", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        t.page.emit("hidden");
        b.clock.sleep(10 * MINUTE, true);
        expect(t.workspace.getState()).toBe("unlocked"); // nothing has looked yet
        t.page.emit("visible");
        expect(t.workspace.getState()).toBe("unlocked");
    });

    it("sleep that crosses the roster limit leaves nothing after resume, and a remote tab agrees", async () => {
        const b = new FakeBrowser();
        const a = await b.openUnlocked();
        const c = await b.openUnlocked();
        await a.workspace.putRoster(WORK_1, sampleRoster());
        b.clock.sleep(8 * HOUR);
        a.page.emit("resume");
        c.page.emit("resume");
        await a.workspace.settled();
        expect(b.idb.rows()).toHaveLength(0);
        expect(a.workspace.getState()).toBe("unlocked");
        expect(c.workspace.getState()).toBe("unlocked");
        expect(ACCOUNT_A).toBeTruthy();
    });
});
