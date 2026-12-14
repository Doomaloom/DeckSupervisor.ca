import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { Sealer, type SlotBinding } from "./sealing";
import { type Tab, FakeBrowser, MARKERS, WORK_1, expectNoMarkers, nodeCrypto, sampleRoster } from "./testing/harness";
import { flush } from "./testing/controlledClock";
import { MINUTE } from "./types";
import type { RecordHandle } from "./types";

/** Walk every reachable own property (Maps, Sets, typed arrays too) looking for marker text. */
function reachableMarkers(root: unknown): string[] {
    const found = new Set<string>();
    const seen = new WeakSet<object>();
    const check = (text: string) => expectNoMarkers(text).forEach((m) => found.add(m));
    const visit = (value: unknown, depth: number): void => {
        if (depth > 12 || value === null || value === undefined) return;
        if (typeof value === "string") return check(value);
        if (typeof value !== "object") return;
        if (seen.has(value)) return;
        seen.add(value);
        if (typeof CryptoKey !== "undefined" && value instanceof CryptoKey) return;
        if (ArrayBuffer.isView(value)) {
            const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
            return check(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));
        }
        if (value instanceof Map) {
            for (const [k, v] of value) {
                visit(k, depth + 1);
                visit(v, depth + 1);
            }
            return;
        }
        if (value instanceof Set) {
            for (const v of value) visit(v, depth + 1);
            return;
        }
        for (const key of Object.getOwnPropertyNames(value)) {
            check(key);
            const descriptor = Object.getOwnPropertyDescriptor(value, key);
            if (descriptor && "value" in descriptor) visit(descriptor.value, depth + 1);
        }
    };
    visit(root, 0);
    return [...found];
}

const secrets = () => ({ ...sampleRoster(), extra: { note: MARKERS.note, email: MARKERS.email } });

async function filled(b: FakeBrowser) {
    const t = await b.openUnlocked();
    const roster = await t.workspace.putRoster(WORK_1, secrets());
    const edit = await t.workspace.putPendingEdit({ workId: WORK_1, editId: "edit-0001", revision: 2, value: secrets() });
    const { handle: handoff, transport } = await t.workspace.sealHandoff("handoff-0001", secrets());
    return { t, roster, edit, handoff, transport };
}

const internals = (t: Tab) =>
    t.workspace as unknown as {
        plain: Map<string, unknown>;
        handles: Map<string, unknown>;
        keyring: { size: number; entries: Map<string, { key: CryptoKey; keyRef: string }> };
        memory: { entries(): Promise<Array<[string, unknown]>> };
    };

describe("no readable data after lock", () => {
    it("positive control: while unlocked the scanner does find the markers in the decrypted cache", async () => {
        const b = new FakeBrowser();
        const { t } = await filled(b);
        expect(reachableMarkers(t.workspace).sort()).toEqual(expect.arrayContaining([MARKERS.name, MARKERS.phone, MARKERS.email]));
        expect(reachableMarkers(internals(t).plain).length).toBeGreaterThan(0);
    });

    const triggers: Array<[string, (b: FakeBrowser, t: Tab) => Promise<void> | void]> = [
        ["manual lock", (_b, t) => t.workspace.lock()],
        ["idle lock", (b) => b.clock.advance(10 * MINUTE)],
        ["offline lock", async (b, t) => {
            t.page.goOffline();
            await b.clock.advance(5 * MINUTE);
            t.workspace.noteActivity();
            await b.clock.advance(10 * MINUTE);
        }],
        ["lock in another tab", async (b) => {
            const other = await b.openUnlocked();
            other.workspace.lock();
            await flush();
        }],
        ["sign-out", async (_b, t) => void (await t.workspace.signOut())],
    ];

    it.each(triggers)("%s: no marker in the database, memory structures, handles, events or state", async (_name, trigger) => {
        const b = new FakeBrowser();
        const { t, roster, edit, handoff, transport } = await filled(b);
        const handles: RecordHandle[] = [roster, edit, handoff];
        await trigger(b, t);
        expect(t.workspace.getState()).toBe("locked");
        await t.workspace.settled();
        // storage
        expect(expectNoMarkers(b.idb.dumpText())).toEqual([]);
        // everything the library holds
        expect(reachableMarkers(t.workspace)).toEqual([]);
        expect(internals(t).plain.size).toBe(0);
        expect(internals(t).handles.size).toBe(0);
        expect(internals(t).keyring.size).toBe(0);
        for (const [, v] of await internals(t).memory.entries()) expect(reachableMarkers(v)).toEqual([]);
        // everything exported to the caller
        expect(expectNoMarkers(JSON.stringify(t.workspace))).toEqual([]);
        expect(expectNoMarkers(JSON.stringify(t.workspace.getSnapshot()))).toEqual([]);
        expect(expectNoMarkers(JSON.stringify(handles))).toEqual([]);
        expect(expectNoMarkers(JSON.stringify(transport))).toEqual([]);
        expect(expectNoMarkers(JSON.stringify(t.events))).toEqual([]);
        expect(expectNoMarkers(JSON.stringify(t.workspace.countdowns()))).toEqual([]);
        expect(reachableMarkers(t.events)).toEqual([]);
        // old handles are dead
        for (const h of handles) expect(() => t.workspace.peek(h)).toThrowError();
    });

    it("every error is a code, never content", async () => {
        const b = new FakeBrowser();
        const { t, roster } = await filled(b);
        t.workspace.lock();
        const errors: unknown[] = [];
        for (const action of [() => t.workspace.peek(roster), () => t.workspace.load(roster), () => t.workspace.putRoster(MARKERS.name, 1)]) {
            try {
                await action();
            } catch (error) {
                errors.push(error);
            }
        }
        expect(errors).toHaveLength(3);
        for (const error of errors) {
            expect(expectNoMarkers(String(error) + JSON.stringify(error) + ((error as Error).stack ?? ""))).toEqual([]);
            expect((error as Error).message).toBe((error as { code: string }).code);
        }
    });

    it("the same unlock path re-supplies keys and the data comes back exactly", async () => {
        const b = new FakeBrowser();
        const { t } = await filled(b);
        t.workspace.lock();
        const [back] = await t.workspace.unlock();
        expect(t.workspace.peek<ReturnType<typeof secrets>>(back).swimmers[0].name).toBe(MARKERS.name);
    });
});

describe("no plaintext in any storage while unlocked", () => {
    it("IndexedDB holds only ciphertext and opaque metadata", async () => {
        const b = new FakeBrowser();
        await filled(b);
        expect(expectNoMarkers(b.idb.dumpText())).toEqual([]);
        expect(b.idb.rows()).toHaveLength(3);
    });

    it("API-visible values (handles, infos, summaries) contain no private field", async () => {
        const b = new FakeBrowser();
        const { t, roster } = await filled(b);
        const exported = [roster, await t.workspace.listPendingEdits(), t.workspace.summarizeSignOut(), t.workspace.getSnapshot(), t.workspace.countdowns(), t.workspace];
        expect(expectNoMarkers(JSON.stringify(exported))).toEqual([]);
        expect(Object.keys(roster).sort()).toEqual(["id", "purpose", "revision", "workId"]);
    });
});

describe("keys", () => {
    it("are non-extractable and cannot be exported", async () => {
        const b = new FakeBrowser();
        const { t } = await filled(b);
        const entries = [...internals(t).keyring.entries.values()];
        expect(entries).toHaveLength(3);
        for (const entry of entries) {
            expect(entry.key.extractable).toBe(false);
            await expect(nodeCrypto.subtle.exportKey("raw", entry.key)).rejects.toBeTruthy();
        }
    });

    it("are distinct per purpose: the roster key cannot open a pending edit or a handoff", async () => {
        const b = new FakeBrowser();
        const { t } = await filled(b);
        const keys = internals(t).keyring.entries;
        const byPurpose = new Map([...keys.entries()].map(([slot, e]) => [slot.split("\u0000")[0], e]));
        expect(new Set([...byPurpose.values()].map((e) => e.keyRef)).size).toBe(3);
        const [[, pendingRow]] = (b.idb.rows() as Array<[string, Record<string, unknown>]>).filter(([, r]) => r.purpose === "pending_edits");
        const slot = { ...pendingRow, purpose: "pending_edits" } as unknown as SlotBinding;
        const sealer = new Sealer(nodeCrypto);
        const iv = pendingRow.iv as Uint8Array<ArrayBuffer>;
        const ct = pendingRow.ciphertext as Uint8Array<ArrayBuffer>;
        await expect(sealer.open(byPurpose.get("roster")!.key, slot, iv, ct)).rejects.toMatchObject({ code: "integrity-failure" });
        await expect(sealer.open(byPurpose.get("handoff")!.key, slot, iv, ct)).rejects.toMatchObject({ code: "integrity-failure" });
        await expect(sealer.open(byPurpose.get("pending_edits")!.key, slot, iv, ct)).resolves.toBeTruthy();
    });

    it("never reach storage: the stored bytes contain neither raw key material nor key objects", async () => {
        const b = new FakeBrowser();
        const raw: Uint8Array[] = [];
        const original = b.provider.create.bind(b.provider);
        b.provider.create = async (request) => {
            const released = await original(request);
            raw.push(released.material.slice());
            return released;
        };
        const t = await b.openUnlocked();
        await t.workspace.putRoster(WORK_1, secrets());
        const dump = b.idb.dumpText();
        for (const material of raw) {
            expect(material.every((byte) => byte === 0)).toBe(false);
            expect(dump).not.toContain(btoa(String.fromCharCode(...material)));
            expect(dump).not.toContain(String.fromCharCode(...material));
        }
        expect(raw.length).toBeGreaterThan(0);
    });

    it("are dropped on lock, expiry and sign-out", async () => {
        const b = new FakeBrowser();
        const { t } = await filled(b);
        expect(internals(t).keyring.size).toBe(3);
        t.workspace.lock();
        expect(internals(t).keyring.size).toBe(0);
        await t.workspace.unlock();
        await t.workspace.load((await t.workspace.listHandles("roster"))[0]);
        expect(internals(t).keyring.size).toBe(1);
        await t.workspace.signOut();
        expect(internals(t).keyring.size).toBe(0);
    });
});

describe("tampering is detected", () => {
    async function tamper(change: (row: Record<string, unknown>) => Record<string, unknown>) {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        const h = await t.workspace.putRoster(WORK_1, secrets());
        const [[key, row]] = b.idb.rows() as Array<[string, Record<string, unknown>]>;
        b.idb.setRaw(key, change(row));
        t.workspace.lock();
        return { b, t, h };
    }

    const cases: Array<[string, (row: Record<string, unknown>) => Record<string, unknown>]> = [
        ["ciphertext", (r) => { const c = (r.ciphertext as Uint8Array).slice(); c[0] ^= 1; return { ...r, ciphertext: c }; }],
        ["IV", (r) => { const i = (r.iv as Uint8Array).slice(); i[0] ^= 1; return { ...r, iv: i }; }],
        ["revision (associated data)", (r) => ({ ...r, revision: (r.revision as number) + 1 })],
        ["expiry extension (associated data, within the limit)", (r) => ({ ...r, expiresAtWall: (r.expiresAtWall as number) - 1000 })],
        ["key reference", (r) => ({ ...r, keyRef: "key-other" })],
    ];

    it.each(cases)("a modified %s fails authentication on unlock, and the record is purged", async (_name, change) => {
        const { b, t } = await tamper(change);
        expect(await t.workspace.unlock()).toEqual([]);
        await t.workspace.settled();
        expect(b.idb.rows()).toHaveLength(0);
        expect(t.events.some((e) => e.type === "purged" && ["integrity-failure"].includes(e.reason))).toBe(true);
    });

    it("a roster record re-labelled as a pending edit (purpose swap) fails authentication", async () => {
        const b = new FakeBrowser();
        const t = await b.openUnlocked();
        await t.workspace.putRoster(WORK_1, secrets());
        await t.workspace.putPendingEdit({ workId: WORK_1, editId: "edit-0001", revision: 1, value: secrets() });
        const rows = b.idb.rows() as Array<[string, Record<string, unknown>]>;
        const roster = rows.find(([, r]) => r.purpose === "roster")![1];
        const pendingKey = rows.find(([, r]) => r.purpose === "pending_edits")![0];
        // the roster ciphertext, relabelled and placed in the pending-edit slot
        b.idb.setRaw(pendingKey, { ...roster, purpose: "pending_edits", recordId: "edit-0001" });
        t.workspace.lock();
        await t.workspace.unlock();
        const [info] = await t.workspace.listPendingEdits();
        await expect(t.workspace.load(info.handle)).rejects.toMatchObject({ code: "integrity-failure" });
    });
});

describe("module boundaries", () => {
    const dir = dirname(fileURLToPath(import.meta.url));
    const sources = (d: string): string[] =>
        readdirSync(d, { withFileTypes: true }).flatMap((e) =>
            e.isDirectory() ? sources(join(d, e.name)) : /\.tsx?$/.test(e.name) && !e.name.endsWith(".test.ts") ? [join(d, e.name)] : [],
        );
    const production = sources(dir).filter((f) => !f.includes(`${join(dir, "testing")}`));

    it("production code imports only from its own directory and platform APIs", () => {
        for (const file of production) {
            const text = readFileSync(file, "utf8");
            for (const match of text.matchAll(/(?:from|import)\s+["']([^"']+)["']/g)) {
                const spec = match[1];
                expect(spec.startsWith("./"), `${file}: ${spec}`).toBe(true);
            }
        }
    });

    it("never touches localStorage, sessionStorage, cookies, console or key export", () => {
        for (const file of production) {
            const text = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
            expect(text, file).not.toMatch(/localStorage|sessionStorage|document\.cookie|console\.|exportKey|extractable:\s*true|, true, \[/);
        }
    });

    it("fake browser helpers stay in testing/ and out of the public index", () => {
        const index = readFileSync(join(dir, "index.ts"), "utf8");
        expect(index).not.toContain("testing");
    });
});
