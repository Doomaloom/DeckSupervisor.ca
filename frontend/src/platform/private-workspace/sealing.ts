import type { CryptoLike } from "./env";
import { WorkspaceError } from "./errors";
import type { Purpose } from "./types";

/**
 * AES-GCM sealing with associated data. The associated data binds each ciphertext to its slot:
 * account scope, schema epoch, purpose, work, record, revision, key reference and the stored
 * timestamps. A record copied to another account, epoch, purpose, record or revision, or whose
 * plaintext expiry fields were edited, fails authentication.
 */
export const FORMAT_VERSION = 1;
const IV_BYTES = 12;
const SEEN_IV_LIMIT = 4096;
export const KEY_BYTES = 32;
export type Bytes = Uint8Array<ArrayBuffer>;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface SlotBinding {
    readonly accountId: string;
    readonly schemaEpoch: string;
    readonly purpose: Purpose;
    readonly workId: string;
    readonly recordId: string;
    readonly revision: number;
    readonly keyRef: string;
    readonly createdAtWall: number;
    readonly expiresAtWall: number;
}

/** A JSON array, so no field can be shifted into another by a delimiter. */
export function associatedData(slot: SlotBinding): Bytes {
    return encoder.encode(
        JSON.stringify([
            "cob-pw",
            FORMAT_VERSION,
            slot.accountId,
            slot.schemaEpoch,
            slot.purpose,
            slot.workId,
            slot.recordId,
            slot.revision,
            slot.keyRef,
            slot.createdAtWall,
            slot.expiresAtWall,
        ]),
    );
}

export class Sealer {
    private readonly seenIvs = new Set<string>();

    constructor(private readonly crypto: CryptoLike) {}

    private freshIv(): Bytes {
        for (let attempt = 0; attempt < 4; attempt++) {
            const iv = this.crypto.getRandomValues(new Uint8Array(IV_BYTES));
            const tag = toBase64(iv);
            if (!this.seenIvs.has(tag)) {
                // A guard against a broken random source within this page only; bounded, oldest first.
                if (this.seenIvs.size >= SEEN_IV_LIMIT) this.seenIvs.delete(this.seenIvs.values().next().value as string);
                this.seenIvs.add(tag);
                return iv;
            }
        }
        throw new WorkspaceError("storage-failure");
    }

    async seal(key: CryptoKey, slot: SlotBinding, value: unknown): Promise<{ iv: Bytes; ciphertext: Bytes }> {
        const iv = this.freshIv();
        let text: string | undefined;
        try {
            text = JSON.stringify(value);
        } catch {
            throw new WorkspaceError("invalid-argument"); // never forward the native message: it names properties
        }
        if (typeof text !== "string") throw new WorkspaceError("invalid-argument"); // undefined, functions, symbols
        const plaintext = encoder.encode(text);
        const encrypted = await this.crypto.subtle.encrypt(
            { name: "AES-GCM", iv, additionalData: associatedData(slot) },
            key,
            plaintext,
        );
        plaintext.fill(0);
        return { iv, ciphertext: new Uint8Array(encrypted) };
    }

    async open(key: CryptoKey, slot: SlotBinding, iv: Bytes, ciphertext: Bytes): Promise<unknown> {
        let plain: ArrayBuffer;
        try {
            plain = await this.crypto.subtle.decrypt(
                { name: "AES-GCM", iv, additionalData: associatedData(slot) },
                key,
                ciphertext,
            );
        } catch {
            throw new WorkspaceError("integrity-failure");
        }
        const bytes = new Uint8Array(plain);
        try {
            return JSON.parse(decoder.decode(bytes));
        } catch {
            throw new WorkspaceError("integrity-failure");
        } finally {
            bytes.fill(0);
        }
    }
}

/** Non-extractable, single-purpose AES-GCM key from released raw material. The material is zeroed. */
export async function importNonExtractable(crypto: CryptoLike, material: Bytes): Promise<CryptoKey> {
    try {
        if (material.byteLength !== KEY_BYTES) throw new WorkspaceError("invalid-argument");
        return await crypto.subtle.importKey("raw", material, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
    } finally {
        material.fill(0);
    }
}

export function generateLocalKey(crypto: CryptoLike): Promise<CryptoKey> {
    return crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export function toBase64(bytes: Bytes): string {
    let text = "";
    for (const byte of bytes) text += String.fromCharCode(byte);
    return btoa(text);
}

export function fromBase64(text: string): Bytes {
    const raw = atob(text);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes;
}
