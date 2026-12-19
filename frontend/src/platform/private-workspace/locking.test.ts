import { describe, expect, it } from "vitest";
import { IDLE_LOCK_MS, MINUTE, OFFLINE_LOCK_MS } from "./types";
import { WORK_1, FakeBrowser, sampleRoster } from "./testing/harness";
import { flush } from "./testing/controlledClock";

const lockedReasons = (events: { type: string; reason?: string }[]) => events.filter((e) => e.type === "locked").map((e) => e.reason);

describe("lock timing", () => {
    it("locks at exactly 10:00 idle, not at 9:59.999", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        await b.clock.advance(IDLE_LOCK_MS - 1);
        expect(t.workspace.getState()).toBe("unlocked");
        await b.clock.advance(1);
        expect(t.workspace.getState()).toBe("locked");
        expect(lockedReasons(t.events)).toEqual(["idle"]);
    });

    it("does not lock at 9:59 and activity restarts the idle clock", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        await b.clock.advance(9 * MINUTE + 59_000);
        t.workspace.noteActivity();
        await b.clock.advance(9 * MINUTE + 59_000);
        expect(t.workspace.getState()).toBe("unlocked");
        await b.clock.advance(1000);
        expect(t.workspace.getState()).toBe("locked");
    });

    it("locks at exactly 15:00 offline when that comes first (activity while offline pushes idle later)", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        t.page.goOffline();
        await b.clock.advance(6 * MINUTE);
        t.workspace.noteActivity(); // idle would now end at 16:00, offline ends at 15:00
        await b.clock.advance(9 * MINUTE - 1);
        expect(t.workspace.getState()).toBe("unlocked");
        await b.clock.advance(1);
        expect(t.workspace.getState()).toBe("locked");
        expect(lockedReasons(t.events)).toEqual(["offline"]);
    });

    it("idle comes first when offline began after the last activity by less than 5 minutes", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        await b.clock.advance(1 * MINUTE);
        t.page.goOffline(); // offline would end at 16:00, idle ends at 10:00
        await b.clock.advance(9 * MINUTE - 1);
        expect(t.workspace.getState()).toBe("unlocked");
        await b.clock.advance(1);
        expect(lockedReasons(t.events)).toEqual(["idle"]);
    });

    it("an exact tie reports idle", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        t.page.goOffline();
        await b.clock.advance(5 * MINUTE);
        t.workspace.noteActivity(); // idle ends at 15:00, offline ends at 15:00
        await b.clock.advance(10 * MINUTE - 1);
        expect(t.workspace.getState()).toBe("unlocked");
        await b.clock.advance(1);
        expect(lockedReasons(t.events)).toEqual(["idle"]);
    });

    it("reconnecting before 15:00 restarts the offline count and is not activity", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        t.page.goOffline();
        await b.clock.advance(6 * MINUTE);
        t.workspace.noteActivity(); // idle ends at 16:00
        await b.clock.advance(8 * MINUTE);
        t.page.goOnline(); // 14:00 offline, then online again
        await b.clock.advance(1 * MINUTE + 1000); // 15:01 since going offline: no offline lock any more
        expect(t.workspace.getState()).toBe("unlocked");
        await b.clock.advance(59_000 - 1);
        expect(t.workspace.getState()).toBe("unlocked"); // 15:59.999: reconnecting did not postpone or advance idle
        await b.clock.advance(1);
        expect(lockedReasons(t.events)).toEqual(["idle"]);
    });

    it("an offline period that already passed 15:00 locks even if the timer never fired (sleep) when the page reconnects", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        t.page.goOffline();
        await b.clock.advance(6 * MINUTE);
        t.workspace.noteActivity();
        b.clock.sleep(9 * MINUTE, true); // 15:00 offline, idle not yet due, timers did not run
        t.page.goOnline(); // the old offline deadline must not be forgiven by reconnecting
        expect(t.workspace.getState()).toBe("locked");
        expect(lockedReasons(t.events)).toEqual(["offline"]);
    });

    it("background refresh never postpones the idle lock", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        const handle = await t.workspace.putRoster(WORK_1, sampleRoster());
        for (let i = 0; i < 4; i++) {
            await b.clock.advance(2 * MINUTE);
            // everything a background refresh does: key releases, loads, reconnects, visibility, resume
            await t.workspace.load(handle);
            t.page.emit("online");
            t.page.emit("visible");
            t.page.emit("resume");
            t.workspace.peek(handle);
        }
        await b.clock.advance(2 * MINUTE - 1);
        expect(t.workspace.getState()).toBe("unlocked");
        await b.clock.advance(1);
        expect(t.workspace.getState()).toBe("locked");
        expect(b.provider.calls.release).toBeGreaterThanOrEqual(0);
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

    it("activity after the idle deadline (late timer) cannot revive an expired session", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        b.clock.sleep(11 * MINUTE, true);
        t.workspace.noteActivity();
        expect(t.workspace.getState()).toBe("locked");
    });

    it("countdowns report the remaining idle and offline time", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        await b.clock.advance(3 * MINUTE);
        t.page.goOffline();
        const c = t.workspace.countdowns();
        expect(c.idleMs).toBe(IDLE_LOCK_MS - 3 * MINUTE);
        expect(c.offlineMs).toBe(OFFLINE_LOCK_MS);
    });

    it("coverage ending 12:30 and going offline at 12:26 leaves four minutes, not fifteen", async () => {
        const b = new FakeBrowser(); // clock starts 12:00
        const t = await b.openUnlocked();
        t.workspace.setPermissionDeadline(b.clock.wall + 30 * MINUTE);
        for (let i = 0; i < 5; i++) {
            await b.clock.advance(5 * MINUTE);
            t.workspace.noteActivity();
        }
        await b.clock.advance(1 * MINUTE); // 12:26
        t.workspace.noteActivity();
        t.page.goOffline();
        expect(t.workspace.countdowns().offlineMs).toBe(4 * MINUTE);
        await b.clock.advance(4 * MINUTE - 1);
        expect(t.workspace.getState()).toBe("unlocked");
        await b.clock.advance(1);
        expect(t.workspace.getState()).toBe("locked");
        expect(lockedReasons(t.events)).toEqual(["offline"]);
    });

    it("unlock requires being online and restarts both clocks", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        t.workspace.lock();
        t.page.goOffline();
        await expect(t.workspace.unlock()).rejects.toMatchObject({ code: "offline" });
        expect(t.workspace.getState()).toBe("locked");
        t.page.goOnline();
        await t.workspace.unlock();
        expect(t.workspace.getState()).toBe("unlocked");
        await b.clock.advance(IDLE_LOCK_MS - 1);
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
    it("activity in tab B keeps tab A unlocked", async () => {
        const b = new FakeBrowser();
        const a = await b.openUnlocked();
        const c = await b.openUnlocked();
        await b.clock.advance(9 * MINUTE);
        c.workspace.noteActivity();
        await flush();
        await b.clock.advance(1 * MINUTE + 1);
        expect(a.workspace.getState()).toBe("unlocked");
        expect(c.workspace.getState()).toBe("unlocked");
        await b.clock.advance(9 * MINUTE - 2);
        expect(a.workspace.getState()).toBe("unlocked");
        await b.clock.advance(1);
        expect(a.workspace.getState()).toBe("locked");
        expect(c.workspace.getState()).toBe("locked");
    });

    it("a lock in tab A locks tab B", async () => {
        const b = new FakeBrowser();
        const a = await b.openUnlocked();
        const c = await b.openUnlocked();
        a.workspace.lock();
        await flush();
        expect(c.workspace.getState()).toBe("locked");
        expect(lockedReasons(c.events)).toEqual(["remote"]);
    });

    it("two unattended tabs both lock", async () => {
        const b = new FakeBrowser();
        const a = await b.openUnlocked();
        const c = await b.openUnlocked();
        await b.clock.advance(IDLE_LOCK_MS);
        expect(a.workspace.getState()).toBe("locked");
        expect(c.workspace.getState()).toBe("locked");
    });

    it("a background refresh in one tab does not keep the other (or itself) unlocked", async () => {
        const b = new FakeBrowser();
        const a = await b.openUnlocked();
        const c = await b.openUnlocked();
        const handle = await c.workspace.putRoster(WORK_1, sampleRoster());
        await b.clock.advance(8 * MINUTE);
        await c.workspace.load(handle);
        c.page.emit("online");
        await flush();
        await b.clock.advance(2 * MINUTE);
        expect(a.workspace.getState()).toBe("locked");
        expect(c.workspace.getState()).toBe("locked");
    });

    it("offline in one tab and activity in the other: each tab keeps its own offline clock", async () => {
        const b = new FakeBrowser();
        const a = await b.openUnlocked();
        const c = await b.openUnlocked();
        a.page.goOffline();
        for (let i = 0; i < 3; i++) {
            await b.clock.advance(5 * MINUTE);
            c.workspace.noteActivity();
            await flush();
            a.workspace.noteActivity();
        }
        expect(a.workspace.getState()).toBe("locked"); // 15:00 offline
        expect(lockedReasons(a.events)).toEqual(["offline"]);
        await flush();
        expect(c.workspace.getState()).toBe("locked"); // a lock in one tab locks the others
    });

    it("without BroadcastChannel each tab judges alone (locks more, not less) and warns", async () => {
        const b = new FakeBrowser();
        const a = await b.openUnlocked({ env: { createChannel: null } });
        const c = await b.openUnlocked({ env: { createChannel: null } });
        expect(a.workspace.getWarnings()).toContain("cross-tab-unavailable");
        expect(a.workspace.getSnapshot().crossTab).toBe(false);
        await b.clock.advance(9 * MINUTE);
        c.workspace.noteActivity();
        await b.clock.advance(1 * MINUTE);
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

    it("disposing an unlocked account workspace locks siblings and invalidates roster handles", async () => {
        const b = new FakeBrowser();
        const first = await b.openUnlocked();
        const other = await b.openUnlocked();
        const handle = await other.workspace.putRoster(WORK_1, sampleRoster());
        expect(other.workspace.peek(handle)).toEqual(sampleRoster());
        first.workspace.dispose();
        await flush();
        expect(other.workspace.getState()).toBe("locked");
        expect(lockedReasons(other.events)).toEqual(["remote"]);
        expect(() => other.workspace.peek(handle)).toThrow();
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
    });

    it("a sign-out in one tab locks the other", async () => {
        const b = new FakeBrowser();
        const a = await b.openUnlocked();
        const c = await b.openUnlocked();
        await a.workspace.signOut();
        await flush();
        expect(c.workspace.getState()).toBe("locked");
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
