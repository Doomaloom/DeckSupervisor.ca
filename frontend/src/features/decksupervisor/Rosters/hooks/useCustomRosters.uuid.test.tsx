// UUID mirror tests for useCustomRosters through a real Redux store (production store-gated path).
import { StrictMode, type ReactNode } from "react";
import { Provider } from "react-redux";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAppStore } from "../../../../app/store";
import { getCustomRosterDayKey, getCustomRostersForDay, setCustomRostersForDay } from "../../../../lib/storage/storage";
import { setStorageScope } from "../../../../lib/storage/storageScope";
import { authResolved, identityChanged } from "../../../../state/actions";
import { sweepOnIdentityChange } from "../../../../state/identityCleanup";
import { scopeSelectionsLoaded } from "../../../../state/slices/selectionSlice";
import { resetSharedReads } from "../../../../state/api/accounts/accountLoader";
import { installLocalStorage } from "../../../../test/storage";
import type { CustomRoster } from "../../../../types/app";
import type { RosterStudent } from "../types";
import { useCustomRosters } from "./useCustomRosters";

const USER_A = "00000000-0000-4000-8000-00000000aaa1";
const USER_B = "00000000-0000-4000-8000-00000000bbb1";
const SESS_A = "00000000-0000-4000-8000-0000000000a1";
const SESS_B = "00000000-0000-4000-8000-0000000000b1";

const auth = vi.hoisted(() => ({ user: { id: "00000000-0000-4000-8000-00000000aaa1" } as { id: string } | null }));
vi.mock("../../../../app/providers/AuthContext", () => ({ useAuth: () => ({ user: auth.user, isGuest: !auth.user, capabilities: { accountId: auth.user?.id } }) }));
const notices = vi.hoisted(() => ({ show: vi.fn() }));
vi.mock("../../../../lib/browser/appNotice", () => ({ showAppNotice: notices.show }));

type Pending = { url: string; init: RequestInit | undefined; resolve: (r: Response) => void; reject: (e: unknown) => void };
const calls: Pending[] = [];
const fetchMock = vi.fn((url: string, init?: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
        calls.push({ url, init, resolve, reject });
    })
);
const settle = (index: number, response: Response) =>
    act(async () => {
        calls[index].resolve(response);
        await new Promise((r) => setTimeout(r, 0));
    });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const students: RosterStudent[] = [
    { id: "s1", class_id: "class-one", enrolment_id: "e1", name: "Pat Fake", service_name: "Splash 1", code: "1001", day: "Th", time: "09:00", location: "A", schedule: "", phone: "555-0101", instructor: "Coach Amy", level: "Splash 1", waitlist: false },
];
const rosterA: CustomRoster = { id: "r-a", serviceName: "Splash 2", instructor: "Coach Amy", sourceCodes: ["1001"], studentIds: ["s1"], createdAt: "2026-10-01T00:00:00Z" };
const rosterB: CustomRoster = { id: "r-b", serviceName: "Splash 3", instructor: "Coach Ben", sourceCodes: ["1001"], studentIds: ["s1"], createdAt: "2026-10-02T00:00:00Z" };

const group = (roster: CustomRoster) => ({
    id: roster.id, label: roster.serviceName, class_ids: ["class-one"], enrolment_ids: ["e1"],
    created_at: roster.createdAt, revision: 1,
});

let store: ReturnType<typeof createAppStore>;

const wrapperFor = (strict = false) =>
    function Wrapper({ children }: { children: ReactNode }) {
        const inner = <Provider store={store}>{children}</Provider>;
        return strict ? <StrictMode>{inner}</StrictMode> : inner;
    };

beforeEach(() => {
    resetSharedReads();
    installLocalStorage();
    window.sessionStorage.clear();
    setStorageScope(USER_A);
    auth.user = { id: USER_A };
    calls.length = 0;
    fetchMock.mockClear();
    notices.show.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => {});
    store = createAppStore();
    store.dispatch(authResolved("authenticated"));
    store.dispatch(scopeSelectionsLoaded({ sessionId: SESS_A, teamId: "", termKey: "", day: "Th" }));
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("useCustomRosters UUID & store-gated path", () => {
    it("waits when store identity or selection is unresolved, and waits when store session names a different UUID", async () => {
        store = createAppStore();
        store.dispatch(scopeSelectionsLoaded({ sessionId: SESS_A, teamId: "", termKey: "", day: "Th" }));
        renderHook(() => useCustomRosters("Th", students, SESS_A), { wrapper: wrapperFor() });
        await new Promise((r) => setTimeout(r, 20));
        expect(calls).toHaveLength(0);

        act(() => {
            store.dispatch(authResolved("authenticated"));
            store.dispatch(scopeSelectionsLoaded({ sessionId: SESS_A, teamId: "", termKey: "", day: "Th" }));
        });
        await waitFor(() => expect(calls).toHaveLength(1));
        await settle(0, json({ groups: [group(rosterA)] }));

        // Store points at SESS_B while hook still has SESS_A -> waits, no request for SESS_A under new selection
        calls.length = 0;
        act(() => {
            store.dispatch(scopeSelectionsLoaded({ sessionId: SESS_B, teamId: "", termKey: "", day: "Th" }));
        });
        await new Promise((r) => setTimeout(r, 20));
        expect(calls).toHaveLength(0);
    });

    it("matches UUID case-insensitively, deduplicates StrictMode concurrent reads, and falls back when store selection is unrepresentable", async () => {
        store.dispatch(scopeSelectionsLoaded({ sessionId: SESS_A.toUpperCase(), teamId: "", termKey: "", day: "Th" }));
        const { result, unmount } = renderHook(() => useCustomRosters("Th", students, SESS_A.toLowerCase()), {
            wrapper: wrapperFor(true),
        });
        await waitFor(() => expect(calls).toHaveLength(1));
        await settle(0, json({ groups: [group(rosterA)] }));
        expect(result.current.customRosters).toMatchObject([{ id: "r-a", revision: 1, sourceCodes: ["1001"], studentIds: ["s1"] }]);
        unmount();

        // Unrepresentable selection in ready store falls back instead of hanging
        calls.length = 0;
        act(() => {
            store.dispatch(scopeSelectionsLoaded({ sessionId: "plain-fixture-id", teamId: "", termKey: "", day: "Th" }));
        });
        renderHook(() => useCustomRosters("Th", students, "plain-fixture-id"), { wrapper: wrapperFor() });
        await waitFor(() => expect(calls).toHaveLength(1));
    });

    it("guest mode in a ready store reads local storage only and sends 0 requests", async () => {
        store = createAppStore();
        store.dispatch(authResolved("guest"));
        store.dispatch(scopeSelectionsLoaded({ sessionId: SESS_A, teamId: "", termKey: "", day: "Th" }));
        auth.user = null;
        setStorageScope("guest");
        setCustomRostersForDay(getCustomRosterDayKey("Th", SESS_A, true), [rosterA]);

        const { result } = renderHook(() => useCustomRosters("Th", students, SESS_A), { wrapper: wrapperFor() });
        await waitFor(() => expect(result.current.customRosters).toEqual([rosterA]));
        expect(calls).toHaveLength(0);
    });

    it("drops late reads and errors across an identity change without logging or showing A's cached rosters", async () => {
        setCustomRostersForDay(getCustomRosterDayKey("Th", SESS_A, false), [rosterA]);
        const { result, rerender } = renderHook(
            ({ sessionId }) => useCustomRosters("Th", students, sessionId),
            { initialProps: { sessionId: SESS_A }, wrapper: wrapperFor() },
        );
        await waitFor(() => expect(calls).toHaveLength(1));

        // Switch identity A -> B before A's resolve settles
        act(() => {
            auth.user = { id: USER_B };
            setStorageScope(USER_B);
            sweepOnIdentityChange();
            store.dispatch(identityChanged("authenticated"));
            store.dispatch(scopeSelectionsLoaded({ sessionId: SESS_B, teamId: "", termKey: "", day: "Th" }));
        });
        rerender({ sessionId: SESS_B });
        await waitFor(() => expect(calls).toHaveLength(2));

        // A's request fails late -> suppressed, no console.error, no fallback to A's localStorage
        await settle(0, new Response("A server error", { status: 500 }));
        expect(console.error).not.toHaveBeenCalled();
        expect(result.current.customRosters).toEqual([]);

        // B's request settles
        await settle(1, json({ groups: [group(rosterB)] }));
        expect(result.current.customRosters).toMatchObject([{ id: "r-b", revision: 1, sourceCodes: ["1001"], studentIds: ["s1"] }]);
        expect(getCustomRostersForDay(getCustomRosterDayKey("Th", SESS_B, false))).toEqual([]);
    });

    it("suppresses late saveCustomRosters failure notice across identity change and ignores unmounted resolve", async () => {
        const { result, unmount, rerender } = renderHook(
            ({ sessionId }) => useCustomRosters("Th", students, sessionId),
            { initialProps: { sessionId: SESS_A }, wrapper: wrapperFor() },
        );
        await waitFor(() => expect(calls).toHaveLength(1));
        await settle(0, json({ groups: [] }));
        calls.length = 0;

        let savePromise!: Promise<void>;
        await act(async () => {
            savePromise = result.current.saveCustomRosters([rosterA]);
        });
        await waitFor(() => expect(calls).toHaveLength(1));

        act(() => {
            auth.user = { id: USER_B };
            setStorageScope(USER_B);
            sweepOnIdentityChange();
            store.dispatch(identityChanged("authenticated"));
            store.dispatch(scopeSelectionsLoaded({ sessionId: SESS_B, teamId: "", termKey: "", day: "Th" }));
        });
        rerender({ sessionId: SESS_B });

        await act(async () => {
            calls[0].resolve(new Response("A save error", { status: 500 }));
            await savePromise;
        });
        expect(notices.show).not.toHaveBeenCalled();

        // Unmount while B's load is pending writes nothing
        await waitFor(() => expect(calls).toHaveLength(2));
        unmount();
        await settle(1, json({ groups: [group(rosterB)] }));
        expect(getCustomRostersForDay(getCustomRosterDayKey("Th", SESS_B, false))).toEqual([]);
    });
});
