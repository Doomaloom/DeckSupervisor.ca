// Characterization tests: pin CURRENT custom-roster requests, optimistic saves, failure notice and late load responses.
// The real customRostersApi runs against a mocked global fetch (useCustomRosters.test.ts mocks the api module).
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getCustomRosterDayKey, getCustomRostersForDay, setCustomRostersForDay } from "../../../../lib/storage/storage";
import { setStorageScope } from "../../../../lib/storage/storageScope";
import { installLocalStorage } from "../../../../test/storage";
import type { CustomRoster, Student } from "../../../../types/app";
import { useCustomRosters } from "./useCustomRosters";

const auth = vi.hoisted(() => ({ user: { id: "user-1" } as { id: string } | null }));
vi.mock("../../../../app/providers/AuthContext", () => ({ useAuth: () => ({ user: auth.user }) }));
const notices = vi.hoisted(() => ({ show: vi.fn() }));
vi.mock("../../../../lib/browser/appNotice", () => ({ showAppNotice: notices.show }));

type Pending = { url: string; init: RequestInit | undefined; resolve: (r: Response) => void; reject: (e: unknown) => void };
const calls: Pending[] = [];
const fetchMock = vi.fn((url: string, init?: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
        calls.push({ url, init, resolve, reject });
    })
);
const settle = (index: number, response: Response) => act(async () => { calls[index].resolve(response); await new Promise((r) => setTimeout(r, 0)); });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const sent = (n: number) => waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(n));

const SESSION = "sess-1";
const students: Student[] = [
    { id: "s1", name: "Pat Fake", service_name: "Splash 1", code: "1001", day: "Th", time: "09:00", location: "A", schedule: "", phone: "555-0101", instructor: "Coach Amy", level: "Splash 1", waitlist: false },
    { id: "s2", name: "Sam Sample", service_name: "Splash 1", code: "1001", day: "Th", time: "09:00", location: "A", schedule: "", phone: "555-0102", instructor: "Coach Amy", level: "Splash 1", waitlist: false },
];
const rosterOne: CustomRoster = { id: "r1", serviceName: "Splash 2", instructor: "Coach Amy", sourceCodes: ["1001"], studentIds: ["s1", "gone", "s2"], createdAt: "2026-10-01T00:00:00Z" };
const rosterTwo: CustomRoster = { id: "r2", serviceName: "Splash 3", sourceCodes: ["1001"], studentIds: ["s2"], createdAt: "2026-10-02T00:00:00Z" };
const key = getCustomRosterDayKey("Th", SESSION);

beforeEach(() => {
    installLocalStorage();
    window.sessionStorage.clear(); // rosters are cached in session storage (lib/storage/browserStorage)
    setStorageScope("custom-rosters-char");
    auth.user = { id: "user-1" };
    calls.length = 0;
    fetchMock.mockClear();
    notices.show.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("loading", () => {
    it("signed in: POST /api/custom-rosters/resolve {sessionId, day, students:[{id,name}]} only (no phone or other fields), then caches the answer under <day>::<session>", async () => {
        const { result } = renderHook(() => useCustomRosters("Th", students, SESSION));
        await sent(1);
        expect(calls[0].url).toBe("/api/custom-rosters/resolve");
        expect(calls[0].init?.method).toBe("POST");
        expect(calls[0].init?.credentials).toBe("include");
        expect(calls[0].init?.headers).toEqual({ "Content-Type": "application/json" });
        expect(calls[0].init?.body).toBe('{"sessionId":"sess-1","day":"Th","students":[{"id":"s1","name":"Pat Fake"},{"id":"s2","name":"Sam Sample"}]}');
        await settle(0, json({ rosters: [rosterTwo] }));
        expect(result.current.customRosters).toEqual([rosterTwo]);
        expect(getCustomRostersForDay(key)).toEqual([rosterTwo]);
    });

    it("a failed load falls back to the cached rosters and only logs; the server's answer text is not shown", async () => {
        setCustomRostersForDay(key, [rosterOne]);
        const { result } = renderHook(() => useCustomRosters("Th", students, SESSION));
        await sent(1);
        await settle(0, new Response("boom", { status: 500 }));
        await waitFor(() => expect(result.current.customRosters).toEqual([rosterOne]));
        expect(console.error).toHaveBeenCalledWith("Failed to sync custom rosters", expect.any(Error));
        expect(notices.show).not.toHaveBeenCalled();
    });

    it("guests (and a missing session) read only local storage and send nothing", async () => {
        auth.user = null;
        setCustomRostersForDay("Th", [rosterOne]);
        const { result } = renderHook(() => useCustomRosters("Th", students, SESSION));
        await waitFor(() => expect(result.current.customRosters).toEqual([rosterOne]));
        expect(calls).toHaveLength(0);
    });

    it("no selected day clears the list without a request", async () => {
        renderHook(() => useCustomRosters("", students, SESSION));
        await new Promise((r) => setTimeout(r, 20));
        expect(calls).toHaveLength(0);
    });

    it("a load that resolves after the students changed is ignored; the newer load wins (in either arrival order)", async () => {
        const { result, rerender } = renderHook(({ list }) => useCustomRosters("Th", list, SESSION), { initialProps: { list: students } });
        await sent(1);
        rerender({ list: [students[0]] });
        await sent(2);
        await settle(1, json({ rosters: [rosterTwo] }));
        await settle(0, json({ rosters: [rosterOne] }));
        expect(result.current.customRosters).toEqual([rosterTwo]);
        expect(getCustomRostersForDay(key)).toEqual([rosterTwo]);
    });

    it("a load that resolves after unmount writes nothing", async () => {
        const { unmount } = renderHook(() => useCustomRosters("Th", students, SESSION));
        await sent(1);
        unmount();
        await settle(0, json({ rosters: [rosterOne] }));
        expect(getCustomRostersForDay(key)).toEqual([]);
    });

    // characterization: current behaviour, see report
    it("a slow load that resolves AFTER the user saved a roster overwrites the newer saved list on screen and in the cache", async () => {
        const { result } = renderHook(() => useCustomRosters("Th", students, SESSION));
        await sent(1);
        await act(async () => { void result.current.saveCustomRosters([rosterOne]); });
        await sent(2);
        expect(result.current.customRosters).toEqual([rosterOne]);
        await settle(0, json({ rosters: [] }));
        expect(result.current.customRosters).toEqual([]);
        expect(getCustomRostersForDay(key)).toEqual([]);
    });
});

describe("saving", () => {
    async function loaded() {
        const view = renderHook(() => useCustomRosters("Th", students, SESSION));
        await sent(1);
        await settle(0, json({ rosters: [] }));
        calls.length = 0;
        return view;
    }

    it("is optimistic and local first: state and cache change before any response", async () => {
        const { result } = await loaded();
        await act(async () => { void result.current.saveCustomRosters([rosterOne]); });
        expect(result.current.customRosters).toEqual([rosterOne]);
        expect(getCustomRostersForDay(key)).toEqual([rosterOne]);
    });

    it("each roster is POSTed to /api/custom-rosters with names (not ids) in the roster's order, unknown ids dropped, missing instructor as \"\"", async () => {
        const { result } = await loaded();
        await act(async () => { void result.current.saveCustomRosters([rosterOne, rosterTwo]); });
        await sent(2);
        expect(calls).toHaveLength(2);
        expect(calls.map((c) => c.url)).toEqual(["/api/custom-rosters", "/api/custom-rosters"]);
        expect(calls[0].init?.method).toBe("POST");
        expect(calls[0].init?.body).toBe(
            '{"sessionId":"sess-1","day":"Th","roster":{"id":"r1","serviceName":"Splash 2","instructor":"Coach Amy","sourceCodes":["1001"],"studentNames":["Pat Fake","Sam Sample"],"createdAt":"2026-10-01T00:00:00Z"}}',
        );
        expect(JSON.parse(String(calls[1].init?.body)).roster).toEqual({
            id: "r2", serviceName: "Splash 3", instructor: "", sourceCodes: ["1001"], studentNames: ["Sam Sample"], createdAt: "2026-10-02T00:00:00Z",
        });
    });

    // characterization: current behaviour, see report
    it("every save re-sends EVERY roster, changed or not, all at once with no ordering between requests", async () => {
        const { result } = await loaded();
        await act(async () => { void result.current.saveCustomRosters([rosterOne, rosterTwo]); });
        await sent(2);
        calls.length = 0;
        await act(async () => { void result.current.saveCustomRosters([rosterOne, { ...rosterTwo, serviceName: "Splash 4" }]); });
        await sent(2);
        expect(calls.map((c) => JSON.parse(String(c.init?.body)).roster.id)).toEqual(["r1", "r2"]);
    });

    it("a removed roster is DELETE /api/custom-rosters/<id>?sessionId=<id> with no body, sent before the POSTs of the others", async () => {
        const { result } = await loaded();
        await act(async () => { void result.current.saveCustomRosters([rosterOne, rosterTwo]); });
        await sent(2);
        calls.length = 0;
        await act(async () => { void result.current.saveCustomRosters([rosterTwo]); });
        await sent(2);
        expect(calls[0].url).toBe("/api/custom-rosters/r1?sessionId=sess-1");
        expect(calls[0].init?.method).toBe("DELETE");
        expect(calls[0].init?.body).toBeUndefined();
        expect(calls[0].init?.credentials).toBe("include");
        expect(calls[1].init?.method).toBe("POST");
    });

    it("a failed save shows one notice, logs, and does NOT roll back the screen or the cache", async () => {
        const { result } = await loaded();
        let done!: Promise<void>;
        await act(async () => { done = result.current.saveCustomRosters([rosterOne]); });
        await sent(1);
        await act(async () => { calls[0].resolve(new Response("db down", { status: 500 })); await done; });
        expect(notices.show).toHaveBeenCalledTimes(1);
        expect(notices.show).toHaveBeenCalledWith("Your custom roster was not saved. Check your connection and try again.", "error");
        expect(console.error).toHaveBeenCalledWith("Failed to save custom rosters", expect.any(Error));
        expect((vi.mocked(console.error).mock.calls[0][1] as Error).message).toBe("db down");
        expect(result.current.customRosters).toEqual([rosterOne]);
        expect(getCustomRostersForDay(key)).toEqual([rosterOne]);
    });

    it("an empty failure body reads 'Failed to save custom roster'; a failed delete reads 'Failed to delete custom roster'", async () => {
        const { result } = await loaded();
        let done!: Promise<void>;
        await act(async () => { done = result.current.saveCustomRosters([rosterOne]); });
        await sent(1);
        await act(async () => { calls[0].resolve(new Response("", { status: 403 })); await done; });
        expect((vi.mocked(console.error).mock.calls[0][1] as Error).message).toBe("Failed to save custom roster");
        calls.length = 0;
        await act(async () => { done = result.current.saveCustomRosters([]); });
        await sent(1);
        await act(async () => { calls[0].resolve(new Response("", { status: 403 })); await done; });
        expect((vi.mocked(console.error).mock.calls[1][1] as Error).message).toBe("Failed to delete custom roster");
    });

    // characterization: current behaviour, see report
    it("when one request of the batch fails, the notice appears at once, the others are not cancelled, and there is no retry", async () => {
        const { result } = await loaded();
        let done!: Promise<void>;
        await act(async () => { done = result.current.saveCustomRosters([rosterOne, rosterTwo]); });
        await sent(2);
        await act(async () => { calls[0].resolve(new Response("", { status: 500 })); await done; });
        expect(notices.show).toHaveBeenCalledTimes(1);
        await settle(1, new Response(null, { status: 204 }));
        await new Promise((r) => setTimeout(r, 30));
        expect(calls).toHaveLength(2);
    });

    it("guests save to local storage only; the PDF-dirty callback gets the changed instructors, trimmed", async () => {
        auth.user = null;
        const dirty = vi.fn();
        const { result } = renderHook(() => useCustomRosters("Th", students, SESSION, dirty));
        await act(async () => { await result.current.saveCustomRosters([{ ...rosterOne, instructor: " Coach Amy " }]); });
        expect(calls).toHaveLength(0);
        expect(getCustomRostersForDay("Th")).toEqual([{ ...rosterOne, instructor: " Coach Amy " }]);
        expect(dirty).toHaveBeenCalledWith(["Coach Amy"]);
    });

    it("updateCustomRosterLevel renames the roster's service name and saves the whole list", async () => {
        const { result } = await loaded();
        await act(async () => { void result.current.saveCustomRosters([rosterOne, rosterTwo]); });
        await sent(2);
        calls.length = 0;
        await act(async () => { result.current.updateCustomRosterLevel("r2", "Splash 5"); });
        await sent(2);
        expect(calls.map((c) => JSON.parse(String(c.init?.body)).roster.serviceName)).toEqual(["Splash 2", "Splash 5"]);
    });
});
