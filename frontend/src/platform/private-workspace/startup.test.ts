import { afterEach, describe, expect, it, vi } from "vitest";
import { DATABASE_NAME } from "./stores";
import { PrivateWorkspace } from "./workspace";
import { ACCOUNT_A, ACCOUNT_B, FakeBrowser, MARKERS, WORK_1, WORK_2, expectNoMarkers, nodeCrypto, sampleRoster } from "./testing/harness";
import { flush } from "./testing/controlledClock";
import { allStorageText, installRecordingWebStorage } from "./testing/fakeWebStorage";
import { HOUR } from "./types";
import type { WorkspaceEvent } from "./types";

type Row = Record<string, unknown>;
const purged = (events: WorkspaceEvent[]) =>
    events.flatMap((e) => (e.type === "purged" ? [`${e.reason}:${e.purpose}:${e.count}`] : []));

describe("prepare() and the state machine", () => {
    it("starts in preparing, refuses everything, and opens no storage until prepare() runs", async () => {
        const b = new FakeBrowser();
        const t = b.tab();
        expect(t.workspace.getState()).toBe("preparing");
        expect(b.idb.openCount).toBe(0);
        await expect(t.workspace.putRoster(WORK_1, sampleRoster())).rejects.toMatchObject({ code: "not-ready" });
        expect(() => t.workspace.peek({ id: "x", purpose: "roster", workId: WORK_1, revision: 1 })).toThrowError(expect.objectContaining({ code: "not-ready" }));
        await expect(t.workspace.listPendingEdits()).rejects.toMatchObject({ code: "not-ready" });
        t.workspace.lock(); // harmless while preparing
        expect(b.idb.openCount).toBe(0);
    });

    it("nothing is readable, and nothing purged yet, while prepare() is still pending; purge happens before 'locked' is announced", async () => {
        const b = new FakeBrowser();
        const old = await b.openUnlocked();
        await old.workspace.putRoster(WORK_1, sampleRoster());
        const foreign = [...b.idb.rows()][0];
        b.idb.setRaw(JSON.stringify(["other-account", "roster", WORK_2, "rec-x"]), { ...(foreign[1] as Row), accountId: "other-account", workId: WORK_2, recordId: "rec-x" });
        let release!: () => void;
        b.idb.openGate = new Promise<void>((resolve) => (release = resolve));
        const t = b.tab();
        const pending = t.workspace.prepare();
        await flush();
        expect(t.workspace.getState()).toBe("preparing");
        await expect(t.workspace.listHandles("roster")).rejects.toMatchObject({ code: "not-ready" });
        expect(b.idb.rows()).toHaveLength(2);
        release();
        expect(await pending).toBe("locked");
        const order = t.events.map((e) => (e.type === "purged" ? "purged" : e.type === "state" ? `state:${e.state}` : e.type));
        expect(order.indexOf("purged")).toBeGreaterThan(-1);
        expect(order.indexOf("purged")).toBeLessThan(order.indexOf("state:locked"));
        expect(b.idb.rows()).toHaveLength(1);
    });

    it("walks preparing -> locked -> unlocked -> locked and keeps a guest unlocked from the start", async () => {
        const b = new FakeBrowser();
        const t = b.tab();
        await t.workspace.prepare();
        await t.workspace.unlock();
        t.workspace.lock();
        const states = t.events.filter((e) => e.type === "state").map((e) => (e as { state: string }).state);
        expect(states).toEqual(["locked", "unlocked", "locked"]);
        const guest = b.tab({ scope: { kind: "guest" } });
        expect(await guest.workspace.prepare()).toBe("unlocked");
    });

    it("is unavailable, and holds nothing, when WebCrypto is missing", async () => {
        const b = new FakeBrowser();
        const t = b.tab({ env: { crypto: null } });
        expect(await t.workspace.prepare()).toBe("unavailable");
        await expect(t.workspace.unlock()).rejects.toMatchObject({ code: "unavailable" });
        await expect(t.workspace.putRoster(WORK_1, sampleRoster())).rejects.toMatchObject({ code: "unavailable" });
        expect(t.workspace.getSnapshot().storage).toBe("none");
    });

    it("prepare() is idempotent and shares one run", async () => {
        const b = new FakeBrowser();
        const t = b.tab();
        const [x, y] = await Promise.all([t.workspace.prepare(), t.workspace.prepare()]);
        expect([x, y]).toEqual(["locked", "locked"]);
        expect(b.idb.openCount).toBe(1);
    });

    it("keeps PostgreSQL UUID account scopes isolated even without RFC version bits", async () => {
        const b = new FakeBrowser();
        const first = "00000000-0000-0000-0000-000000000002";
        const second = "00000000-0000-0000-0000-000000000003";
        const t = await b.openUnlocked({ scope: { kind: "account", accountId: first } });
        const handle = await t.workspace.putRoster(WORK_1, sampleRoster());
        expect(t.workspace.getSnapshot().scopeKind).toBe("account");
        expect(t.workspace.getSnapshot().storage).toBe("indexeddb");
        expect(await t.workspace.switchScope({ kind: "account", accountId: second })).toBe("locked");
        await t.workspace.unlock();
        expect(() => t.workspace.peek(handle)).toThrow();
        expect(await t.workspace.listHandles("roster")).toHaveLength(0);
    });

    it("issues a key for a new write but never replaces a denied key while reading", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        const release = vi.spyOn(b.provider, "release").mockRejectedValue(new Error("denied"));
        await t.workspace.putRoster(WORK_1, sampleRoster());
        expect(b.provider.calls.create).toBe(1);
        expect(release).not.toHaveBeenCalled();
        t.workspace.lock();
        await expect(t.workspace.unlock()).rejects.toBeTruthy();
        expect(release).toHaveBeenCalled();
        expect(b.provider.calls.create).toBe(1);
    });

    it("an account scope without a key provider is refused at construction", () => {
        expect(() => new PrivateWorkspace({ scope: { kind: "account", accountId: ACCOUNT_A }, schemaEpoch: "e" })).toThrowError(expect.objectContaining({ code: "invalid-argument" }));
    });

    it("identifiers must be opaque tokens: a name-shaped work ID is refused before anything is written", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        for (const bad of [MARKERS.name, MARKERS.email, "", "a/b", "x".repeat(200)]) {
            await expect(t.workspace.putRoster(bad, sampleRoster())).rejects.toMatchObject({ code: "invalid-argument" });
            await expect(t.workspace.putPendingEdit({ workId: WORK_1, editId: bad, revision: 1, value: 1 })).rejects.toMatchObject({ code: "invalid-argument" });
        }
        expect(b.idb.rows()).toHaveLength(0);
    });
});

describe("purge on start", () => {
    async function seed() {
        const b = new FakeBrowser();
        const a = await b.openUnlocked();
        await a.workspace.putRoster(WORK_1, sampleRoster());
        await a.workspace.putRoster(WORK_2, sampleRoster());
        await a.workspace.putPendingEdit({ workId: WORK_1, editId: "e0000000-0000-4000-8000-000000000001", revision: 2, value: { mark: true } });
        await a.workspace.putPendingEdit({ workId: WORK_2, editId: "e0000000-0000-4000-8000-000000000002", revision: 2, value: { mark: true } });
        a.workspace.dispose();
        return { b, rows: b.idb.rows() as Array<[string, Row]> };
    }
    const find = (rows: Array<[string, Row]>, purpose: string, work?: string) => rows.find(([, r]) => r.purpose === purpose && (!work || r.workId === work))!;

    it("purges another account's roster bytes but keeps its isolated pending edits until their own expiry", async () => {
        const { b } = await seed();
        const other = b.tab({ scope: { kind: "account", accountId: ACCOUNT_B } });
        await other.workspace.prepare();
        const left = (b.idb.rows() as Array<[string, Row]>).map(([, r]) => r.purpose);
        expect(left.sort()).toEqual(["pending_edits", "pending_edits"]);
        expect(purged(other.events)).toEqual(["foreign-scope:roster:2"]);
        await other.workspace.unlock();
        expect(await other.workspace.listPendingEdits()).toEqual([]); // invisible to B
        expect(other.workspace.summarizeSignOut().pendingEditsRetained).toBe(0);
    });

    it("purges everything of other accounts' roster bytes for a guest, keeping pending edits only", async () => {
        const { b } = await seed();
        const g = b.tab({ scope: { kind: "guest" } });
        await g.workspace.prepare();
        expect((b.idb.rows() as Array<[string, Row]>).every(([, r]) => r.purpose === "pending_edits")).toBe(true);
        expect(g.workspace.getSnapshot().storage).toBe("memory"); // a guest never writes to IndexedDB
    });

    it("purges records written under another schema_epoch (including pending edits)", async () => {
        const { b, rows } = await seed();
        const [key, row] = find(rows, "pending_edits", WORK_1);
        b.idb.setRaw(key, { ...row, schemaEpoch: "epoch-old" });
        const [key2, row2] = find(rows, "roster", WORK_1);
        b.idb.setRaw(key2, { ...row2, schemaEpoch: "epoch-old" });
        const t = b.tab();
        await t.workspace.prepare();
        expect(purged(t.events).sort()).toEqual(["foreign-epoch:pending_edits:1", "foreign-epoch:roster:1"]);
        expect(b.idb.rows()).toHaveLength(2);
    });

    it("purges corrupted records, non-objects, broken slot keys and expiries beyond the limit", async () => {
        const { b, rows } = await seed();
        const [k1, r1] = find(rows, "roster", WORK_1);
        const [k2] = find(rows, "roster", WORK_2);
        const [k3, r3] = find(rows, "pending_edits", WORK_1);
        b.idb.setRaw(k1, { ...r1, iv: undefined });
        b.idb.setRaw(k2, "garbage-string");
        b.idb.setRaw(k3, { ...r3, expiresAtWall: (r3.createdAtWall as number) + 25 * HOUR });
        b.idb.setRaw("wrong-slot-key", find(rows, "pending_edits", WORK_2)[1]);
        const t = b.tab();
        await t.workspace.prepare();
        expect(purged(t.events).sort()).toEqual(["corrupt:pending_edits:2", "corrupt:unknown:2"]);
        expect(b.idb.rows().map(([k]) => k)).toEqual([find(rows, "pending_edits", WORK_2)[0]]);
    });

    it("purges an unknown format version", async () => {
        const { b, rows } = await seed();
        const [key, row] = find(rows, "roster", WORK_1);
        b.idb.setRaw(key, { ...row, format: 99 });
        const t = b.tab();
        await t.workspace.prepare();
        expect(purged(t.events)).toContain("unknown-version:unknown:1");
        expect(b.idb.rows().find(([k]) => k === key)).toBeUndefined();
    });

    it("purges expired records found at start (closed browser restarted much later)", async () => {
        const { b } = await seed();
        b.clock.sleep(9 * HOUR, true);
        const t = b.tab();
        await t.workspace.prepare();
        expect(purged(t.events)).toEqual(["expired:roster:2"]);
        expect(b.idb.rows()).toHaveLength(2);
        b.clock.sleep(16 * HOUR, true);
        const later = b.tab();
        await later.workspace.prepare();
        expect(b.idb.rows()).toHaveLength(0);
    });

    it("leaves no plaintext marker in the database before, during or after the purge", async () => {
        const { b } = await seed();
        expect(expectNoMarkers(b.idb.dumpText())).toEqual([]);
        const t = b.tab({ scope: { kind: "account", accountId: ACCOUNT_B } });
        await t.workspace.prepare();
        expect(expectNoMarkers(b.idb.dumpText())).toEqual([]);
    });

    it("a roster written by an older (plaintext) system layout is not read: unknown shape is purged", async () => {
        const b = new FakeBrowser();
        const first = b.tab();
        await first.workspace.prepare();
        b.idb.setRaw("legacy-key", { students: [{ name: MARKERS.name }] });
        const t = b.tab();
        await t.workspace.prepare();
        expect(b.idb.rows()).toHaveLength(0);
        expect(purged(t.events)).toEqual(["corrupt:unknown:1"]);
    });
});

describe("storage failure", () => {
    const cases: Array<[string, (b: FakeBrowser) => Parameters<FakeBrowser["tab"]>[0]]> = [
        ["open error", (b) => ((b.idb.openFault = "open-error"), {})],
        ["blocked", (b) => ((b.idb.openFault = "blocked"), {})],
        ["private mode (SecurityError)", (b) => ((b.idb.openFault = "private-mode"), {})],
        ["no IndexedDB at all", () => ({ env: { indexedDB: null } })],
    ];
    it.each(cases)("%s: memory only, a typed warning, and the work still functions", async (_name, setup) => {
        const b = new FakeBrowser();
        const options = setup(b);
        const t = b.tab(options);
        await t.workspace.prepare();
        await t.workspace.unlock();
        expect(t.workspace.getSnapshot().storage).toBe("memory");
        const warning = t.events.find((e) => e.type === "warning");
        expect(warning).toMatchObject({ type: "warning", code: "storage-unavailable" });
        const h = await t.workspace.putRoster(WORK_1, sampleRoster());
        expect(t.workspace.peek<ReturnType<typeof sampleRoster>>(h).swimmers).toHaveLength(1);
        expect(b.idb.dumpText()).not.toContain(MARKERS.name);
        expect(b.idb.rows()).toHaveLength(0);
        // the warning is never lost: a late subscriber can still ask
        expect(t.workspace.getWarnings()).toContain("storage-unavailable");
        expect(t.workspace.getSnapshot().warnings).toContain("storage-unavailable");
    });

    it("reports the reason code for each failure kind", async () => {
        const reasons: string[] = [];
        for (const fault of ["open-error", "blocked", "private-mode"] as const) {
            const b = new FakeBrowser();
            b.idb.openFault = fault;
            const t = b.tab();
            await t.workspace.prepare();
            reasons.push((t.events.find((e) => e.type === "warning") as { detail: string }).detail);
        }
        expect(reasons).toEqual(["open-error", "blocked", "private-mode"]);
    });

    it("quota on write: the record moves to memory (still sealed), a warning is emitted, nothing is plaintext", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        b.idb.putFault = "quota";
        const h = await t.workspace.putRoster(WORK_1, sampleRoster());
        expect(t.events.find((e) => e.type === "warning")).toMatchObject({ code: "storage-write-failed", detail: "quota" });
        expect(t.workspace.getSnapshot().storage).toBe("memory");
        expect(t.workspace.peek<ReturnType<typeof sampleRoster>>(h).swimmers).toHaveLength(1);
        expect(expectNoMarkers(b.idb.dumpText())).toEqual([]);
        // the in-memory copy is ciphertext too
        const memoryRows = await (t.workspace as unknown as { memory: { entries(): Promise<Array<[string, Row]>> } }).memory.entries();
        expect(memoryRows).toHaveLength(1);
        expect(expectNoMarkers(String.fromCharCode(...(memoryRows[0][1].ciphertext as Uint8Array)))).toEqual([]);
        // after a lock the sealed memory copy is recoverable with a fresh key release, then still not plaintext
        t.workspace.lock();
        b.idb.putFault = null;
        const [again] = await t.workspace.unlock();
        expect(t.workspace.peek<ReturnType<typeof sampleRoster>>(again).swimmers[0].name).toBe(MARKERS.name);
    });

    it("a failing delete is reported and the keys are gone anyway", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        await t.workspace.putRoster(WORK_1, sampleRoster());
        b.idb.deleteFault = true;
        await t.workspace.signOut();
        expect(t.workspace.getWarnings()).toContain("purge-failed");
        expect(t.workspace.getState()).toBe("locked");
        expect((t.workspace as unknown as { keyring: { size: number } }).keyring.size).toBe(0);
        expect(expectNoMarkers(b.idb.dumpText())).toEqual([]);
        // the next start removes the leftover
        b.idb.deleteFault = false;
        const next = b.tab();
        await next.workspace.prepare();
        expect(b.idb.rows()).toHaveLength(0);
    });
});

describe("guest mode", () => {
    afterEach(() => vi.unstubAllGlobals());

    it("writes nothing to IndexedDB, localStorage, sessionStorage or cookies, and nothing survives a lock", async () => {
        const web = installRecordingWebStorage();
        const b = new FakeBrowser();
        const g = b.tab({ scope: { kind: "guest" } });
        await g.workspace.prepare();
        const h = await g.workspace.putRoster(WORK_1, sampleRoster());
        await g.workspace.updateRecord(h, { ...sampleRoster(), again: true });
        expect(g.workspace.peek<{ again: boolean }>(h).again).toBe(true);
        expect(b.idb.puts).toBe(0);
        expect(b.idb.rows()).toHaveLength(0);
        expect(b.idb.rows("meta")).toHaveLength(0);
        expect(web.local.writes + web.session.writes + web.cookieWrites()).toBe(0);
        expect(allStorageText(web)).toBe("");
        expect(b.provider.calls.create + b.provider.calls.release).toBe(0); // guests never touch the server
        expect(g.workspace.getSnapshot().storage).toBe("memory");
        g.workspace.lock();
        expect(() => g.workspace.peek(h)).toThrowError(expect.objectContaining({ code: "locked" }));
        await g.workspace.unlock();
        expect(await g.workspace.listHandles("roster")).toEqual([]);
        expect(g.workspace.getWarnings()).not.toContain("storage-unavailable");
    });

    it("a guest start only purges leftovers of earlier sessions and keeps the account's isolated pending edits", async () => {
        const b = new FakeBrowser();
        const a = await b.openUnlocked();
        await a.workspace.putRoster(WORK_1, sampleRoster());
        await a.workspace.putPendingEdit({ workId: WORK_1, editId: "e0000000-0000-4000-8000-000000000001", revision: 1, value: { a: 1 } });
        a.workspace.dispose();
        const g = b.tab({ scope: { kind: "guest" } });
        await g.workspace.prepare();
        expect((b.idb.rows() as Array<[string, Row]>).map(([, r]) => r.purpose)).toEqual(["pending_edits"]);
        expect(purged(g.events)).toEqual(["foreign-scope:roster:1"]);
    });

    it("refuses pending edits, handoffs and recovery for a guest", async () => {
        const b = new FakeBrowser();
        const g = b.tab({ scope: { kind: "guest" } });
        await g.workspace.prepare();
        await expect(g.workspace.putPendingEdit({ workId: WORK_1, editId: "e0000000-0000-4000-8000-000000000001", revision: 1, value: 1 })).rejects.toMatchObject({ code: "guest-not-allowed" });
        await expect(g.workspace.sealHandoff("a0000000-0000-4000-8000-000000000001", 1)).rejects.toMatchObject({ code: "guest-not-allowed" });
        await expect(g.workspace.listPendingEdits()).rejects.toMatchObject({ code: "guest-not-allowed" });
    });

    it("a guest locks after 10 idle minutes and clears its data", async () => {
        const b = new FakeBrowser();
        const g = b.tab({ scope: { kind: "guest" } });
        await g.workspace.prepare();
        const h = await g.workspace.putRoster(WORK_1, sampleRoster());
        await b.clock.advance(10 * 60_000);
        expect(g.workspace.getState()).toBe("locked");
        expect(() => g.workspace.peek(h)).toThrowError(expect.objectContaining({ code: "locked" }));
    });

    it("accounts write nothing to localStorage, sessionStorage or cookies either", async () => {
        const web = installRecordingWebStorage();
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        await t.workspace.putRoster(WORK_1, sampleRoster());
        await t.workspace.putPendingEdit({ workId: WORK_1, editId: "e0000000-0000-4000-8000-000000000001", revision: 1, value: { a: 1 } });
        t.workspace.lock();
        await t.workspace.signOut();
        expect(web.local.writes + web.session.writes + web.cookieWrites()).toBe(0);
        expect(ACCOUNT_A + ACCOUNT_B + DATABASE_NAME).toBeTruthy();
        expect(nodeCrypto).toBeTruthy();
    });
});
