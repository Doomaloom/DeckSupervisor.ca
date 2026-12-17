import { describe, expect, it } from "vitest";
import { ClockGuard } from "./clock";
import { Keyring } from "./keys";
import { Sealer, type SlotBinding, associatedData, fromBase64, generateLocalKey, importNonExtractable, toBase64 } from "./sealing";
import { isWorkspaceError } from "./errors";
import { ControlledClock } from "./testing/controlledClock";
import { MARKERS, nodeCrypto } from "./testing/harness";

const slot: SlotBinding = {
    accountId: "acct-a",
    schemaEpoch: "epoch-1",
    purpose: "roster",
    workId: "work-1",
    recordId: "rec-1",
    revision: 1,
    keyRef: "key-1",
    createdAtWall: 1000,
    expiresAtWall: 9000,
};

const rawKey = () => nodeCrypto.getRandomValues(new Uint8Array(32));

async function open(sealer: Sealer, key: CryptoKey, s: SlotBinding, iv: Uint8Array<ArrayBuffer>, ct: Uint8Array<ArrayBuffer>) {
    return sealer.open(key, s, iv, ct);
}

describe("sealing", () => {
    it("round-trips a value", async () => {
        const sealer = new Sealer(nodeCrypto);
        const key = await importNonExtractable(nodeCrypto, rawKey());
        const { iv, ciphertext } = await sealer.seal(key, slot, { name: MARKERS.name });
        expect(await open(sealer, key, slot, iv, ciphertext)).toEqual({ name: MARKERS.name });
    });

    it("never contains the plaintext in the ciphertext or the IV", async () => {
        const sealer = new Sealer(nodeCrypto);
        const key = await importNonExtractable(nodeCrypto, rawKey());
        const { iv, ciphertext } = await sealer.seal(key, slot, { name: MARKERS.name, phone: MARKERS.phone });
        const text = String.fromCharCode(...ciphertext) + String.fromCharCode(...iv);
        expect(text).not.toContain(MARKERS.name);
        expect(text).not.toContain(MARKERS.phone);
    });

    it("ciphertext differs for equal plaintext (fresh IV per record)", async () => {
        const sealer = new Sealer(nodeCrypto);
        const key = await importNonExtractable(nodeCrypto, rawKey());
        const a = await sealer.seal(key, slot, { same: "value" });
        const b = await sealer.seal(key, slot, { same: "value" });
        expect(toBase64(a.iv)).not.toBe(toBase64(b.iv));
        expect(toBase64(a.ciphertext)).not.toBe(toBase64(b.ciphertext));
    });

    it("never reuses an IV across many seals under one key", async () => {
        const sealer = new Sealer(nodeCrypto);
        const key = await importNonExtractable(nodeCrypto, rawKey());
        const ivs = new Set<string>();
        for (let i = 0; i < 300; i++) ivs.add(toBase64((await sealer.seal(key, slot, i)).iv));
        expect(ivs.size).toBe(300);
    });

    it("refuses to proceed when the random source repeats an IV", async () => {
        const stuck = { ...nodeCrypto, subtle: nodeCrypto.subtle, getRandomValues: <T extends ArrayBufferView>(a: T) => { new Uint8Array(a.buffer).fill(7); return a; } } as typeof nodeCrypto;
        const sealer = new Sealer(stuck);
        const key = await importNonExtractable(nodeCrypto, rawKey());
        await sealer.seal(key, slot, 1);
        await expect(sealer.seal(key, slot, 2)).rejects.toMatchObject({ code: "storage-failure" });
    });

    it("detects tampering with the ciphertext, the tag and the IV", async () => {
        const sealer = new Sealer(nodeCrypto);
        const key = await importNonExtractable(nodeCrypto, rawKey());
        const { iv, ciphertext } = await sealer.seal(key, slot, { v: 1 });
        const flipped = ciphertext.slice();
        flipped[0] ^= 1;
        const tagFlipped = ciphertext.slice();
        tagFlipped[tagFlipped.length - 1] ^= 1;
        const ivFlipped = iv.slice();
        ivFlipped[0] ^= 1;
        for (const [i, c] of [[iv, flipped], [iv, tagFlipped], [ivFlipped, ciphertext]] as const) {
            await expect(open(sealer, key, slot, i, c)).rejects.toSatisfy((e) => isWorkspaceError(e, "integrity-failure"));
        }
    });

    it.each([
        ["accountId", { accountId: "acct-b" }],
        ["schemaEpoch", { schemaEpoch: "epoch-2" }],
        ["purpose", { purpose: "pending_edits" as const }],
        ["workId", { workId: "work-2" }],
        ["recordId", { recordId: "rec-2" }],
        ["revision", { revision: 2 }],
        ["keyRef", { keyRef: "key-2" }],
        ["createdAtWall", { createdAtWall: 1001 }],
        ["expiresAtWall", { expiresAtWall: 99999 }],
    ])("rejects a record whose associated %s differs", async (_name, change) => {
        const sealer = new Sealer(nodeCrypto);
        const key = await importNonExtractable(nodeCrypto, rawKey());
        const { iv, ciphertext } = await sealer.seal(key, slot, { v: 1 });
        await expect(open(sealer, key, { ...slot, ...change }, iv, ciphertext)).rejects.toMatchObject({ code: "integrity-failure" });
    });

    it("associated data is an unambiguous encoding (no delimiter shifting)", () => {
        const a = associatedData({ ...slot, workId: "a|b", recordId: "c" });
        const b = associatedData({ ...slot, workId: "a", recordId: "b|c" });
        expect(toBase64(a)).not.toBe(toBase64(b));
    });

    it("a key for one purpose cannot decrypt another purpose's record", async () => {
        const sealer = new Sealer(nodeCrypto);
        const rosterKey = await importNonExtractable(nodeCrypto, rawKey());
        const pendingKey = await importNonExtractable(nodeCrypto, rawKey());
        const pendingSlot = { ...slot, purpose: "pending_edits" as const };
        const { iv, ciphertext } = await sealer.seal(pendingKey, pendingSlot, { mark: 1 });
        await expect(open(sealer, rosterKey, pendingSlot, iv, ciphertext)).rejects.toMatchObject({ code: "integrity-failure" });
        await expect(open(sealer, pendingKey, pendingSlot, iv, ciphertext)).resolves.toEqual({ mark: 1 });
    });

    it("imported and generated keys are non-extractable and the material is zeroed", async () => {
        const material = rawKey();
        const imported = await importNonExtractable(nodeCrypto, material);
        expect(material.every((b) => b === 0)).toBe(true);
        const generated = await generateLocalKey(nodeCrypto);
        for (const key of [imported, generated]) {
            expect(key.extractable).toBe(false);
            await expect(nodeCrypto.subtle.exportKey("raw", key)).rejects.toBeTruthy();
            await expect(nodeCrypto.subtle.exportKey("jwk", key)).rejects.toBeTruthy();
        }
    });

    it("keyring entries are non-extractable and are cleared together", async () => {
        const clock = new ControlledClock();
        const keyring = new Keyring(new ClockGuard(clock), nodeCrypto);
        const entry = await keyring.adopt("roster", "w", { keyRef: "k", material: rawKey(), expiresAtWall: clock.wall + 1000 });
        expect(entry.key.extractable).toBe(false);
        expect(keyring.size).toBe(1);
        keyring.clear();
        expect(keyring.size).toBe(0);
    });

    it("never adopts a key that expires or is cleared during import", async () => {
        const clock = new ControlledClock();
        const keyring = new Keyring(new ClockGuard(clock), nodeCrypto);
        const adopt = () => keyring.adopt("roster", "w", {
            keyRef: "k", material: rawKey(), expiresAtWall: clock.wall + 1000,
        });
        const expired = adopt();
        clock.wall += 1000;
        await expect(expired).rejects.toMatchObject({ code: "key-expired" });
        const interrupted = adopt();
        keyring.clear();
        await expect(interrupted).rejects.toMatchObject({ code: "locked" });
        expect(keyring.size).toBe(0);
    });

    it("base64 helpers round-trip", () => {
        const bytes = nodeCrypto.getRandomValues(new Uint8Array(40));
        expect(Array.from(fromBase64(toBase64(bytes)))).toEqual(Array.from(bytes));
    });
});
