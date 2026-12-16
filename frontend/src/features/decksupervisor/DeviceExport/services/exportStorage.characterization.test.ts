import { webcrypto } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import { setStorageScope } from "../../../../lib/storage/storageScope";
import { installLocalStorage } from "../../../../test/storage";
import { clearExportRegistries, finishMigration, legacyRegistry, legacySessions, loadRegistry, registryOwnerGuard, saveRegistry } from "./exportStorage";
import { encryptRegistry, readBackup } from "./registryBackup";
import { newRegistry } from "./exportPackage";

const key = "cob:guest:rec-tablet-export:sess";
const fp = "a".repeat(64);
const password = "private backup password";
const legacy = () => ({
    ...newRegistry("sess"),
    people: { [fp]: { sourceId: "p1", courseId: "c1", name: "Testy McFake" } },
    dates: { c1: ["2026-12-01"] },
});
const asFile = (data: unknown) => ({ size: JSON.stringify(data).length, text: async () => JSON.stringify(data) }) as File;

beforeEach(() => {
    vi.stubGlobal("crypto", webcrypto);
    installLocalStorage();
    window.sessionStorage.clear();
    clearExportRegistries();
    setStorageScope("guest");
});

it("keeps mappings in memory and invalidates outstanding work on lock", () => {
    const original = legacy();
    saveRegistry(original);
    expect(loadRegistry("sess")).toEqual(original);
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.getItem(key)).toBeNull();
    const guard = registryOwnerGuard();
    clearExportRegistries();
    expect(guard).toThrow("account changed");
    expect(loadRegistry("sess")).toBeNull();
});

it("requires guest proof and verified encrypted recovery before removing an old copy", async () => {
    const original = legacy();
    localStorage.setItem(key, JSON.stringify(original));
    expect(legacySessions("guest")).toEqual(["sess"]);
    expect(() => loadRegistry("sess")).toThrow("Recover");
    expect(() => legacyRegistry("guest", "sess", "")).toThrow("Cannot verify");
    const source = legacyRegistry("guest", "sess", original.datasetId);
    const encrypted = await encryptRegistry(source, password);
    expect(JSON.stringify(encrypted)).not.toMatch(/Testy|aaaaaaa|p1"|2026-12|decksupervisor/);
    await expect(readBackup(asFile(source), password, "sess", true)).rejects.toThrow();
    await expect(readBackup(asFile(encrypted), password + "x", "sess", true)).rejects.toThrow();
    const flipped = encrypted.ciphertext[0] === "A" ? "B" : "A";
    const tampered = { ...encrypted, ciphertext: flipped + encrypted.ciphertext.slice(1) };
    await expect(readBackup(asFile(tampered), password, "sess", true)).rejects.toThrow("Cannot open");
    expect(localStorage.getItem(key)).toBe(JSON.stringify(original));
    const verified = await readBackup(asFile(encrypted), password, "sess", true);
    setStorageScope("other");
    expect(legacySessions("guest")).toEqual([]);
    expect(() => finishMigration("guest", source, verified, source.datasetId)).toThrow();
    setStorageScope("guest");
    expect(() => finishMigration("guest", source, legacy(), source.datasetId)).toThrow();
    expect(localStorage.getItem(key)).toBe(JSON.stringify(original));
    finishMigration("guest", source, verified, source.datasetId);
    expect(localStorage.getItem(key)).toBeNull();
    expect(loadRegistry("sess")).toEqual(original);
});

it("preserves malformed or concurrently changed old records for manual recovery", () => {
    setStorageScope("account");
    const scopeKey = key.replace("guest", "account");
    localStorage.setItem(scopeKey, "{bad");
    expect(() => legacyRegistry("account", "sess", "")).toThrow();
    expect(localStorage.getItem(scopeKey)).toBe("{bad");
    const original = legacy();
    localStorage.setItem(scopeKey, JSON.stringify(original));
    const source = legacyRegistry("account", "sess", "");
    const changed = JSON.stringify(legacy());
    localStorage.setItem(scopeKey, changed);
    expect(() => finishMigration("account", source, source, "")).toThrow();
    expect(localStorage.getItem(scopeKey)).toBe(changed);
});
