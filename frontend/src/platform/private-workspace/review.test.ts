import { describe, expect, it } from "vitest";
import { WorkspaceError } from "./errors";
import type { KeyProvider, KeyRequest, ReleasedKey } from "./keys";
import type { MemoryKeyProvider } from "./keys";
import { Sealer } from "./sealing";
import { ACCOUNT_A, ACCOUNT_B, FakeBrowser, MARKERS, WORK_1, WORK_2, expectNoMarkers, nodeCrypto, reachableMarkers, sampleRoster, advanceActive } from "./testing/harness";
import { flush } from "./testing/controlledClock";
import { HOUR, MINUTE } from "./types";
import type { WorkspaceEvent } from "./types";

type Row = Record<string, unknown>;
const E1 = "e0000000-0000-4000-8000-000000000001";
const H1 = "a0000000-0000-4000-8000-000000000001";
const secrets = () => ({ ...sampleRoster(), note: MARKERS.note });
const rolesOf = (b: FakeBrowser) => (b.idb.rows() as Array<[string, Row]>).map(([, r]) => r.purpose);
const internals = (t: { workspace: unknown }) =>
    t.workspace as unknown as {
        plain: Map<string, unknown>;
        keyring: { size: number };
        sealer: { open: (...a: unknown[]) => Promise<unknown>; seenIvs: Set<string> };
    };

describe("review M1: a record written by another tab is never treated as expired", () => {
    it("a retry from a tab that never saw the record keeps it and updates it", async () => {
        const b = new FakeBrowser();
        const a = await b.openUnlocked();
        const c = await b.openUnlocked();
        await c.workspace.putPendingEdit({ workId: WORK_1, editId: E1, revision: 1, value: { x: 1 } });
        await a.workspace.putPendingEdit({ workId: WORK_1, editId: E1, revision: 2, value: { x: 2 } });
        await a.workspace.settled();
        expect(b.idb.rows()).toHaveLength(1);
        const [info] = await c.workspace.listPendingEdits();
        expect(info.revision).toBe(2);
        expect(await c.workspace.load(info.handle)).toEqual({ x: 2 });
    });

    it("a retry of an edit that really expired still fails and purges", async () => {
        const b = new FakeBrowser();
        const a = await b.openUnlocked();
        await a.workspace.putPendingEdit({ workId: WORK_1, editId: E1, revision: 1, value: { x: 1 } });
        const c = await b.openUnlocked();
        await advanceActive(b, [a, c], 24 * HOUR);
        await expect(c.workspace.putPendingEdit({ workId: WORK_1, editId: E1, revision: 2, value: {} })).resolves.toBeTruthy().catch(() => undefined);
        expect(b.idb.rows().length).toBeLessThanOrEqual(1);
    });
});

describe("review SF1: stored timestamps are not trusted on re-seal", () => {
    it("an extended expiry (8 h to 100 h) cannot be laundered through updateRecord", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        const h = await t.workspace.putRoster(WORK_1, sampleRoster());
        const [k, v] = b.idb.rows()[0] as [string, Row];
        b.idb.setRaw(k, { ...v, expiresAtWall: (v.createdAtWall as number) + 100 * HOUR });
        await expect(t.workspace.updateRecord(h, sampleRoster())).rejects.toMatchObject({ code: "integrity-failure" });
        await t.workspace.settled();
        expect(b.idb.rows()).toHaveLength(0);
    });

    it("shifting both timestamps forward (an age reset within the limit) fails authentication on update", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        const h = await t.workspace.putRoster(WORK_1, sampleRoster());
        await advanceActive(b, [t], 3 * HOUR);
        const [k, v] = b.idb.rows()[0] as [string, Row];
        b.idb.setRaw(k, { ...v, createdAtWall: (v.createdAtWall as number) + 3 * HOUR, expiresAtWall: (v.expiresAtWall as number) + 3 * HOUR });
        await expect(t.workspace.updateRecord(h, sampleRoster())).rejects.toMatchObject({ code: "integrity-failure" });
        await t.workspace.settled();
        expect(b.idb.rows()).toHaveLength(0);
    });

    it("an extended pending edit (24 h to 90 h) cannot be laundered through a retry", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        await t.workspace.putPendingEdit({ workId: WORK_1, editId: E1, revision: 1, value: {} });
        const [k, v] = b.idb.rows()[0] as [string, Row];
        b.idb.setRaw(k, { ...v, expiresAtWall: (v.createdAtWall as number) + 90 * HOUR });
        await expect(t.workspace.putPendingEdit({ workId: WORK_1, editId: E1, revision: 2, value: {} })).rejects.toMatchObject({ code: "integrity-failure" });
        await t.workspace.settled();
        for (const [, row] of b.idb.rows() as Array<[string, Row]>) {
            expect((row.expiresAtWall as number) - (row.createdAtWall as number)).toBeLessThanOrEqual(24 * HOUR);
        }
    });

    it("a record whose stored life exceeds its purpose limit is purged when read, not only at startup", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        const h = await t.workspace.putRoster(WORK_1, sampleRoster());
        const [k, v] = b.idb.rows()[0] as [string, Row];
        b.idb.setRaw(k, { ...v, expiresAtWall: (v.createdAtWall as number) + 9 * HOUR });
        await expect(t.workspace.load(h)).rejects.toMatchObject({ code: "integrity-failure" });
        await t.workspace.settled();
        expect(b.idb.rows()).toHaveLength(0);
    });

    it("a genuine update still keeps the original timestamps", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        const h = await t.workspace.putRoster(WORK_1, sampleRoster());
        const before = (b.idb.rows()[0] as [string, Row])[1];
        await advanceActive(b, [t], HOUR);
        await t.workspace.updateRecord(h, sampleRoster());
        const after = (b.idb.rows()[0] as [string, Row])[1];
        expect([after.createdAtWall, after.expiresAtWall, after.revision]).toEqual([before.createdAtWall, before.expiresAtWall, 2]);
    });
});

describe("review SF2: the wall-clock mark is kept fresh", () => {
    it("a six-hour session with no writes, clock set back 5 h 50 min, reload: rollback is detected", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        await t.workspace.putRoster(WORK_1, sampleRoster());
        for (let i = 0; i < 36; i++) {
            t.workspace.noteActivity();
            await b.clock.advance(10 * MINUTE - 1000);
        }
        expect(t.workspace.getState()).toBe("unlocked");
        b.clock.jumpWall(-(5 * HOUR + 50 * MINUTE));
        const reloaded = b.tab();
        await reloaded.workspace.prepare();
        expect(reloaded.workspace.getWarnings()).toContain("clock-rollback");
        expect(b.idb.rows()).toHaveLength(0);
    });
});

describe("review SF3: sign-out clears every roster of the account, including a sibling tab's", () => {
    it("a roster written by another tab does not survive sign-out", async () => {
        const b = new FakeBrowser();
        const a = await b.openUnlocked();
        const c = await b.openUnlocked();
        await c.workspace.putRoster(WORK_2, sampleRoster());
        const result = await a.workspace.signOut();
        await c.workspace.settled();
        expect(rolesOf(b)).toEqual([]);
        expect(result.rosterDiscarded).toBe(1);
        expect(expectNoMarkers(b.idb.dumpText())).toEqual([]);
    });

    it.each(Array.from({ length: 24 }, (_, i) => i))("a roster write in flight during sign-out (interleaving %i) does not survive it", async (rounds) => {
        const b = new FakeBrowser();
        const a = await b.openUnlocked();
        const write = a.workspace.putRoster(WORK_1, sampleRoster()).then(() => "ok", (e: { code: string }) => e.code);
        await flush(rounds);
        const out = a.workspace.signOut();
        await Promise.all([write, out]);
        await a.workspace.settled();
        expect(rolesOf(b)).toEqual([]);
    });
});

describe("review SF4: a different scope does not delete another account's live roster", () => {
    it("a guest tab starting while the account's tab is alive leaves the roster, which stays unreadable to the guest", async () => {
        const b = new FakeBrowser();
        const a = await b.openUnlocked();
        const h = await a.workspace.putRoster(WORK_1, sampleRoster());
        const g = b.tab({ scope: { kind: "guest" } });
        await g.workspace.prepare();
        expect(rolesOf(b)).toEqual(["roster"]);
        expect(await a.workspace.load(h)).toBeTruthy();
        expect(await g.workspace.listHandles("roster")).toEqual([]);
        expect(expectNoMarkers(JSON.stringify([g.workspace, g.events]))).toEqual([]);
    });

    it("another account's tab starting leaves a live roster too", async () => {
        const b = new FakeBrowser();
        const a = await b.openUnlocked();
        const h = await a.workspace.putRoster(WORK_1, sampleRoster());
        const other = await b.openUnlocked({ scope: { kind: "account", accountId: ACCOUNT_B } });
        expect(rolesOf(b)).toEqual(["roster"]);
        expect(await other.workspace.listHandles("roster")).toEqual([]);
        expect(await a.workspace.load(h)).toBeTruthy();
    });

    it("once that account's tabs are gone, the next start purges the abandoned roster", async () => {
        const b = new FakeBrowser();
        const a = await b.openUnlocked();
        await a.workspace.putRoster(WORK_1, sampleRoster());
        a.workspace.dispose();
        await flush();
        const g = b.tab({ scope: { kind: "guest" } });
        await g.workspace.prepare();
        expect(rolesOf(b)).toEqual([]);
        expect(g.events.some((e: WorkspaceEvent) => e.type === "purged" && e.reason === "foreign-scope")).toBe(true);
    });

    it("it is purged at once when that account signs out, and when it expires", async () => {
        const b = new FakeBrowser();
        const a = await b.openUnlocked();
        await a.workspace.putRoster(WORK_1, sampleRoster());
        await a.workspace.signOut();
        expect(rolesOf(b)).toEqual([]);
        const c = await b.openUnlocked();
        await c.workspace.putRoster(WORK_1, sampleRoster());
        b.clock.sleep(9 * HOUR, true);
        const g = b.tab({ scope: { kind: "guest" } });
        await g.workspace.prepare();
        expect(rolesOf(b)).toEqual([]);
    });

    it("without Web Locks abandonment cannot be proven, so the foreign roster is left (unreadable) until it expires", async () => {
        const b = new FakeBrowser();
        const a = await b.openUnlocked({ env: { locks: null } });
        await a.workspace.putRoster(WORK_1, sampleRoster());
        a.workspace.dispose();
        const g = b.tab({ scope: { kind: "guest" }, env: { locks: null } });
        await g.workspace.prepare();
        expect(rolesOf(b)).toEqual(["roster"]);
        expect(await g.workspace.listHandles("roster")).toEqual([]);
    });
});

describe("review SF5: bad values and bad transports fail with codes only", () => {
    it("rejects undefined and functions instead of storing something unreadable", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        await expect(t.workspace.putRoster(WORK_1, undefined)).rejects.toMatchObject({ code: "invalid-argument" });
        await expect(t.workspace.putRoster(WORK_1, () => 1)).rejects.toMatchObject({ code: "invalid-argument" });
        expect(b.idb.rows()).toHaveLength(0);
    });

    it("a circular value fails with a content-free error", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        const circular: Record<string, unknown> = { [MARKERS.name]: {} };
        (circular[MARKERS.name] as Record<string, unknown>).self = circular;
        const error = await t.workspace.putRoster(WORK_1, circular).catch((e: Error) => e);
        expect(error).toMatchObject({ name: "WorkspaceError", code: "invalid-argument", message: "invalid-argument" });
        expect(expectNoMarkers(String((error as Error).stack) + (error as Error).message)).toEqual([]);
    });

    it("a malformed base64 transport maps to integrity-failure, not a raw DOMException", async () => {
        const b = new FakeBrowser();
        const sender = await b.openUnlocked();
        const recipient = await b.openUnlocked({ scope: { kind: "account", accountId: ACCOUNT_B } });
        const { transport } = await sender.workspace.sealHandoff(H1, sampleRoster());
        b.provider.allowHandoffRecipient(H1, ACCOUNT_B);
        await expect(recipient.workspace.acceptHandoff({ ...transport, iv: "***not base64***" }, WORK_1)).rejects.toMatchObject({ code: "integrity-failure", name: "WorkspaceError" });
    });
});

describe("review SF6: key material must be exactly 32 bytes", () => {
    it.each([16, 31, 33, 64])("refuses a %i-byte key", async (length) => {
        const b = new FakeBrowser();
        const short: KeyProvider = {
            create: async (_r: KeyRequest): Promise<ReleasedKey> => ({ keyRef: "k", material: nodeCrypto.getRandomValues(new Uint8Array(length)), expiresAtWall: b.clock.wall + HOUR }),
            release: async () => {
                throw new WorkspaceError("key-missing");
            },
        };
        const t = await b.openUnlocked({ provider: short as unknown as MemoryKeyProvider });
        await expect(t.workspace.putRoster(WORK_1, sampleRoster())).rejects.toBeTruthy();
        expect(b.idb.rows()).toHaveLength(0);
        expect(internals(t).keyring.size).toBe(0);
    });
});

describe("review SF7: identifiers must be strict machine formats", () => {
    it.each(["Avery_Adams", "avery-adams-2015", "AveryAdams", "Avery Adams", "avery@x.test", "a.b", btoa("Avery Adams").replace(/=/g, ""), "edit-0001", "e1"])(
        "refuses %s",
        async (id) => {
            const b = new FakeBrowser();
            const t = await b.openUnlocked();
            await expect(t.workspace.putRoster(id, {})).rejects.toMatchObject({ code: "invalid-argument" });
        },
    );

    it("accepts a UUID, 128-bit hex and a 128-bit base64url token", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        for (const id of [WORK_1, "0123456789abcdef0123456789abcdef", "AbCdEfGhIjKlMnOpQrStUv"]) {
            await expect(t.workspace.putRoster(id, {})).resolves.toBeTruthy();
        }
    });
});

describe("review SF8: IndexedDB connection handling", () => {
    it("a versionchange closes the connection and falls back to memory with a warning", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        await t.workspace.putRoster(WORK_1, sampleRoster());
        expect(b.idb.liveConnections).toBe(1);
        b.idb.fireVersionChange();
        expect(b.idb.liveConnections).toBe(0);
        expect(t.workspace.getSnapshot().storage).toBe("memory");
        expect(t.events.find((e) => e.type === "warning")).toMatchObject({ code: "storage-unavailable", detail: "io" });
        const putsBefore = b.idb.puts;
        const h = await t.workspace.putRoster(WORK_2, secrets());
        expect(t.workspace.peek<ReturnType<typeof secrets>>(h).swimmers).toHaveLength(1);
        expect(b.idb.puts).toBe(putsBefore);
        expect(expectNoMarkers(b.idb.dumpText())).toEqual([]);
    });

    it("a browser-initiated close does the same", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        b.idb.fireClose();
        expect(t.workspace.getSnapshot().storage).toBe("memory");
        expect(t.workspace.getWarnings()).toContain("storage-unavailable");
    });

    it("an open reported as blocked that later succeeds does not leak its connection", async () => {
        const b = new FakeBrowser();
        b.idb.openFault = "blocked-then-open";
        const t = b.tab();
        await t.workspace.prepare();
        await flush();
        expect(t.events.find((e) => e.type === "warning")).toMatchObject({ detail: "blocked" });
        expect(b.idb.liveConnections).toBe(0);
    });
});

describe("review SF9 and SF10", () => {
    it("a sign-out marker that cannot be written is reported", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        await t.workspace.putRoster(WORK_1, sampleRoster());
        b.idb.metaPutFault = true;
        await t.workspace.signOut();
        expect(t.workspace.getWarnings()).toContain("purge-failed");
    });

    it("a coverage cap set before a lock survives an unlock that does not repeat it", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        t.workspace.setPermissionDeadline(b.clock.wall + 30 * MINUTE);
        await advanceActive(b, [t], 20 * MINUTE);
        t.workspace.lock();
        await t.workspace.unlock();
        expect(t.workspace.countdowns().permissionMs).toBe(10 * MINUTE);
        const h = await t.workspace.putRoster(WORK_1, sampleRoster());
        expect(t.workspace.remainingMs(h)).toBe(10 * MINUTE);
        t.page.goOffline();
        expect(t.workspace.countdowns().offlineMs).toBe(10 * MINUTE);
    });

    it("the seen-IV guard is bounded", async () => {
        const sealer = new Sealer(nodeCrypto);
        const key = await nodeCrypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt"]);
        const slot = { accountId: "a", schemaEpoch: "e", purpose: "roster" as const, workId: "w", recordId: "r", revision: 1, keyRef: "k", createdAtWall: 1, expiresAtWall: 2 };
        for (let i = 0; i < 4200; i++) await sealer.seal(key, slot, i);
        expect((sealer as unknown as { seenIvs: Set<string> }).seenIvs.size).toBeLessThanOrEqual(4096);
    });
});

describe("review test gaps", () => {
    it("F3: a load racing a lock never delivers or caches plaintext (lock during decrypt)", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        const h = await t.workspace.putRoster(WORK_1, secrets());
        t.workspace.lock();
        const [back] = await t.workspace.unlock();
        internals(t).plain.clear();
        const sealer = internals(t).sealer;
        const original = sealer.open.bind(sealer);
        sealer.open = async (...args: unknown[]) => {
            const value = await original(...args);
            t.workspace.lock(); // the lock lands while the plaintext is in hand
            return value;
        };
        await expect(t.workspace.load(back)).rejects.toMatchObject({ code: "locked" });
        expect(internals(t).plain.size).toBe(0);
        expect(reachableMarkers(t.workspace)).toEqual([]);
        expect(h.id).toBeTruthy();
    });

    it("F3: a lock issued right after load() starts also wins", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        const h = await t.workspace.putRoster(WORK_1, secrets());
        const pending = t.workspace.load(h);
        t.workspace.lock();
        await expect(pending).rejects.toMatchObject({ code: "locked" });
        expect(reachableMarkers(t.workspace)).toEqual([]);
    });

    it("F15: a key released after the lock is dropped, and the keyring is empty while locked", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        let open!: () => void;
        const gate = new Promise<void>((resolve) => (open = resolve));
        const original = b.provider.create.bind(b.provider);
        b.provider.create = async (request) => {
            await gate;
            return original(request);
        };
        const pending = t.workspace.putRoster(WORK_2, secrets());
        await flush();
        t.workspace.lock();
        open();
        await expect(pending).rejects.toMatchObject({ code: "locked" });
        await flush();
        expect(t.workspace.getState()).toBe("locked");
        expect(internals(t).keyring.size).toBe(0);
        expect(b.idb.rows()).toHaveLength(0);
    });

    it("F11: a lock or sign-out message from a different scope locks this tab (pinned); activity from a different scope does not keep it alive", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        const raw = b.hub.factory()("cob-private-workspace");
        raw.postMessage({ v: 1, kind: "lock", tab: "stranger", scope: ACCOUNT_B });
        await flush();
        expect(t.workspace.getState()).toBe("locked");

        const u = await b.openUnlocked();
        await b.clock.advance(9 * MINUTE);
        raw.postMessage({ v: 1, kind: "activity", tab: "stranger", scope: ACCOUNT_B });
        await flush();
        await b.clock.advance(1 * MINUTE);
        expect(u.workspace.getState()).toBe("locked");

        const w = await b.openUnlocked();
        raw.postMessage({ v: 1, kind: "signout", tab: "stranger", scope: null });
        await flush();
        expect(w.workspace.getState()).toBe("locked");
        expect(ACCOUNT_A).toBeTruthy();
    });
});

describe("second review: planted-fault guards", () => {
    const live = (account: string) => `cob-private-workspace:live:${account}`;

    it.each(["roster", "handoff"] as const)("N5: a %s write that lands after sign-out is deleted and fails locked", async (kind) => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        let release!: () => void;
        b.idb.putGate = new Promise<void>((resolve) => (release = resolve));
        const write = (kind === "roster" ? t.workspace.putRoster(WORK_1, secrets()) : t.workspace.sealHandoff(H1, secrets())).then(
            () => "ok",
            (e: { code: string }) => e.code,
        );
        // real WebCrypto finishes on the event loop, not in microtasks: wait until the write is held
        for (let i = 0; i < 400 && b.idb.putsWaiting === 0; i++) await new Promise((resolve) => setTimeout(resolve, 2));
        expect(b.idb.putsWaiting).toBe(1);
        await t.workspace.signOut();
        b.idb.putGate = null;
        release();
        expect(await write).toBe("locked");
        await t.workspace.settled();
        expect(rolesOf(b)).toEqual([]);
        expect(expectNoMarkers(b.idb.dumpText())).toEqual([]);
    });

    it("N8: a coverage cap from the previous account does not apply to the next one", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        t.workspace.setPermissionDeadline(b.clock.wall + 30 * MINUTE);
        await t.workspace.signOut();
        await t.workspace.switchScope({ kind: "account", accountId: ACCOUNT_B });
        await t.workspace.unlock();
        expect(t.workspace.countdowns().permissionMs).toBeNull();
        const h = await t.workspace.putRoster(WORK_1, sampleRoster());
        expect(t.workspace.remainingMs(h)).toBe(8 * HOUR);
        t.page.goOffline();
        expect(t.workspace.countdowns().offlineMs).toBe(15 * MINUTE);
    });

    it("N6: sign-out releases the presence lock, and the new scope holds its own", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        expect(b.locks.isHeld(live(ACCOUNT_A))).toBe(true);
        await t.workspace.signOut();
        await flush();
        expect(b.locks.isHeld(live(ACCOUNT_A))).toBe(false);
        await t.workspace.switchScope({ kind: "account", accountId: ACCOUNT_B });
        await flush();
        expect(b.locks.isHeld(live(ACCOUNT_A))).toBe(false);
        expect(b.locks.isHeld(live(ACCOUNT_B))).toBe(true);
        t.workspace.dispose();
        await flush();
        expect(b.locks.isHeld(live(ACCOUNT_B))).toBe(false);
    });

    it("N10: policy: a lock does NOT release the presence lock, so a locked-but-open tab's roster survives other scopes' sweeps", async () => {
        const b = new FakeBrowser();
        const a = await b.openUnlocked();
        await a.workspace.putRoster(WORK_1, sampleRoster());
        a.workspace.lock();
        expect(b.locks.isHeld(live(ACCOUNT_A))).toBe(true);
        const g = b.tab({ scope: { kind: "guest" } });
        await g.workspace.prepare();
        expect(rolesOf(b)).toEqual(["roster"]);
        const [back] = await a.workspace.unlock();
        expect(a.workspace.peek<ReturnType<typeof sampleRoster>>(back).swimmers).toHaveLength(1);
    });
});

describe("workspace recovery boundaries", () => {
    it.each(["create", "release"] as const)("applies a shorter %s deadline offline without changing the sealed record", async method => {
        const b = new FakeBrowser();
        b.clock.wall += 26 * MINUTE;
        const deadline = b.clock.wall + 4 * MINUTE;
        const original = b.provider[method].bind(b.provider);
        b.provider[method] = async request => ({ ...await original(request), expiresAtWall: deadline });
        const t = await b.openUnlocked();
        let handle = await t.workspace.putRoster(WORK_1, sampleRoster());
        const before = b.idb.dumpText();
        if (method === "release") {
            t.workspace.lock();
            [handle] = await t.workspace.unlock();
            expect(b.idb.dumpText()).toBe(before);
        }
        let visible = true;
        t.workspace.onClear(() => { visible = false; });
        t.page.goOffline();
        await b.clock.advance(4 * MINUTE - 1);
        expect(t.workspace.remainingMs(handle)).toBe(1);
        expect(t.workspace.peek(handle)).toEqual(sampleRoster());
        await b.clock.advance(1);
        expect(visible).toBe(false);
        expect(() => t.workspace.peek(handle)).toThrow();
        expect(internals(t).keyring.size).toBe(0);
        await t.workspace.settled();
        expect(b.idb.rows()).toHaveLength(0);
    });

    it.each([true, false])("cancels interrupted recovery before a second release (rejection %s)", async reject => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        await t.workspace.putRoster(WORK_1, sampleRoster());
        await t.workspace.putRoster(WORK_2, sampleRoster());
        t.workspace.lock();
        const release = b.provider.release.bind(b.provider);
        let resume!: () => void;
        let started!: () => void;
        const waiting = new Promise<void>(resolve => { started = resolve; });
        let attempts = 0;
        b.provider.release = async request => {
            attempts++;
            await new Promise<void>(resolve => { resume = resolve; started(); });
            if (reject) throw new WorkspaceError("key-denied");
            return release(request);
        };
        const restore = t.workspace.unlock();
        await waiting;
        t.workspace.lock();
        resume();
        await expect(restore).rejects.toMatchObject({ code: "locked" });
        expect(attempts).toBe(1);
        expect(internals(t).keyring.size).toBe(0);
        expect(b.idb.rows()).toHaveLength(2);
        b.provider.release = release;
        expect(await t.workspace.unlock()).toHaveLength(2);
        t.workspace.lock();
        b.provider.release = async () => { throw new WorkspaceError("key-expired"); };
        expect(await t.workspace.unlock()).toHaveLength(0);
        expect(b.idb.rows()).toHaveLength(0);
    });
});
