import { describe, expect, it } from "vitest";
import { MINUTE } from "./types";
import { WORK_1, FakeBrowser, sampleRoster } from "./testing/harness";
import { flush } from "./testing/controlledClock";

const lockedReasons = (events: { type: string; reason?: string }[]) => events.filter((e) => e.type === "locked").map((e) => e.reason);

describe("lock timing", () => {
    it("keeps an idle account session open while offline and after reconnect", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        const h = await t.workspace.putRoster(WORK_1, sampleRoster());
        await b.clock.advance(30 * MINUTE);
        t.page.goOffline();
        await b.clock.advance(30 * MINUTE);
        expect(t.workspace.peek(h)).toEqual(sampleRoster());
        b.clock.sleep(30 * MINUTE);
        t.page.goOnline();
        expect(t.workspace.peek(h)).toEqual(sampleRoster());
        expect(lockedReasons(t.events)).toEqual([]);
    });

    it("manual lock is immediate and synchronous", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        const handle = await t.workspace.putRoster(WORK_1, sampleRoster());
        t.workspace.lock();
        expect(t.workspace.getState()).toBe("locked");
        expect(() => t.workspace.peek(handle)).toThrowError(expect.objectContaining({ code: "locked" }));
        expect(lockedReasons(t.events)).toEqual(["manual"]);
    });

    it("expires the roster at the permission deadline while offline", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        t.workspace.setPermissionDeadline(b.clock.wall + 30 * MINUTE);
        const h = await t.workspace.putRoster(WORK_1, sampleRoster());
        await b.clock.advance(26 * MINUTE);
        t.page.goOffline();
        expect(t.workspace.countdowns().permissionMs).toBe(4 * MINUTE);
        await b.clock.advance(4 * MINUTE - 1);
        expect(t.workspace.peek(h)).toEqual(sampleRoster());
        await b.clock.advance(1);
        expect(() => t.workspace.peek(h)).toThrowError(expect.objectContaining({ code: "handle-revoked" }));
        expect(t.workspace.getState()).toBe("unlocked");
    });

    it("unlock requires being online", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        t.workspace.lock();
        t.page.goOffline();
        await expect(t.workspace.unlock()).rejects.toMatchObject({ code: "offline" });
        expect(t.workspace.getState()).toBe("locked");
        t.page.goOnline();
        await t.workspace.unlock();
        expect(t.workspace.getState()).toBe("unlocked");
        await b.clock.advance(30 * MINUTE);
        expect(t.workspace.getState()).toBe("unlocked");
    });

    it("unlock is refused when the access check fails", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        t.workspace.lock();
        b.provider.denyAccount("11111111-1111-4111-8111-111111111111");
        await expect(t.workspace.unlock()).rejects.toMatchObject({ code: "key-denied" });
        expect(t.workspace.getState()).toBe("locked");
    });
});

describe("two tabs", () => {
    it("a lock in tab A locks tab B", async () => {
        const b = new FakeBrowser();
        const a = await b.openUnlocked();
        const c = await b.openUnlocked();
        a.workspace.lock();
        await flush();
        expect(c.workspace.getState()).toBe("locked");
        expect(lockedReasons(c.events)).toEqual(["remote"]);
    });

    it("without BroadcastChannel each tab locks locally and warns", async () => {
        const b = new FakeBrowser();
        const a = await b.openUnlocked({ env: { createChannel: null } });
        const c = await b.openUnlocked({ env: { createChannel: null } });
        expect(a.workspace.getWarnings()).toContain("cross-tab-unavailable");
        expect(a.workspace.getSnapshot().crossTab).toBe(false);
        a.workspace.lock();
        await flush();
        expect(a.workspace.getState()).toBe("locked");
        expect(c.workspace.getState()).toBe("unlocked");
    });

    it("without Web Locks the service still prepares and reports it", async () => {
        const b = new FakeBrowser();
        const a = await b.openUnlocked({ env: { locks: null } });
        expect(a.workspace.getState()).toBe("unlocked");
        expect(a.workspace.getWarnings()).toContain("locks-unavailable");
    });

    it("simultaneous startup sweeps are serialised by the Web Lock", async () => {
        const b = new FakeBrowser();
        const tabs = [b.tab(), b.tab(), b.tab()];
        await Promise.all(tabs.map((t) => t.workspace.prepare()));
        expect(b.locks.maxConcurrentExclusive).toBe(1);
        expect(b.locks.requests.filter((n) => n.includes("sweep")).length).toBe(3);
    });

    it("disposing a guest workspace clears only that tab", async () => {
        const b = new FakeBrowser();
        const first = await b.openUnlocked({ scope: { kind: "guest" } });
        const other = await b.openUnlocked();
        const handle = await other.workspace.putRoster(WORK_1, sampleRoster());
        first.workspace.dispose();
        await flush();
        expect(first.workspace.getState()).toBe("locked");
        expect(other.workspace.getState()).toBe("unlocked");
        expect(other.workspace.peek(handle)).toEqual(sampleRoster());
    });

    it("disposing an unlocked account workspace preserves sibling roster handles", async () => {
        const b = new FakeBrowser();
        const first = await b.openUnlocked();
        const other = await b.openUnlocked();
        const handle = await other.workspace.putRoster(WORK_1, sampleRoster());
        expect(other.workspace.peek(handle)).toEqual(sampleRoster());
        first.workspace.dispose();
        await flush();
        expect(first.workspace.getState()).toBe("locked");
        expect(other.workspace.getState()).toBe("unlocked");
        expect(other.workspace.peek(handle)).toEqual(sampleRoster());
    });

    it.each(["lock", "sign-out"])("%s cancels a sibling unlock waiting for session verification", async action => {
        const b = new FakeBrowser();
        const first = await b.openUnlocked();
        await first.workspace.putRoster(WORK_1, sampleRoster());
        const other = b.tab();
        await other.workspace.prepare();
        let verify!: () => void;
        b.provider.assertAccess = () => new Promise(resolve => { verify = resolve; });
        const recovery = other.workspace.unlock();
        await flush();
        if (action === "sign-out") await first.workspace.signOut();
        else first.workspace.lock();
        await flush();
        verify();
        await expect(recovery).rejects.toMatchObject({ code: "locked" });
        expect(other.workspace.getState()).toBe("locked");
        expect(b.provider.calls.release).toBe(0);
        expect(other.events.some(e => e.type === "remote-signout")).toBe(action === "sign-out");
    });

    it("reports peer sign-out while preparation is still pending", async () => {
        const b = new FakeBrowser();
        let release!: () => void;
        b.idb.openGate = new Promise<void>(resolve => { release = resolve; });
        const t = b.tab();
        const prepared = t.workspace.prepare();
        const peer = b.hub.factory()("cob-private-workspace");
        peer.postMessage({ v: 1, kind: "signout", tab: "peer", scope: null });
        await flush();
        expect(t.workspace.getState()).toBe("preparing");
        expect(t.events).toContainEqual({ type: "remote-signout" });
        release();
        expect(await prepared).toBe("locked");
    });

    it("reports peer sign-out without interrupting a guest roster", async () => {
        const b = new FakeBrowser();
        const account = await b.openUnlocked();
        const guest = await b.openUnlocked({ scope: { kind: "guest" } });
        const h = await guest.workspace.putRoster(WORK_1, sampleRoster());
        account.workspace.lock();
        await flush();
        expect(guest.workspace.peek(h)).toEqual(sampleRoster());
        expect(guest.events).not.toContainEqual({ type: "remote-signout" });
        await account.workspace.signOut();
        await flush();
        expect(guest.events).toContainEqual({ type: "remote-signout" });
        expect(guest.workspace.peek(h)).toEqual(sampleRoster());
    });

    it("a network error during restore only invalidates the recovering tab", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        const h = await t.workspace.putRoster(WORK_1, sampleRoster());
        const other = b.tab();
        b.provider.release = async () => { throw new Error("network failure"); };
        await expect(other.workspace.unlock()).rejects.toMatchObject({ code: "offline" });
        await flush();
        expect(other.workspace.getState()).toBe("locked");
        expect(t.workspace.peek(h)).toEqual(sampleRoster());
    });

    it("a sign-out in one tab locks the other", async () => {
        const b = new FakeBrowser();
        const a = await b.openUnlocked();
        const c = await b.openUnlocked();
        await a.workspace.signOut();
        await flush();
        expect(c.workspace.getState()).toBe("locked");
        expect(c.events).toContainEqual({ type: "remote-signout" });
    });

    it("ignores malformed channel messages", async () => {
        const b = new FakeBrowser();
        const a = await b.openUnlocked();
        const raw = b.hub.factory()("cob-private-workspace");
        raw.postMessage({ nonsense: true });
        raw.postMessage("lock");
        raw.postMessage(null);
        await flush();
        expect(a.workspace.getState()).toBe("unlocked");
    });
});
