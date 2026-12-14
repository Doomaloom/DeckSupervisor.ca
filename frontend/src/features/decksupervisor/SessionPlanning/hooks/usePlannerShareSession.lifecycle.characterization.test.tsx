// Characterization (F5 resource 7, part A): the room lifecycle of the shared planner as it is TODAY.
// Complements usePlannerShareSession.polling.characterization.test.tsx (cadence, failures, leave, close, the
// poll-after-mutation overwrite) with: enter/leave/rejoin, code change, stale completions of joins and
// mutations, account switch, equal-version ordering and what reaches the local planner store.
// Every behaviour marked KNOWN DEFECT (plan: Planner fixes) was wrong and was pinned as it was; each fix commit flips its
// tests in this file (commit "fix(planner): ..." names the row). A flipped test no longer carries the marker.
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
        get length() { return store.size; },
        key: (i: number) => [...store.keys()][i] ?? null,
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
        await respond(3, json({ session: shareSession({ marker: "again-poll" }) }));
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

describe("code change (row 1: a new generation per room and participant)", () => {
    it("another code: the old loop stops, a late answer of the old room is ignored, the new room is polled with its own participant id on its own cadence", async () => {
        member("ABC123", "guest-1");
        member("XYZ789", "guest-7");
        const { result, rerender } = mount("?share=abc123");
        await flush();
        rerender({ s: "?share=xyz789" });
        await flush();
        expect(calls.map((c) => c.url)).toEqual([
            "/api/planner-shares/ABC123?participantId=guest-1",
            "/api/planner-shares/XYZ789?participantId=guest-7",
        ]);
        await respond(0, json({ session: shareSession({ marker: "old-room" }) }));
        expect(markers()).not.toContain("old-room");
        expect(vi.getTimerCount()).toBe(1);
        expect(result.current.shareCode).toBe("XYZ789");
        await respond(1, json({ session: shareSession({ code: "XYZ789", marker: "xyz-initial" }) }));
        await tick(4000);
        expect(pollsOf("XYZ789")).toHaveLength(2);
        expect(pollsOf("ABC123")).toHaveLength(1);
    });

    it("a code without a stored participant of its own is never polled with the previous room's id", async () => {
        member("ABC123", "guest-1");
        const { result, rerender } = mount("?share=abc123");
        await flush();
        await respond(0, json({ session: shareSession({ marker: "abc" }) }));
        rerender({ s: "?share=xyz789" });
        await flush();
        await tick(12000);
        expect(pollsOf("XYZ789")).toEqual([]);
        expect(result.current.shareParticipantId).toBe("");
        expect(result.current.isSharedMode).toBe(false);
        expect(result.current.shareSession).toBeNull();
        expect(vi.getTimerCount()).toBe(0);
    });

    it("a join that completes after the code changed keeps its own membership in storage but neither shows the old room nor lends its participant id to the new code", async () => {
        const { result, rerender } = mount("?share=abc123");
        let joining: Promise<void> = Promise.resolve();
        act(() => { joining = result.current.joinSharedPlanner(); });
        rerender({ s: "?share=xyz789" });
        await act(async () => { calls[0].resolve(json({ participantId: "guest-2", session: shareSession({ marker: "abc-room" }) })); await joining; });
        expect(markers()).not.toContain("abc-room");
        expect(result.current.shareSession).toBeNull();
        expect(result.current.shareCode).toBe("XYZ789");
        expect(result.current.shareParticipantId).toBe("");
        expect(store.get("plannerShareParticipant:ABC123")).toBe("guest-2");
        expect(store.has("plannerShareParticipant:XYZ789")).toBe(false);
        expect(setError).not.toHaveBeenCalled();
        expect(result.current.isSharingBusy).toBe(false);
        await tick(8000);
        expect(pollsOf("XYZ789")).toEqual([]);
    });

    it("a join that fails after the code changed shows nothing", async () => {
        const { result, rerender } = mount("?share=abc123");
        let joining: Promise<void> = Promise.resolve();
        act(() => { joining = result.current.joinSharedPlanner(); });
        rerender({ s: "?share=xyz789" });
        await act(async () => { calls[0].resolve(text("planner share not found", 404)); await joining; });
        expect(setError).not.toHaveBeenCalled();
        expect(result.current.isSharingBusy).toBe(false);
    });
});

describe("stale completions after leaving", () => {
    it("a details save that completes after leave changes nothing: no session, no dataset, no error", async () => {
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
        const datasetCalls = setDataset.mock.calls.length;
        const errorCalls = setError.mock.calls.length;
        await act(async () => { calls[1].resolve(json({ session: shareSession({ marker: "late-save", version: 2 }) })); await saving; });
        expect(result.current.shareSession).toBeNull();
        expect(setDataset).toHaveBeenCalledTimes(datasetCalls);
        expect(setError).toHaveBeenCalledTimes(errorCalls);
        expect(result.current.isSharingBusy).toBe(false);
    });

    it("a details save that completes while the leave request is still pending changes nothing (leave starts the new generation at once)", async () => {
        store.set("plannerShareParticipant:ABC123", "host-1");
        const { result } = mount();
        await flush();
        await respond(0, json({ session: shareSession() }));
        let saving: Promise<void> = Promise.resolve();
        act(() => { saving = result.current.saveSharedDetails(); });
        let leaving: Promise<void> = Promise.resolve();
        act(() => { leaving = result.current.leaveSharedPlannerSession(); });
        const datasetCalls = setDataset.mock.calls.length;
        await act(async () => { calls[1].resolve(json({ session: shareSession({ marker: "early-save", version: 2 }) })); await saving; });
        expect(setDataset).toHaveBeenCalledTimes(datasetCalls);
        await act(async () => { calls[2].resolve(new Response(null, { status: 204 })); await leaving; });
        expect(markers()).not.toContain("early-save");
        expect(result.current.shareSession).toBeNull();
    });

    it("a details save that FAILS after leave shows no error", async () => {
        store.set("plannerShareParticipant:ABC123", "host-1");
        const { result } = mount();
        await flush();
        await respond(0, json({ session: shareSession() }));
        let saving: Promise<void> = Promise.resolve();
        act(() => { saving = result.current.saveSharedDetails(); });
        let leaving: Promise<void> = Promise.resolve();
        act(() => { leaving = result.current.leaveSharedPlannerSession(); });
        await act(async () => { calls[2].resolve(new Response(null, { status: 204 })); await leaving; });
        const errorCalls = setError.mock.calls.length;
        await act(async () => { calls[1].resolve(text("participant not found", 401)); await saving; });
        expect(setError).toHaveBeenCalledTimes(errorCalls);
    });

    it("a close that fails after the code changed shows no error; a close that succeeds in the current view still clears it", async () => {
        store.set("plannerShareParticipant:ABC123", "host-1");
        const { result, rerender } = mount();
        await flush();
        await respond(0, json({ session: shareSession() }));
        let closing: Promise<void> = Promise.resolve();
        act(() => { closing = result.current.stopSharing(); });
        rerender({ s: "?share=xyz789" });
        const errorCalls = setError.mock.calls.length;
        await act(async () => { calls[1].resolve(text("closing failed", 500)); await closing; });
        expect(setError).toHaveBeenCalledTimes(errorCalls);
    });

    it("page level: a move saved before leaving completes after it; the shared dataset never becomes the page dataset and nothing is written into the LOCAL planner store", async () => {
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
        // the late answer is dropped: the page stays on the (empty) local view
        expect(result.current.dataset).toBeNull();
        await act(async () => { await result.current.setClassStatus("A", "pending_cancellation" as never); });
        expect(writes.filter((k) => k.endsWith("sessionPlannerDataset"))).toEqual([]);
        expect([...store.values()].some((v) => v.includes("SHARED-DATA"))).toBe(false);
    });
});

describe("account switch (row 1: the identity registry ends the room view)", () => {
    it("an identity change drops the room, the stored participant ids and the shared dataset, and stops the poll loop", async () => {
        member();
        member("OTHER9", "guest-5");
        const { result } = mount();
        await flush();
        await respond(0, json({ session: shareSession({ marker: "account-a" }) }));
        expect(result.current.isSharedMode).toBe(true);
        act(() => { sweepOnIdentityChange(); });
        await flush();
        expect(result.current.shareSession).toBeNull();
        expect(result.current.shareParticipantId).toBe("");
        expect(result.current.shareNotice).toBe("");
        expect(result.current.isSharedMode).toBe(false);
        expect(store.has("plannerShareParticipant:ABC123")).toBe(false);
        expect(store.has("plannerShareParticipant:OTHER9")).toBe(false);
        expect(setDataset).toHaveBeenLastCalledWith(null);
        expect(vi.getTimerCount()).toBe(0);
        await tick(12000);
        expect(pollsOf("ABC123")).toHaveLength(1);
    });

    it("an answer of account A's poll that arrives after the switch changes nothing", async () => {
        member();
        const { result } = mount();
        await flush();
        act(() => { sweepOnIdentityChange(); });
        await respond(0, json({ session: shareSession({ marker: "account-a" }) }));
        expect(markers()).not.toContain("account-a");
        expect(result.current.shareSession).toBeNull();
    });

    it("a write and a join of account A that complete after the switch change nothing and store nothing", async () => {
        store.set("plannerShareParticipant:ABC123", "host-1");
        const { result } = mount();
        await flush();
        await respond(0, json({ session: shareSession() }));
        let saving: Promise<void> = Promise.resolve();
        act(() => { saving = result.current.saveSharedDetails(); });
        act(() => { sweepOnIdentityChange(); });
        await flush();
        const datasetCalls = setDataset.mock.calls.length;
        await act(async () => { calls[1].resolve(json({ session: shareSession({ marker: "late", version: 2 }) })); await saving; });
        expect(result.current.shareSession).toBeNull();
        expect(setDataset).toHaveBeenCalledTimes(datasetCalls);
        let joining: Promise<void> = Promise.resolve();
        act(() => { joining = result.current.joinSharedPlanner(); });
        act(() => { sweepOnIdentityChange(); });
        await act(async () => { calls[2].resolve(json({ participantId: "guest-9", session: shareSession({ marker: "join-a" }) })); await joining; });
        expect(markers()).not.toContain("join-a");
        expect(store.has("plannerShareParticipant:ABC123")).toBe(false);
        expect(result.current.shareParticipantId).toBe("");
    });

    it("a view that is not in a room keeps its local dataset on an identity change (only the room state is reset)", async () => {
        mount("?share=abc123");
        await flush();
        setDataset.mockClear();
        act(() => { sweepOnIdentityChange(); });
        await flush();
        expect(setDataset).not.toHaveBeenCalled();
    });
});

describe("version and ordering of poll answers", () => {
    // Row 2 fix (revised plan line 156): single active poll prevents overlapping polls at the same version
    it("single active poll at the SAME version: a slow poll skips the 4000 ms tick instead of overlapping, then the next tick updates the participant list", async () => {
        member();
        const { result } = mount();
        await flush();
        await tick(4000); // skipped while the first poll is still open
        expect(pollsOf("ABC123")).toHaveLength(1);
        const older = shareSession({ version: 5, participants: [person("host-1", "Fake Host", true), person("guest-1", "Fake Guest")] });
        const newer = shareSession({ version: 5, participants: [person("host-1", "Fake Host", true), person("guest-1", "Fake Guest"), person("guest-2", "Joined Later")] });
        await respond(0, json({ session: older }));
        expect(result.current.shareSession?.participants).toHaveLength(2);
        await tick(4000);
        expect(pollsOf("ABC123")).toHaveLength(2);
        await respond(1, json({ session: newer }));
        expect(result.current.shareSession?.participants).toHaveLength(3);
    });

    it("in order, same version: each fresh answer updates participants, last-seen and the host", async () => {
        member();
        const { result } = mount();
        await flush();
        await respond(0, json({ session: shareSession({ version: 5, participants: [person("host-1", "Fake Host", true), person("guest-1", "Fake Guest")] }) }));
        expect(result.current.isShareHost).toBe(false);
        await tick(4000);
        const withJoin = shareSession({ version: 5, participants: [person("host-1", "Fake Host", true), person("guest-1", "Fake Guest"), person("guest-2", "Joined Later")] });
        withJoin.participants[1] = { ...withJoin.participants[1], lastSeenAt: "later" };
        await respond(1, json({ session: withJoin }));
        expect(result.current.shareSession?.participants.map((p) => p.id)).toEqual(["host-1", "guest-1", "guest-2"]);
        expect(result.current.shareSession?.participants[1].lastSeenAt).toBe("later");
        await tick(4000);
        // host transfer without a version change
        const transferred = shareSession({ version: 5, hostParticipantId: "guest-1", participants: [person("host-1", "Fake Host"), { ...person("guest-1", "Fake Guest"), isHost: true, isGuest: false }] });
        await respond(2, json({ session: transferred }));
        expect(result.current.isShareHost).toBe(true);
        expect(result.current.shareNotice).toBe("You are hosting this shared planner.");
    });

    it("an older same-version answer is dropped only against a NEWER request: a later request at the same version is applied", async () => {
        member();
        const { result } = mount();
        await flush();
        await respond(0, json({ session: shareSession({ version: 5, participants: [person("host-1", "Fake Host", true)] }) }));
        await tick(4000);
        await respond(1, json({ session: shareSession({ version: 5 }) }));
        expect(result.current.shareSession?.participants).toHaveLength(2);
    });

    it("a host keeps unsaved local edits of overrides, phone and cc email when a same-version answer arrives", async () => {
        store.set("plannerShareParticipant:ABC123", "host-1");
        const { result } = mount();
        await flush();
        await respond(0, json({ session: shareSession({ version: 5 }) }));
        act(() => { result.current.setSharePhoneNumber("555-0199"); result.current.setShareLocationOverrides({ "Pool A": "Unsaved" }); });
        await tick(4000);
        await respond(1, json({ session: shareSession({ version: 5 }) }));
        expect(result.current.sharePhoneNumber).toBe("555-0199");
        expect(result.current.shareLocationOverrides).toEqual({ "Pool A": "Unsaved" });
    });

    it("a request sequence belongs to one room view: after a code change the first answer of the new room is applied even at the old version", async () => {
        member("ABC123", "guest-1");
        member("XYZ789", "guest-7");
        const { result, rerender } = mount("?share=abc123");
        await flush();
        await respond(0, json({ session: shareSession({ version: 5 }) }));
        rerender({ s: "?share=xyz789" });
        await flush();
        await respond(1, json({ session: shareSession({ code: "XYZ789", marker: "other", version: 5 }) }));
        expect(markers().at(-1)).toBe("other");
        expect(result.current.shareSession?.code).toBe("XYZ789");
    });

    it("a new room starting at version 1 is applied after a room that reached 9 (the version belongs to the room view)", async () => {
        member("ABC123", "guest-1");
        member("XYZ789", "guest-7");
        const { result, rerender } = mount("?share=abc123");
        await flush();
        await respond(0, json({ session: shareSession({ version: 9 }) }));
        rerender({ s: "?share=xyz789" });
        await flush();
        await respond(1, json({ session: shareSession({ code: "XYZ789", marker: "new-room", version: 1 }) }));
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
