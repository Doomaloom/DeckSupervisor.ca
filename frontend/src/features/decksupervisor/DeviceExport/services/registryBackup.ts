import { MAX_EXPORT_BYTES, readRegistry, type ExportRegistry } from "./exportPackage";

// Version 2 fixes the KDF parameters so input files cannot choose the work factor.
const kind = "rec-tablet-encrypted-ids";
const encoder = new TextEncoder();
const additionalData = encoder.encode(kind + ":2");
export const MAX_BACKUP_BYTES = Math.ceil(MAX_EXPORT_BYTES / 3) * 4 + 1024;

function encode(bytes: Uint8Array) {
    let result = "";
    for (let i = 0; i < bytes.length; i += 8192) {
        result += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }
    return btoa(result);
}

function decode(value: string) {
    return Uint8Array.from(atob(value), char => char.charCodeAt(0));
}

async function derive(password: string, salt: Uint8Array<ArrayBuffer>) {
    if (password.trim().length < 12) throw new Error("Enter a backup passphrase of at least 12 characters.");
    const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
        { name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" },
        key, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
    );
}

export async function encryptRegistry(registry: ExportRegistry, password: string) {
    const text = JSON.stringify(registry);
    readRegistry(text, registry.sessionId);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData }, await derive(password, salt), encoder.encode(text),
    );
    return { kind, schemaVersion: 2, salt: encode(salt), iv: encode(iv), ciphertext: encode(new Uint8Array(ciphertext)) };
}

export async function readBackup(file: File, password: string, sessionId: string | undefined, encryptedOnly = false) {
    if (file.size > MAX_BACKUP_BYTES) throw new Error("ID backup is too large.");
    const text = await file.text();
    let value;
    try {
        value = JSON.parse(text);
    } catch {
        throw new Error("Invalid export ID backup.");
    }
    if (value?.kind !== kind && !encryptedOnly) return readRegistry(text, sessionId ?? value?.sessionId);
    try {
        if (value.kind !== kind || value.schemaVersion !== 2) throw new Error();
        const salt = decode(value.salt), iv = decode(value.iv);
        if (salt.length !== 16 || iv.length !== 12) throw new Error();
        const clear = await crypto.subtle.decrypt(
            { name: "AES-GCM", iv, additionalData }, await derive(password, salt), decode(value.ciphertext),
        );
        const decoded = new TextDecoder().decode(clear);
        return readRegistry(decoded, sessionId ?? JSON.parse(decoded)?.sessionId);
    } catch {
        throw new Error("Cannot open encrypted ID backup. Check the file, session and passphrase.");
    }
}
