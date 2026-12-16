// Characterization (written BEFORE the F5 roster-edit read migration, runs unchanged after it): the real serverApi and
// fetch. What the Rosters page and the Print page read for saved level edits, and what they apply.
import { renderHook, waitFor } from "@testing-library/react";
import { webcrypto } from "node:crypto";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applySavedLevelEditsToStoredRoster } from "../../../../lib/api/rosters/rosterEdits";
import { getStudentsForDay, setStudentsForDay } from "../../../../lib/storage/storage";
import { setStorageScope } from "../../../../lib/storage/storageScope";
import { gate, installFakeBackend, jsonResponse, textResponse } from "../../../../test/fakeBackend";
import { installLocalStorage } from "../../../../test/storage";
import type { Student } from "../../../../types/app";
import { useRosterData } from "./useRosterData";

const SESSION = "sess-1";
const EDITS = `/api/roster-edits?sessionId=${SESSION}`;
const student = (id: string): Student => ({
    id, service_name: "Splash 4", code: "1001", day: "Th", time: "09:00-09:30", location: "Pool A", schedule: "Morning",
    name: "Pat Fake", phone: "", instructor: "Coach Amy", level: "Splash 4", registered_level: "Splash 4", waitlist: false,
});
let backend: ReturnType<typeof installFakeBackend>;
const gets = () => backend.calls.filter((c) => c.method === "GET" && c.path === EDITS).length;

beforeEach(() => {
    vi.stubGlobal("crypto", webcrypto);
    backend = installFakeBackend();
    installLocalStorage();
    window.sessionStorage.clear();
    setStorageScope("roster-data-char");
    setStudentsForDay("Th", [student("a")], SESSION);
    backend.route(`GET /api/schematics/${SESSION}`, () => jsonResponse({ schematic: null }));
    backend.route(`GET ${EDITS}`, () => jsonResponse({ rosterEdits: [{ code: "1001", level: "Splash 5" }], studentEdits: [] }));
    vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("Rosters page (useRosterData)", () => {
    it("a signed-in load reads the saved edits with two identical GETs and shows the saved class level", async () => {
        const { result } = renderHook(() => useRosterData("Th", SESSION, false));
        await waitFor(() => expect(result.current.students[0].level).toBe("Splash 5"));
        expect(gets()).toBe(1); // F5: was 2 (class + swimmer edits deduplicated)
        expect(backend.fetchMock.mock.calls.find((c) => c[0] === EDITS)?.[1]).toEqual({ credentials: "include", headers: { "Content-Type": "application/json" }, body: undefined });
        expect(getStudentsForDay("Th", SESSION)[0].level).toBe("Splash 5");
    });

    it("a guest reads nothing", async () => {
        renderHook(() => useRosterData("Th", SESSION, true));
        await new Promise((r) => setTimeout(r, 30));
        expect(backend.calls).toEqual([]);
    });

    it("StrictMode: the roster-edits load runs once after the roster loads from storage (2 identical GETs)", async () => {
        const { result } = renderHook(() => useRosterData("Th", SESSION, false), { wrapper: StrictMode });
        await waitFor(() => expect(result.current.students[0].level).toBe("Splash 5"));
        expect(gets()).toBe(1); // F5: was 2 (class + swimmer edits deduplicated)
    });

    it("a failed read leaves the roster as it is (unhandled, nothing applied)", async () => {
        backend.route(`GET ${EDITS}`, () => textResponse("Offline", 503));
        const unhandled = vi.fn();
        process.on("unhandledRejection", unhandled);
        const { result } = renderHook(() => useRosterData("Th", SESSION, false));
        await new Promise((r) => setTimeout(r, 50));
        process.off("unhandledRejection", unhandled);
        expect(result.current.students[0].level).toBe("Splash 4");
    });

    it("a late answer after the session changed is not applied", async () => {
        const slow = gate<void>();
        backend.route(`GET ${EDITS}`, () =>
            slow.promise.then(() => jsonResponse({ rosterEdits: [{ code: "1001", level: "Splash 9" }], studentEdits: [] })));
        backend.route("GET /api/schematics/other", () => jsonResponse({ schematic: null }));
        backend.route("GET /api/roster-edits?sessionId=other", () => jsonResponse({ rosterEdits: [], studentEdits: [] }));
        const { result, rerender } = renderHook((p: { id: string }) => useRosterData("Th", p.id, false), { initialProps: { id: SESSION } });
        await waitFor(() => expect(gets()).toBeGreaterThan(0));
        rerender({ id: "other" });
        slow.release();
        await new Promise((r) => setTimeout(r, 30));
        expect(result.current.students.every((s) => s.level !== "Splash 9")).toBe(true);
        expect(getStudentsForDay("Th", SESSION)[0].level).toBe("Splash 4");
    });
});

describe("Print page (applySavedLevelEditsToStoredRoster)", () => {
    it("reads once and writes the cached roster; nothing for an empty cache; stops when no longer active", async () => {
        await applySavedLevelEditsToStoredRoster("Th", SESSION);
        expect(gets()).toBe(1);
        expect(getStudentsForDay("Th", SESSION)[0].level).toBe("Splash 5");
        await applySavedLevelEditsToStoredRoster("Fr", SESSION);
        expect(gets()).toBe(1);
        setStudentsForDay("Th", [student("a")], SESSION);
        await applySavedLevelEditsToStoredRoster("Th", SESSION, () => false);
        expect(getStudentsForDay("Th", SESSION)[0].level).toBe("Splash 4");
    });

    it("a failed read rejects with the server text", async () => {
        backend.route(`GET ${EDITS}`, () => textResponse("Offline", 503));
        await expect(applySavedLevelEditsToStoredRoster("Th", SESSION)).rejects.toThrow("Offline");
    });
});
