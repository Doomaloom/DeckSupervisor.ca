import { StrictMode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { setCurrentSessionId } from "../../lib/storage/sessionStorage";
import { useCurrentSession } from "./useCurrentSession";

const mocks = vi.hoisted(() => ({ current: vi.fn(), auth: { isGuest: false, user: { id: "a" }, capabilities: { accountId: "a" }, loading: false } }));
vi.mock("../providers/AuthContext", () => ({ useAuth: () => mocks.auth }));
vi.mock("../../state/api/sessions/sessionsScope", () => ({ useSessionStoreView: () => ({ ready: false, generation: 1 }) }));
vi.mock("../../lib/serverApi", () => ({ sessionsApi: { current: mocks.current } }));
vi.mock("../../state/api/sessions/sessionsLoader", () => ({ isSupersededRead: () => false, loadCurrentSession: vi.fn() }));

beforeEach(() => { sessionStorage.clear(); mocks.current.mockReset(); });
it("maps v2 session data and hides the prior session while a new one loads", async () => {
    setCurrentSessionId("s1");
    let resolveNext!: (value: unknown) => void;
    mocks.current.mockResolvedValueOnce({ session: { id: "s1", team_id: null, weekday: 2, season: "Winter", year: 2026, start_date: "2026-01-01", end_date: "2026-03-01", start_time: "09:00", end_time: "10:00", centre_name: "Cedar" }, access: { mode: "responsible" }, instructors: [], classes: [], pools: [] });
    mocks.current.mockImplementationOnce(() => new Promise((resolve) => { resolveNext = resolve; }));
    const { result } = renderHook(() => useCurrentSession());
    await waitFor(() => expect(result.current.session?.id).toBe("s1"));
    expect(result.current.detail?.session.id).toBe("s1");
    expect(result.current.session?.session_day).toBe("Tu");
    expect(result.current.access.mode).toBe("responsible");
    act(() => setCurrentSessionId("s2"));
    expect(result.current.detail).toBeNull();
    expect(result.current.session).toBeNull();
    expect(result.current.access.mode).toBe("none");
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(mocks.current).toHaveBeenCalledTimes(2));
    await act(async () => { resolveNext({ session: { id: "s2", team_id: null, weekday: 6, season: null, year: null, start_date: "", end_date: "", start_time: "", end_time: "" }, access: { mode: "linked" }, instructors: [] }); });
    expect(result.current.session?.id).toBe("s2");
    expect(result.current.session?.session_day).toBe("Sa");
});


it("never reuses class data after switching accounts, disabling reads or receiving the wrong session", async () => {
    setCurrentSessionId("s1");
    const auth = mocks.auth;
    const response = { session: { id: "s1" }, access: { mode: "responsible" }, classes: [{ id: "private" }] };
    mocks.current.mockResolvedValueOnce(response);
    const { result, rerender } = renderHook((enabled: boolean) => useCurrentSession({ enabled }), { initialProps: true });
    await waitFor(() => expect(result.current.detail).toBe(response));
    mocks.current.mockResolvedValueOnce({ ...response, session: { id: "another" } });
    try {
        mocks.auth = { ...auth, user: { id: "b" }, capabilities: { accountId: "b" } };
        rerender(true);
        expect(result.current.detail).toBeNull();
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.detail).toBeNull();
        expect(result.current.access.mode).toBe("none");
        rerender(false);
        expect(result.current.detail).toBeNull();
        expect(mocks.current).toHaveBeenCalledTimes(2);
    } finally {
        mocks.auth = auth;
    }
});

it("makes one page request under StrictMode and cancels it on reselection", async () => {
    setCurrentSessionId("s1");
    mocks.current.mockImplementationOnce(() => new Promise(() => {})).mockResolvedValueOnce({
        session: { id: "s2" }, access: { mode: "responsible" }, groups: [{ id: "mine" }],
    });
    const { result } = renderHook(() => useCurrentSession({ include: "rosters" }), { wrapper: StrictMode });
    await waitFor(() => expect(mocks.current).toHaveBeenCalledTimes(1));
    expect(mocks.current).toHaveBeenCalledWith("s1", expect.any(AbortSignal), "rosters");
    const signal = mocks.current.mock.calls[0][1];
    act(() => setCurrentSessionId("s2"));
    expect(signal.aborted).toBe(true);
    await waitFor(() => expect(result.current.detail?.groups).toEqual([{ id: "mine" }]));
    expect(mocks.current).toHaveBeenCalledTimes(2);
});

it.each(["responsible", "linked", "covering", "oversight"])("offers the initial results once only to the responsible user (%s)", async mode => {
    setCurrentSessionId("s1");
    const results = { registry: { sessionId: "s1", courses: [] }, current: null };
    mocks.current.mockResolvedValue({ session: { id: "s1" }, access: { mode }, results });
    const { result } = renderHook(() => useCurrentSession({ include: "results" }), { wrapper: StrictMode });
    await waitFor(() => expect(result.current.session?.id).toBe("s1"));
    expect(mocks.current).toHaveBeenCalledExactlyOnceWith("s1", expect.any(AbortSignal), "results");
    expect(result.current.detail).not.toHaveProperty("results");
    expect(result.current.detail?.takeResults?.()).toBe(mode === "responsible" ? results : undefined);
    expect(result.current.detail?.takeResults?.()).toBeUndefined();
});
