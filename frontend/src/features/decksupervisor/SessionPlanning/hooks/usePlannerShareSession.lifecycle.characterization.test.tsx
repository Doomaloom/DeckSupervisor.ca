// Characterization (F5 resource 7, part A): the room lifecycle of the shared planner as it is TODAY.
// Complements usePlannerShareSession.polling.characterization.test.tsx (cadence, failures, leave, close, the
// poll-after-mutation overwrite) with: enter/leave/rejoin, code change, stale completions of joins and
// mutations, account switch, equal-version ordering and what reaches the local planner store.
// Every behaviour marked KNOWN DEFECT (plan: Planner fixes) is wrong and pinned as it is; the fix commits flip them.
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { StrictMode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sweepOnIdentityChange } from "../../../../state/identityCleanup";
import type { PlannerDataset, PlannerShareSession } from "../../../../types/planner";
import { useSessionPlanningLogic } from "../SessionPlanning.logic";
import { usePlannerShareSession } from "./usePlannerShareSession";

type Pending = { url: string; init: RequestInit | undefined; resolve: (r: Response) => void; reject: (e: unknown) => void };
const calls: Pending[] = [];
const fetchMock = vi.fn((url: string, init?: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
        calls.push({ url, init, resolve, reject });
    })
);
const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const text = (body: string, status: number) => new Response(body, { status });

let store: Map<string, string>;
const writes: string[] = [];
const navigate = vi.fn();
const setDataset = vi.fn();
const setError = vi.fn();
const loadLocalDataset = vi.fn(() => null);

const dataset = (marker: string): PlannerDataset => ({
    sourceFileName: marker, importedAt: "2026-01-01T00:00:00.000Z", sessions: [], classes: [], participants: [], callRecords: {},
});
const klass = {
    classKey: "A", eventId: "E-A", sessionKey: "s", serviceName: "Fake Swim", dayOfWeek: "Mo", eventTime: "04:00 PM - 04:30 PM",
    facility: "Pool A", sessionSeason: "Spring", sessionYear: 2026, minimumCapacity: 2, maximumCapacity: 6, bookedCount: 0,
    waitlistCount: 0, participantIds: [], waitingParticipantIds: [], laneIndex: 0, planningStatus: "active",
    plannedMoveType: "", plannedMoveTime: "", plannedMoveTargetClassKey: "", barcodeCancelledAt: "",
};
const datasetWithClass = (marker: string, extra: Record<string, unknown> = {}) =>
    ({ ...dataset(marker), classes: [{ ...klass, ...extra }] }) as never;
const person = (id: string, name: string, host = false) =>
    ({ id, displayName: name, isHost: host, isGuest: !host, joinedAt: "t", lastSeenAt: "t" });
const shareSession = (overrides: Partial<PlannerShareSession> & { marker?: string; code?: string } = {}): PlannerShareSession => {
    const { marker = "v1", code = "ABC123", ...rest } = overrides;
    return {
        code, shareUrl: `https://example.test/planner?share=${code}`, hostParticipantId: "host-1",
        locationOverrides: { "Pool A": "Host Alias" }, callbackPhoneNumber: "555-0100", ccEmail: "cc@example.test",
        expiresAt: "2026-12-31T00:00:00.000Z",
        participants: [person("host-1", "Fake Host", true), person("guest-1", "Fake Guest")],
        dataset: dataset(marker), version: 1, ...rest,
    };
};

const location = (search: string) => ({ pathname: "/planner", search, hash: "", state: null, key: "k" }) as never;
function mount(search = "?share=abc123", wrapper?: ({ children }: { children: ReactNode }) => ReactNode) {
    return renderHook(({ s }: { s: string }) =>
        usePlannerShareSession({ location: location(s), navigate, dataset: dataset("local"), setDataset, setError, loadLocalDataset }),
        { initialProps: { s: search }, wrapper: wrapper as never });
}
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const respond = (index: number, response: Response) => act(async () => { calls[index].resolve(response); await vi.advanceTimersByTimeAsync(0); });
const pollsOf = (code: string) => calls.filter((c) => c.url.startsWith(`/api/planner-shares/${code}?`));
const markers = () => setDataset.mock.calls.map((c) => (c[0] as PlannerDataset | null)?.sourceFileName ?? null);

beforeEach(() => {
    vi.useFakeTimers();
    calls.length = 0;
    writes.length = 0;
    fetchMock.mockClear();
    store = new Map();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("sessionStorage", {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { writes.push(k); store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); },
    });
    [navigate, setDataset, setError, loadLocalDataset].forEach((fn) => fn.mockClear());
    vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

const member = (code = "ABC123", id = "guest-1") => store.set(`plannerShareParticipant:${code}`, id);

describe("request shape (pinned byte for byte; the fixes must not change it)", () => {
    it("poll: GET with credentials include and only the JSON content type, no method, no body, no signal", async () => {
        member();
        mount();
        await flush();
        expect(calls[0].url).toBe("/api/planner-shares/ABC123?participantId=guest-1");
        expect(calls[0].init).toEqual({ credentials: "include", headers: { "Content-Type": "application/json" }, body: undefined });
        expect(Object.keys(calls[0].init ?? {}).sort()).toEqual(["body", "credentials", "headers"]);
    });

    it("details save: POST /details with exactly these body keys", async () => {
        store.set("plannerShareParticipant:ABC123", "host-1");
        const { result } = mount();
        await flush();
        await respond(0, json({ session: shareSession() }));
        act(() => { void result.current.saveSharedDetails(); });
        expect(calls[1].url).toBe("/api/planner-shares/ABC123/details");
        expect(calls[1].init?.method).toBe("POST");
        expect(calls[1].init?.credentials).toBe("include");
        expect(calls[1].init?.headers).toEqual({ "Content-Type": "application/json" });
        expect(JSON.parse(calls[1].init?.body as string)).toEqual({
            participantId: "host-1", locationOverrides: {}, callbackPhoneNumber: "", ccEmail: "",
        });
    });
});

describe("enter, leave, rejoin", () => {
    it("leave then join again: the old interval is gone, one new poll loop runs with the new participant id", async () => {
        member();
        const { result, rerender } = mount();
        await flush();
        await respond(0, json({ session: shareSession() }));
        let leaving: Promise<void> = Promise.resolve();
        act(() => { leaving = result.current.leaveSharedPlannerSession(); });
        await act(async () => { calls[1].resolve(new Response(null, { status: 204 })); await leaving; });
        expect(vi.getTimerCount()).toBe(0);
        // the page removes ?share= (navigate is a mock here), so the user comes back through the link
        rerender({ s: "?share=abc123" });
        let joining: Promise<void> = Promise.resolve();
        act(() => { joining = result.current.joinSharedPlanner(); });
        await act(async () => { calls[2].resolve(json({ participantId: "guest-2", session: shareSession({ marker: "again" }) })); await joining; });
        await flush();
        expect(calls[3].url).toBe("/api/planner-shares/ABC123?participantId=guest-2");
        expect(vi.getTimerCount()).toBe(1);
        await tick(4000);
        expect(pollsOf("ABC123")).toHaveLength(3);
    });

    it("StrictMode: the participant id is loaded by an effect, so the first poll is sent once and one timer runs", async () => {
        member();
        mount("?share=abc123", ({ children }) => <StrictMode>{children}</StrictMode>);
        await flush();
        expect(pollsOf("ABC123")).toHaveLength(1);
        expect(vi.getTimerCount()).toBe(1);
    });
});

describe("code change", () => {
    it("another code: the old loop stops, a late answer of the old room is ignored, the new room is polled once on its own cadence", async () => {
        member("ABC123", "guest-1");
        member("XYZ789", "guest-7");
        const { result, rerender } = mount("?share=abc123");
        await flush();
        rerender({ s: "?share=xyz789" });
        await flush();
        expect(calls.map((c) => c.url)).toEqual([
            "/api/planner-shares/ABC123?participantId=guest-1",
            // the participant id state still belongs to the old code for one render: the new code is first
            // polled with the OLD participant id (see KNOWN DEFECT below), then with the stored one.
            "/api/planner-shares/XYZ789?participantId=guest-1",
            "/api/planner-shares/XYZ789?participantId=guest-7",
        ]);
        await respond(0, json({ session: shareSession({ marker: "old-room" }) }));
        expect(markers()).not.toContain("old-room");
        expect(vi.getTimerCount()).toBe(1);
        expect(result.current.shareCode).toBe("XYZ789");
    });

    // KNOWN DEFECT (plan: Planner fixes): the first poll of the new code carries the previous room's participant id.
    it("KNOWN DEFECT (plan: Planner fixes): the new code is polled with the previous code's participant id before its own is loaded", async () => {
        member("ABC123", "guest-1");
        member("XYZ789", "guest-7");
        const { rerender } = mount("?share=abc123");
        await flush();
        rerender({ s: "?share=xyz789" });
        await flush();
        expect(pollsOf("XYZ789").map((c) => c.url)).toContain("/api/planner-shares/XYZ789?participantId=guest-1");
    });

    it("the refusal of that mixed-up first poll is ignored (its loop was cancelled), so the new room's stored membership survives", async () => {
        member("ABC123", "guest-1");
        member("XYZ789", "guest-7");
        const { result, rerender } = mount("?share=abc123");
        await flush();
        rerender({ s: "?share=xyz789" });
        await flush();
        // call 1 is XYZ789 with guest-1 (not a member there): the server refuses it
        await respond(1, text("participant not found", 401));
        expect(result.current.shareParticipantId).toBe("guest-7");
        // the stale-id loop was cancelled when the id changed, so the refusal is ignored today
        expect(setError).not.toHaveBeenCalledWith("participant not found");
        expect(store.get("plannerShareParticipant:XYZ789")).toBe("guest-7");
    });

    // KNOWN DEFECT (plan: Planner fixes)
    it("KNOWN DEFECT (plan: Planner fixes): a join that completes after the code changed stores the old room's participant id as the new room's and shows the old room", async () => {
        const { result, rerender } = mount("?share=abc123");
        let joining: Promise<void> = Promise.resolve();
        act(() => { joining = result.current.joinSharedPlanner(); });
        rerender({ s: "?share=xyz789" });
        await act(async () => { calls[0].resolve(json({ participantId: "guest-2", session: shareSession({ marker: "abc-room" }) })); await joining; });
        expect(markers()).toContain("abc-room");
        expect(result.current.shareSession?.code).toBe("ABC123");
        expect(result.current.shareCode).toBe("XYZ789");
        // the participant id of ABC123 is now the id of the page showing XYZ789
        expect(result.current.shareParticipantId).toBe("guest-2");
        expect(store.get("plannerShareParticipant:ABC123")).toBe("guest-2");
    });
});

describe("stale completions after leaving", () => {
    // KNOWN DEFECT (plan: Planner fixes)
    it("KNOWN DEFECT (plan: Planner fixes): a details save that completes after leave puts the session back and replaces the restored local dataset with the shared one", async () => {
        store.set("plannerShareParticipant:ABC123", "host-1");
        const { result } = mount();
        await flush();
        await respond(0, json({ session: shareSession() }));
        let saving: Promise<void> = Promise.resolve();
        act(() => { saving = result.current.saveSharedDetails(); });
        let leaving: Promise<void> = Promise.resolve();
        act(() => { leaving = result.current.leaveSharedPlannerSession(); });
        await act(async () => { calls[2].resolve(new Response(null, { status: 204 })); await leaving; });
        expect(result.current.shareSession).toBeNull();
        expect(setDataset).toHaveBeenLastCalledWith(null);
        await act(async () => { calls[1].resolve(json({ session: shareSession({ marker: "late-save", version: 2 }) })); await saving; });
        expect(result.current.shareSession?.version).toBe(2);
        expect(setDataset).toHaveBeenLastCalledWith(dataset("late-save"));
        expect(setError).toHaveBeenLastCalledWith("");
    });

    // KNOWN DEFECT (plan: Planner fixes)
    it("KNOWN DEFECT (plan: Planner fixes): page level: a move saved before leaving completes after it; the shared dataset becomes the page dataset and the next local edit writes it into the LOCAL planner store", async () => {
        member();
        const wrapper = ({ children }: { children: ReactNode }) => (
            <MemoryRouter initialEntries={["/?share=abc123"]}>{children}</MemoryRouter>
        );
        const { result } = renderHook(() => useSessionPlanningLogic(), { wrapper });
        await flush();
        await respond(0, json({ session: shareSession({ dataset: datasetWithClass("SHARED-DATA") }) }));
        expect(result.current.dataset?.sourceFileName).toBe("SHARED-DATA");
        let moving: Promise<void> = Promise.resolve();
        act(() => { moving = result.current.setClassMove("A", { plannedMoveType: "new_time", plannedMoveTime: "6:00 PM" }); });
        let leaving: Promise<void> = Promise.resolve();
        act(() => { leaving = result.current.leaveSharedPlannerSession(); });
        await act(async () => { calls[2].resolve(new Response(null, { status: 204 })); await leaving; });
        expect(result.current.shareCode).toBe("");
        expect(result.current.dataset).toBeNull();
        expect(writes.filter((k) => k.endsWith("sessionPlannerDataset"))).toEqual([]);
        await act(async () => {
            calls[1].resolve(json({ session: shareSession({ dataset: datasetWithClass("SHARED-DATA", { plannedMoveType: "new_time", plannedMoveTime: "6:00 PM" }), version: 2 }) }));
            await moving;
        });
        // the late answer put the shared dataset into the local view ...
        expect(result.current.dataset?.sourceFileName).toBe("SHARED-DATA");
        // ... and the next local edit persists it in the local planner store
        await act(async () => { await result.current.setClassStatus("A", "pending_cancellation" as never); });
        const stored = [...store.entries()].find(([k]) => k.endsWith("sessionPlannerDataset"));
        expect(stored?.[1]).toContain("SHARED-DATA");
    });
});

describe("account switch", () => {
    // KNOWN DEFECT (plan: Planner fixes)
    it("KNOWN DEFECT (plan: Planner fixes): an identity change (registry sweep) leaves the room, its participant id, the session and the poll loop in place", async () => {
        member();
        const { result } = mount();
        await flush();
        await respond(0, json({ session: shareSession({ marker: "account-a" }) }));
        sweepOnIdentityChange();
        await flush();
        expect(result.current.shareSession?.dataset.sourceFileName).toBe("account-a");
        expect(result.current.shareParticipantId).toBe("guest-1");
        expect(store.get("plannerShareParticipant:ABC123")).toBe("guest-1");
        await tick(4000);
        expect(pollsOf("ABC123")).toHaveLength(2);
        // the next poll goes out with account A's participant id
        expect(calls[1].url).toBe("/api/planner-shares/ABC123?participantId=guest-1");
    });
});

describe("version and ordering of poll answers", () => {
    // KNOWN DEFECT (plan: Planner fixes)
    it("KNOWN DEFECT (plan: Planner fixes): two overlapping polls at the SAME version: the older request answering last puts the older participant list back", async () => {
        member();
        const { result } = mount();
        await flush();
        await tick(4000); // second poll while the first is still open
        const newer = shareSession({ version: 5, participants: [person("host-1", "Fake Host", true), person("guest-1", "Fake Guest"), person("guest-2", "Joined Later")] });
        const older = shareSession({ version: 5, participants: [person("host-1", "Fake Host", true), person("guest-1", "Fake Guest")] });
        await respond(1, json({ session: newer }));
        expect(result.current.shareSession?.participants).toHaveLength(3);
        await respond(0, json({ session: older }));
        expect(result.current.shareSession?.participants).toHaveLength(2);
    });

    // KNOWN DEFECT (plan: Planner fixes)
    it("KNOWN DEFECT (plan: Planner fixes): the version is not kept per room: a new room starting at 1 is applied after a room at 9 only because nothing is compared at all", async () => {
        member("ABC123", "guest-1");
        member("XYZ789", "guest-7");
        const { result, rerender } = mount("?share=abc123");
        await flush();
        await respond(0, json({ session: shareSession({ version: 9 }) }));
        rerender({ s: "?share=xyz789" });
        await flush();
        await respond(2, json({ session: shareSession({ code: "XYZ789", marker: "new-room", version: 1 }) }));
        expect(result.current.shareSession?.version).toBe(1);
        expect(markers().at(-1)).toBe("new-room");
    });

    it("a successful answer clears the error left by an earlier failure of the same hook (initial snapshot and higher version)", async () => {
        member();
        const { result } = mount();
        await flush();
        await respond(0, json({ session: shareSession({ version: 1 }) }));
        await tick(4000);
        await respond(1, json({ session: shareSession({ version: 2, marker: "higher" }) }));
        expect(result.current.shareSession?.version).toBe(2);
        expect(setError).toHaveBeenLastCalledWith("");
        expect(markers()).toEqual(["v1", "higher"]);
    });
});

describe("what reaches the local planner store", () => {
    it("polling, joining and leaving write only the share preference keys and the participant id, never the planner dataset", async () => {
        const { result } = mount("?share=abc123");
        let joining: Promise<void> = Promise.resolve();
        act(() => { joining = result.current.joinSharedPlanner(); });
        await act(async () => { calls[0].resolve(json({ participantId: "guest-2", session: shareSession({ marker: "SHARED-DATA" }) })); await joining; });
        await flush();
        await respond(1, json({ session: shareSession({ marker: "SHARED-DATA" }) }));
        await tick(4000);
        await respond(2, json({ session: shareSession({ marker: "SHARED-DATA" }) }));
        expect(writes.some((k) => k.endsWith("sessionPlannerDataset"))).toBe(false);
        expect([...store.values()].some((v) => v.includes("SHARED-DATA"))).toBe(false);
        const allowed = new Set([
            "plannerShareLocationOverrides", "plannerShareDisplayName", "plannerShareParticipant:ABC123",
            "plannerSharePhoneNumber", "plannerShareCcEmail",
        ]);
        expect(writes.filter((k) => !allowed.has(k))).toEqual([]);
    });
});
