import { installLocalStorage } from "../../../../test/storage";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT staff notes (guest notes) storage: memory, scoped keys.
import { setStorageScope } from "../../../../lib/storage/storageScope";
import { buildStorageKey, loadJson, saveJson } from "./storage";

describe("guest note storage", () => {
    beforeEach(() => { installLocalStorage(); setStorageScope("guest"); });
    afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

    it("keeps the session and tab separate without using browser storage", () => {
        const write = vi.spyOn(Storage.prototype, "setItem");
        const key = buildStorageKey("s", "general");
        expect(key).toBe("cob:guest:notes::s::general");
        saveJson(key, ["Guest note"]);
        expect(loadJson(key, [])).toEqual(["Guest note"]);
        expect(loadJson(buildStorageKey("s", "todo"), [])).toEqual([]);
        expect(loadJson(buildStorageKey("b", "general"), [])).toEqual([]);
        expect(write).not.toHaveBeenCalled();
    });

    it("forgets drafts on account change and leaves old browser copies untouched", () => {
        const key = buildStorageKey("s", "report");
        localStorage.setItem(key, '["old"]');
        expect(loadJson(key, [])).toEqual([]);
        saveJson(key, ["new"]);
        setStorageScope("user-2");
        expect(loadJson(key, [])).toEqual([]);
        saveJson(buildStorageKey("s", "report"), ["late"]);
        expect(sessionStorage.getItem(buildStorageKey("s", "report"))).toBeNull();
        setStorageScope("guest");
        expect(loadJson(key, [])).toEqual([]);
        expect(localStorage.getItem(key)).toBe('["old"]');
    });
});
