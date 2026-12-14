// Characterization tests: pin CURRENT share-session polling, membership and mutation-ordering behaviour.
// The real serverApi runs against a mocked global fetch, so status codes and bodies are exercised end to end.
// The existing usePlannerShareSession.characterization.test.tsx pins storage keys only.
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
const setItemSpy = vi.fn();
const removeItemSpy = vi.fn();
const navigate = vi.fn();
const setDataset = vi.fn();
const setError = vi.fn();
const loadLocalDataset = vi.fn(() => null);

const dataset = (marker: string): PlannerDataset => ({
    sourceFileName: marker, importedAt: "2026-01-01T00:00:00.000Z", sessions: [], classes: [], participants: [], callRecords: {},
});
const shareSession = (overrides: Partial<PlannerShareSession> & { marker?: string } = {}): PlannerShareSession => {
    const { marker = "v1", ...rest } = overrides;
    return {
        code: "ABC123", shareUrl: "https://example.test/planner?share=ABC123", hostParticipantId: "host-1",
        locationOverrides: { "Pool A": "Host Alias" }, callbackPhoneNumber: "555-0100", ccEmail: "cc@example.test",
        expiresAt: "2026-12-31T00:00:00.000Z",
        participants: [
            { id: "host-1", displayName: "Fake Host", isHost: true, isGuest: false, joinedAt: "t", lastSeenAt: "t" },
            { id: "guest-1", displayName: "Fake Guest", isHost: false, isGuest: true, joinedAt: "t", lastSeenAt: "t" },
        ],
        dataset: dataset(marker), version: 1, ...rest,
    };
};

function mount(search = "?share=abc123") {
    return renderHook(() =>
        usePlannerShareSession({
            location: { pathname: "/planner", search, hash: "", state: null, key: "k" } as never,
            navigate, dataset: dataset("local"), setDataset, setError, loadLocalDataset,
        })
    );
}
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const respond = (index: number, response: Response) => act(async () => { calls[index].resolve(response); await vi.advanceTimersByTimeAsync(0); });
const reject = (index: number, error: unknown) => act(async () => { calls[index].reject(error); await vi.advanceTimersByTimeAsync(0); });
const pollCalls = () => calls.filter((c) => c.url.startsWith("/api/planner-shares/ABC123?"));
const lastDatasetMarker = () => (setDataset.mock.calls.at(-1)?.[0] as PlannerDataset | undefined)?.sourceFileName;

beforeEach(() => {
    vi.useFakeTimers();
    calls.length = 0;
    fetchMock.mockClear();
    store = new Map();
    setItemSpy.mockClear();
    removeItemSpy.mockClear();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("sessionStorage", {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { setItemSpy(k, v); store.set(k, v); },
        removeItem: (k: string) => { removeItemSpy(k); store.delete(k); },
    });
    [navigate, setDataset, setError, loadLocalDataset].forEach((fn) => fn.mockClear());
    vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

const joinedMember = () => store.set("plannerShareParticipant:ABC123", "guest-1");

describe("polling cadence", () => {
    it("polls GET /api/planner-shares/<CODE>?participantId=<id> once on mount, then every 4000 ms (no heartbeat call)", async () => {
        joinedMember();
        mount();
        await flush();
        expect(pollCalls()).toHaveLength(1);
        expect(calls[0].url).toBe("/api/planner-shares/ABC123?participantId=guest-1");
        expect(calls[0].init?.method).toBeUndefined();
        expect(calls[0].init?.credentials).toBe("include");
        await respond(0, json({ session: shareSession({ version: 1 }) }));
        await tick(3999);
        expect(pollCalls()).toHaveLength(1);
        await tick(1);
        expect(pollCalls()).toHaveLength(2);
        await respond(1, json({ session: shareSession({ version: 1 }) }));
        await tick(4000);
        expect(pollCalls()).toHaveLength(3);
        await respond(2, json({ session: shareSession({ version: 1 }) }));
        await tick(4000);
        expect(pollCalls()).toHaveLength(4);
        expect(calls.every((c) => !c.url.includes("heartbeat"))).toBe(true);
    });

    it("does not poll without a share code in the URL, or without a stored participant id", async () => {
        mount("");
        await flush();
        await tick(20000);
        expect(fetchMock).not.toHaveBeenCalled();
        mount("?share=abc123");
        await flush();
        await tick(20000);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    // Row 2 fix (revised plan line 156): single active poll on the 4000 ms cadence
    it("single active poll guard: skips ticks while a poll is in flight and resumes on the 4000 ms cadence once it settles", async () => {
        joinedMember();
        mount();
        await flush();
        await tick(4000);
        await tick(4000);
        expect(pollCalls()).toHaveLength(1);
        expect(setDataset).not.toHaveBeenCalled();
        await respond(0, json({ session: shareSession({ marker: "first" }) }));
        expect(lastDatasetMarker()).toBe("first");
        await tick(4000);
        expect(pollCalls()).toHaveLength(2);
    });
});

describe("what a successful poll applies", () => {
    it("a guest takes dataset, location overrides, callback phone and cc email from the session, clears the error, and gets the host notice", async () => {
        joinedMember();
        const { result } = mount();
        await flush();
        await respond(0, json({ session: shareSession({ marker: "polled" }) }));
        expect(setDataset).toHaveBeenLastCalledWith(dataset("polled"));
        expect(setError).toHaveBeenLastCalledWith("");
        expect(result.current.shareSession?.code).toBe("ABC123");
        expect(result.current.isSharedMode).toBe(true);
        expect(result.current.isShareHost).toBe(false);
        expect(result.current.shareLocationOverrides).toEqual({ "Pool A": "Host Alias" });
        expect(result.current.sharePhoneNumber).toBe("555-0100");
        expect(result.current.shareCcEmail).toBe("cc@example.test");
        expect(result.current.shareNotice).toBe("Fake Host is hosting this shared planner.");
    });

    it("the host keeps their own overrides, phone and cc email (only the dataset and session are applied)", async () => {
        store.set("plannerShareParticipant:ABC123", "host-1");
        store.set("plannerSharePhoneNumber", "555-0111");
        const { result } = mount();
        await flush();
        await respond(0, json({ session: shareSession() }));
        expect(result.current.isShareHost).toBe(true);
        expect(result.current.sharePhoneNumber).toBe("555-0111");
        expect(result.current.shareLocationOverrides).toEqual({});
        expect(result.current.shareNotice).toBe("You are hosting this shared planner.");
        expect(lastDatasetMarker()).toBe("v1");
    });

    // Row 3 fix (revised plan line 157): discard lower-version poll snapshots within the current room generation
    it("lower-version poll response is discarded: an older version never replaces a newer one", async () => {
        joinedMember();
        const { result } = mount();
        await flush();
        await respond(0, json({ session: shareSession({ marker: "newer", version: 7 }) }));
        await tick(4000);
        await respond(1, json({ session: shareSession({ marker: "older", version: 3 }) }));
        expect(setDataset.mock.calls.map((c) => (c[0] as PlannerDataset).sourceFileName)).toEqual(["newer"]);
        expect(result.current.shareSession?.version).toBe(7);
    });

    // Row 3 fix (revised plan line 157): a lower-version poll after a confirmed mutation is also discarded
    it("a poll started after a mutation that returns a lower version than the mutation applied is discarded", async () => {
        store.set("plannerShareParticipant:ABC123", "host-1");
        const { result } = mount();
        await flush();
        await respond(0, json({ session: shareSession({ marker: "v1", version: 1 }) }));
        let saving: Promise<void> = Promise.resolve();
        act(() => { saving = result.current.saveSharedDetails(); });
        await act(async () => { calls[1].resolve(json({ session: shareSession({ marker: "v3-saved", version: 3 }) })); await saving; });
        await tick(4000);
        await respond(2, json({ session: shareSession({ marker: "stale-v2", version: 2 }) }));
        expect(lastDatasetMarker()).toBe("v3-saved");
        expect(result.current.shareSession?.version).toBe(3);
    });
});

describe("poll failures (membership removal vs transient reconnecting backoff)", () => {
    it.each([
        [401, "unauthorized", "unauthorized"],
        [403, "forbidden", "forbidden"],
        [404, "planner share not found", "planner share not found"],
    ])("status %i: membership is dropped (session cleared, stored participant removed, id cleared), the body text becomes the error, polling stops", async (status, body, expectedError) => {
        joinedMember();
        const { result } = mount();
        await flush();
        await respond(0, text(body, status));
        expect(result.current.shareSession).toBeNull();
        expect(result.current.shareParticipantId).toBe("");
        expect(result.current.isSharedMode).toBe(false);
        expect(store.has("plannerShareParticipant:ABC123")).toBe(false);
        expect(removeItemSpy).toHaveBeenCalledWith("plannerShareParticipant:ABC123");
        expect(setError).toHaveBeenLastCalledWith(expectedError);
        expect(setDataset).not.toHaveBeenCalled();
        await tick(20000);
        expect(pollCalls()).toHaveLength(1);
        expect(vi.getTimerCount()).toBe(0);
    });

    // Row 6 fix (revised plan line 160): transient HTTP statuses keep membership, show reconnecting, and back off
    it.each([
        [429, "slow down"],
        [500, "boom"],
        [502, "bad gateway"],
        [503, ""],
    ])("status %i: keeps membership, surfaces reconnecting, and retries with bounded exponential backoff", async (status, body) => {
        joinedMember();
        const { result } = mount();
        await flush();
        await respond(0, text(body, status));
        expect(result.current.shareParticipantId).toBe("guest-1");
        expect(store.get("plannerShareParticipant:ABC123")).toBe("guest-1");
        expect(removeItemSpy).not.toHaveBeenCalled();
        expect(result.current.isReconnecting).toBe(true);
        expect(setError).toHaveBeenLastCalledWith(expect.stringMatching(/reconnecting/i));

        // 1st backoff: 8000 ms (does not retry at 4000 ms)
        await tick(7999);
        expect(pollCalls()).toHaveLength(1);
        await tick(1);
        expect(pollCalls()).toHaveLength(2);
        await respond(1, text(body, status));

        // 2nd backoff: 16000 ms
        await tick(15999);
        expect(pollCalls()).toHaveLength(2);
        await tick(1);
        expect(pollCalls()).toHaveLength(3);
        await respond(2, text(body, status));

        // 3rd and 4th backoffs are bounded at 32000 ms
        await tick(31999);
        expect(pollCalls()).toHaveLength(3);
        await tick(1);
        expect(pollCalls()).toHaveLength(4);
        await respond(3, text(body, status));
        await tick(31999);
        expect(pollCalls()).toHaveLength(4);
        await tick(1);
        expect(pollCalls()).toHaveLength(5);

        // Recovery resets cadence back to 4000 ms and clears error
        await respond(4, json({ session: shareSession({ marker: "recovered" }) }));
        expect(result.current.isReconnecting).toBe(false);
        expect(setError).toHaveBeenLastCalledWith("");
        expect(lastDatasetMarker()).toBe("recovered");
        await tick(4000);
        expect(pollCalls()).toHaveLength(6);
    });

    // Row 6 fix (revised plan line 160): network error (fetch rejects) keeps membership, shows reconnecting, and retries
    it("a network error (fetch rejects) keeps membership, surfaces reconnecting, and retries with backoff", async () => {
        joinedMember();
        const { result } = mount();
        await flush();
        await reject(0, new TypeError("Failed to fetch"));
        expect(result.current.shareParticipantId).toBe("guest-1");
        expect(store.get("plannerShareParticipant:ABC123")).toBe("guest-1");
        expect(removeItemSpy).not.toHaveBeenCalled();
        expect(result.current.isReconnecting).toBe(true);
        expect(setError).toHaveBeenLastCalledWith(expect.stringMatching(/reconnecting/i));
        await tick(8000);
        expect(pollCalls()).toHaveLength(2);
    });

    // characterization: current behaviour, see report
    it("a non-Error rejection uses the generic message and still drops membership", async () => {
        joinedMember();
        const { result } = mount();
        await flush();
        await reject(0, "weird");
        expect(setError).toHaveBeenLastCalledWith("Failed to load shared planner.");
        expect(result.current.shareParticipantId).toBe("");
    });

    // Row 6 fix (revised plan line 160): transient failure on a later poll preserves session, dataset, and membership
    it("a transient failure on a later poll keeps membership and last valid dataset, shows reconnecting, retries, and resets to 4000 ms on recovery", async () => {
        joinedMember();
        const { result } = mount();
        await flush();
        await respond(0, json({ session: shareSession({ marker: "last-good", version: 2 }) }));
        expect(result.current.isSharedMode).toBe(true);
        await tick(4000);
        await respond(1, text("temporary", 503));
        expect(result.current.isSharedMode).toBe(true);
        expect(result.current.shareParticipantId).toBe("guest-1");
        expect(result.current.shareSession?.version).toBe(2);
        expect(lastDatasetMarker()).toBe("last-good");
        expect(result.current.shareNotice).toMatch(/reconnecting/i);
        expect(setError).toHaveBeenLastCalledWith(expect.stringMatching(/reconnecting/i));

        await tick(8000);
        expect(pollCalls()).toHaveLength(3);
        await respond(2, json({ session: shareSession({ marker: "recovered", version: 3 }) }));
        expect(result.current.isReconnecting).toBe(false);
        expect(setError).toHaveBeenLastCalledWith("");
        expect(lastDatasetMarker()).toBe("recovered");
        await tick(4000);
        expect(pollCalls()).toHaveLength(4);
    });

    // Row 6/7 fix (revised plan lines 160-161): a forbidden (403) edit does not drop membership
    it("a 403 failure during an edit keeps membership and continues polling", async () => {
        store.set("plannerShareParticipant:ABC123", "host-1");
        const { result } = mount();
        await flush();
        await respond(0, json({ session: shareSession({ marker: "v1" }) }));
        let saving: Promise<void> = Promise.resolve();
        act(() => { saving = result.current.saveSharedDetails(); });
        await act(async () => { calls[1].resolve(text("forbidden", 403)); await saving; });
        expect(setError).toHaveBeenLastCalledWith("forbidden");
        expect(result.current.shareParticipantId).toBe("host-1");
        expect(result.current.isSharedMode).toBe(true);
        expect(store.get("plannerShareParticipant:ABC123")).toBe("host-1");
        await tick(4000);
        expect(pollCalls()).toHaveLength(2);
    });

    // characterization: current behaviour, see report
    it("a 200 response with no session also drops membership (the TypeError message is reported)", async () => {
        joinedMember();
        const { result } = mount();
        await flush();
        await respond(0, json({}));
        expect(result.current.shareParticipantId).toBe("");
        expect(setError).toHaveBeenLastCalledWith(expect.stringMatching(/dataset|undefined/));
    });
});

describe("links to a missing room", () => {
    it("with no stored participant nothing is fetched and the page stays outside shared mode", async () => {
        const { result } = mount("?share=zzz999");
        await flush();
        expect(fetchMock).not.toHaveBeenCalled();
        expect(result.current.shareCode).toBe("ZZZ999");
        expect(result.current.isSharedMode).toBe(false);
        expect(result.current.shareSession).toBeNull();
    });

    it("joining a room that does not exist reports the server text, stores nothing, and clears the busy flag", async () => {
        const { result } = mount("?share=zzz999");
        let joining: Promise<void> = Promise.resolve();
        act(() => { joining = result.current.joinSharedPlanner(); });
        expect(result.current.isSharingBusy).toBe(true);
        expect(calls[0].url).toBe("/api/planner-shares/ZZZ999/join");
        expect(calls[0].init?.method).toBe("POST");
        expect(JSON.parse(calls[0].init?.body as string)).toEqual({ displayName: "Guest" });
        await act(async () => { calls[0].resolve(text("planner share not found", 404)); await joining; });
        expect(setError).toHaveBeenLastCalledWith("planner share not found");
        expect(result.current.isSharingBusy).toBe(false);
        expect(result.current.shareParticipantId).toBe("");
        expect(store.has("plannerShareParticipant:ZZZ999")).toBe(false);
        expect(vi.getTimerCount()).toBe(0);
    });

    it("a stored participant for a room that has gone: the first poll fails, the stored id is removed, the error is shown", async () => {
        store.set("plannerShareParticipant:GONE01", "guest-9");
        const { result } = mount("?share=gone01");
        await flush();
        expect(calls[0].url).toBe("/api/planner-shares/GONE01?participantId=guest-9");
        await respond(0, text("planner share not found", 404));
        expect(result.current.shareParticipantId).toBe("");
        expect(store.has("plannerShareParticipant:GONE01")).toBe(false);
        expect(setError).toHaveBeenLastCalledWith("planner share not found");
    });
});

describe("join, leave and close", () => {
    it("join success: stores the participant, applies the session, starts polling with the new id", async () => {
        const { result } = mount();
        let joining: Promise<void> = Promise.resolve();
        act(() => { joining = result.current.joinSharedPlanner(); });
        await act(async () => { calls[0].resolve(json({ participantId: "guest-2", session: shareSession({ marker: "joined" }) })); await joining; });
        expect(store.get("plannerShareParticipant:ABC123")).toBe("guest-2");
        expect(lastDatasetMarker()).toBe("joined");
        expect(result.current.isSharedMode).toBe(true);
        await flush();
        expect(calls[1].url).toBe("/api/planner-shares/ABC123?participantId=guest-2");
    });

    it("leave: POSTs {participantId}, then clears membership, storage, notice, the share query param and restores the local dataset", async () => {
        joinedMember();
        const { result } = mount("?share=abc123&popout=1");
        await flush();
        await respond(0, json({ session: shareSession() }));
        let leaving: Promise<void> = Promise.resolve();
        act(() => { leaving = result.current.leaveSharedPlannerSession(); });
        expect(calls[1].url).toBe("/api/planner-shares/ABC123/leave");
        expect(JSON.parse(calls[1].init?.body as string)).toEqual({ participantId: "guest-1" });
        await act(async () => { calls[1].resolve(new Response(null, { status: 204 })); await leaving; });
        expect(result.current.shareParticipantId).toBe("");
        expect(result.current.shareSession).toBeNull();
        expect(result.current.shareNotice).toBe("");
        expect(store.has("plannerShareParticipant:ABC123")).toBe(false);
        expect(navigate).toHaveBeenLastCalledWith({ pathname: "/planner", search: "?popout=1" }, { replace: true });
        expect(loadLocalDataset).toHaveBeenCalledTimes(1);
        expect(setDataset).toHaveBeenLastCalledWith(null);
    });

    it("leave still clears everything locally when the server call fails (logged, no error shown)", async () => {
        joinedMember();
        const { result } = mount();
        await flush();
        await respond(0, json({ session: shareSession() }));
        let leaving: Promise<void> = Promise.resolve();
        act(() => { leaving = result.current.leaveSharedPlannerSession(); });
        await act(async () => { calls[1].resolve(text("nope", 500)); await leaving; });
        expect(console.error).toHaveBeenCalledWith("Failed to leave shared planner", expect.any(Error));
        expect(setError).not.toHaveBeenLastCalledWith("nope");
        expect(result.current.shareParticipantId).toBe("");
        expect(store.has("plannerShareParticipant:ABC123")).toBe(false);
    });

    it("leave without a participant id only removes the share param (no request)", async () => {
        const { result } = mount();
        await act(async () => result.current.leaveSharedPlannerSession());
        expect(fetchMock).not.toHaveBeenCalled();
        expect(navigate).toHaveBeenCalledWith({ pathname: "/planner", search: "" }, { replace: true });
        expect(setDataset).not.toHaveBeenCalled();
    });

    it("close (host stops sharing): POSTs {participantId}, then clears membership and restores the local dataset", async () => {
        store.set("plannerShareParticipant:ABC123", "host-1");
        const { result } = mount();
        await flush();
        await respond(0, json({ session: shareSession() }));
        let closing: Promise<void> = Promise.resolve();
        act(() => { closing = result.current.stopSharing(); });
        expect(calls[1].url).toBe("/api/planner-shares/ABC123/close");
        await act(async () => { calls[1].resolve(new Response(null, { status: 204 })); await closing; });
        expect(result.current.shareParticipantId).toBe("");
        expect(store.has("plannerShareParticipant:ABC123")).toBe(false);
        expect(loadLocalDataset).toHaveBeenCalledTimes(1);
        expect(result.current.isSharingBusy).toBe(false);
    });

    it("close failure keeps membership and shows the server text; the room keeps polling", async () => {
        store.set("plannerShareParticipant:ABC123", "host-1");
        const { result } = mount();
        await flush();
        await respond(0, json({ session: shareSession() }));
        let closing: Promise<void> = Promise.resolve();
        act(() => { closing = result.current.stopSharing(); });
        await act(async () => { calls[1].resolve(text("only the host can close", 403)); await closing; });
        expect(setError).toHaveBeenLastCalledWith("only the host can close");
        expect(result.current.shareParticipantId).toBe("host-1");
        expect(store.get("plannerShareParticipant:ABC123")).toBe("host-1");
        await tick(4000);
        expect(pollCalls()).toHaveLength(2);
    });

    it("saveSharedDetails does nothing for a non-host", async () => {
        joinedMember();
        const { result } = mount();
        await flush();
        await respond(0, json({ session: shareSession() }));
        const before = calls.length;
        await act(async () => result.current.saveSharedDetails());
        expect(calls.length).toBe(before);
    });
});

describe("a poll response arriving after a mutation response", () => {
    // Row 2 fix (revised plan line 156): invalidate older polls when a write runs
    it("an older poll started before a mutation is dropped and does not overwrite the mutation's dataset (hook level, host saving details)", async () => {
        store.set("plannerShareParticipant:ABC123", "host-1");
        const { result } = mount();
        await flush();
        await respond(0, json({ session: shareSession({ marker: "before" }) }));
        await tick(4000); // poll #2 in flight
        let saving: Promise<void> = Promise.resolve();
        act(() => { saving = result.current.saveSharedDetails(); });
        expect(calls[2].url).toBe("/api/planner-shares/ABC123/details");
        await act(async () => { calls[2].resolve(json({ session: shareSession({ marker: "after-mutation", version: 2 }) })); await saving; });
        expect(lastDatasetMarker()).toBe("after-mutation");
        await respond(1, json({ session: shareSession({ marker: "stale-poll", version: 1 }) }));
        expect(lastDatasetMarker()).toBe("after-mutation");
        expect(result.current.shareSession?.version).toBe(2);
    });

    // Row 2 fix (revised plan line 156): invalidate older polls when a page-level mutation runs
    it("a planned move saved through the shared session stays when an earlier poll lands afterwards (page level)", async () => {
        joinedMember();
        const wrapper = ({ children }: { children: ReactNode }) => (
            <MemoryRouter initialEntries={["/?share=abc123"]}>{children}</MemoryRouter>
        );
        const klass = {
            classKey: "A", eventId: "E-A", sessionKey: "s", serviceName: "Fake Swim", dayOfWeek: "Mo", eventTime: "04:00 PM - 04:30 PM",
            facility: "Pool A", sessionSeason: "Spring", sessionYear: 2026, minimumCapacity: 2, maximumCapacity: 6, bookedCount: 0,
            waitlistCount: 0, participantIds: [], waitingParticipantIds: [], laneIndex: 0, planningStatus: "active",
            plannedMoveType: "", plannedMoveTime: "", plannedMoveTargetClassKey: "", barcodeCancelledAt: "",
        };
        const withMove = (type: string, time: string) => ({ ...dataset("d"), classes: [{ ...klass, plannedMoveType: type, plannedMoveTime: time }] });
        const { result } = renderHook(() => useSessionPlanningLogic(), { wrapper });
        await flush();
        await respond(0, json({ session: shareSession({ dataset: withMove("", "") as never }) }));
        expect(result.current.dataset?.classes[0].plannedMoveType).toBe("");

        await tick(4000); // poll #2 starts, snapshot has no move
        let moving: Promise<void> = Promise.resolve();
        act(() => { moving = result.current.setClassMove("A", { plannedMoveType: "new_time", plannedMoveTime: "6:00 PM" }); });
        expect(calls[2].url).toBe("/api/planner-shares/ABC123/class-move");
        expect(JSON.parse(calls[2].init?.body as string)).toEqual({
            participantId: "guest-1", classKey: "A", plannedMoveType: "new_time", plannedMoveTime: "6:00 PM", plannedMoveTargetClassKey: "",
        });
        await act(async () => { calls[2].resolve(json({ session: shareSession({ dataset: withMove("new_time", "6:00 PM") as never, version: 2 }) })); await moving; });
        expect(result.current.dataset?.classes[0]).toMatchObject({ plannedMoveType: "new_time", plannedMoveTime: "6:00 PM" });

        await respond(1, json({ session: shareSession({ dataset: withMove("", "") as never, version: 1 }) }));
        expect(result.current.dataset?.classes[0]).toMatchObject({ plannedMoveType: "new_time", plannedMoveTime: "6:00 PM" });
    });

    // Row 2 fix (revised plan line 156): serialize conflicting writes
    it("conflicting writes are serialized so the second write waits for the first to settle", async () => {
        joinedMember();
        const wrapper = ({ children }: { children: ReactNode }) => (
            <MemoryRouter initialEntries={["/?share=abc123"]}>{children}</MemoryRouter>
        );
        const klass = {
            classKey: "A", eventId: "E-A", sessionKey: "s", serviceName: "Fake Swim", dayOfWeek: "Mo", eventTime: "04:00 PM - 04:30 PM",
            facility: "Pool A", sessionSeason: "Spring", sessionYear: 2026, minimumCapacity: 2, maximumCapacity: 6, bookedCount: 0,
            waitlistCount: 0, participantIds: [], waitingParticipantIds: [], laneIndex: 0, planningStatus: "active",
            plannedMoveType: "", plannedMoveTime: "", plannedMoveTargetClassKey: "", barcodeCancelledAt: "",
        };
        const withState = (status: string, moveTime: string) => ({
            ...dataset("d"), classes: [{ ...klass, planningStatus: status, plannedMoveType: moveTime ? "new_time" : "", plannedMoveTime: moveTime }],
        });
        const { result } = renderHook(() => useSessionPlanningLogic(), { wrapper });
        await flush();
        await respond(0, json({ session: shareSession({ dataset: withState("active", "") as never }) }));

        let moving: Promise<void> = Promise.resolve();
        let statusing: Promise<void> = Promise.resolve();
        act(() => {
            moving = result.current.setClassMove("A", { plannedMoveType: "new_time", plannedMoveTime: "6:00 PM" });
            statusing = result.current.setClassStatus("A", "pending_cancellation" as never);
        });
        await flush();
        // Second write must not be dispatched until the first write settles.
        expect(calls).toHaveLength(2);
        expect(calls[1].url).toBe("/api/planner-shares/ABC123/class-move");

        await act(async () => { calls[1].resolve(json({ session: shareSession({ dataset: withState("active", "6:00 PM") as never, version: 2 }) })); await moving; });
        expect(calls).toHaveLength(3);
        expect(calls[2].url).toBe("/api/planner-shares/ABC123/class-status");

        await act(async () => { calls[2].resolve(json({ session: shareSession({ dataset: withState("pending_cancellation", "6:00 PM") as never, version: 3 }) })); await statusing; });
        expect(result.current.dataset?.classes[0]).toMatchObject({ planningStatus: "pending_cancellation", plannedMoveTime: "6:00 PM" });
    });
});

describe("cleanup on unmount", () => {
    it("clears the interval: no timers remain and no further polls are sent", async () => {
        joinedMember();
        const { unmount } = mount();
        await flush();
        expect(vi.getTimerCount()).toBe(1);
        unmount();
        expect(vi.getTimerCount()).toBe(0);
        await tick(20000);
        expect(pollCalls()).toHaveLength(1);
    });

    it("a poll that succeeds after unmount applies nothing (no dataset, error or state updates)", async () => {
        joinedMember();
        const { unmount } = mount();
        await flush();
        unmount();
        await respond(0, json({ session: shareSession() }));
        expect(setDataset).not.toHaveBeenCalled();
        expect(setError).not.toHaveBeenCalled();
        expect(console.error).not.toHaveBeenCalled();
    });

    it("a poll that fails after unmount does not drop membership: the stored participant stays and no error is reported", async () => {
        joinedMember();
        const { unmount } = mount();
        await flush();
        unmount();
        await respond(0, text("gone", 404));
        expect(store.get("plannerShareParticipant:ABC123")).toBe("guest-1");
        expect(removeItemSpy).not.toHaveBeenCalled();
        expect(setError).not.toHaveBeenCalled();
        expect(console.error).not.toHaveBeenCalled();
    });
});
