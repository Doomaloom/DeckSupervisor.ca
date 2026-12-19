import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { setCurrentSessionId } from "../../lib/storage/sessionStorage";
import { useNavigationSession } from "./useNavigationSession";

const account = { user: { id: "a" }, capabilities: { accountId: "a" }, loading: false,
    workflowCapabilities: { supervisor: true, instructor: true } };
const mocks = vi.hoisted(() => ({ mine: vi.fn(), auth: vi.fn() }));
vi.mock("../providers/AuthContext", () => ({ useAuth: mocks.auth }));
vi.mock("../../lib/serverApi", () => ({ sessionsApi: { mine: mocks.mine } }));

beforeEach(() => {
    sessionStorage.clear();
    mocks.auth.mockReturnValue(account);
    mocks.mine.mockResolvedValue({ sessions: [
        { id: "s1", centre_name: "Cedar", weekday: 2, access: "responsible" },
        { id: "s2", centre_name: "Lake", weekday: 6, access: "linked" },
        { id: "private", centre_name: "Hidden", weekday: 1 },
    ] });
});

it("tracks selected sessions without changing the selection", async () => {
    setCurrentSessionId("s1");
    const { result } = renderHook(() => useNavigationSession(true));
    await waitFor(() => expect(result.current?.role).toBe("Supervisor"));
    act(() => setCurrentSessionId("s2"));
    expect(result.current).toMatchObject({ role: "Instructor", label: "Lake · Saturday" });
    act(() => setCurrentSessionId("private"));
    expect(result.current).toBeUndefined();
});

it("cancels an outstanding account read before logout and on unmount", () => {
    const unregister = vi.fn();
    const registerBeforeSignOut = vi.fn((_hook: () => void) => unregister);
    mocks.auth.mockReturnValue({ ...account, registerBeforeSignOut });
    mocks.mine.mockReturnValue(new Promise(() => {}));
    const { unmount } = renderHook(() => useNavigationSession(true));
    const signal = mocks.mine.mock.lastCall![0] as AbortSignal;
    expect(signal.aborted).toBe(false);
    const cancel = registerBeforeSignOut.mock.lastCall![0];
    cancel();
    expect(signal.aborted).toBe(true);
    unmount();
    expect(unregister).toHaveBeenCalledOnce();
});

it("distinguishes sessions at the same centre by time, team and session ID", async () => {
    const base = {
        centre_name: "Lake", weekday: 2, season: "Winter", year: 2026, start_date: "2026-01-06",
        access: "responsible", start_time: "13:00:00", end_time: "15:00:00",
    };
    mocks.mine.mockResolvedValue({ sessions: [
        { ...base, id: "morning", start_time: "09:00:00", end_time: "11:00:00" },
        { ...base, id: "late", team_name: "Blue" },
        { ...base, id: "red-a", team_name: "Red" },
        { ...base, id: "red-b", team_name: "Red" },
    ] });
    setCurrentSessionId("morning");
    const { result } = renderHook(() => useNavigationSession(true));
    await waitFor(() => expect(result.current?.label).toContain("Tuesday · 9:00 AM-11:00 AM"));
    act(() => setCurrentSessionId("late"));
    expect(result.current?.label).toContain("Tuesday · 1:00 PM-3:00 PM · Blue");
    act(() => setCurrentSessionId("red-b"));
    expect(result.current?.label).toContain("Red · red-b");
});

it("falls back to a linked role after supervisor coverage expires", async () => {
    vi.useFakeTimers();
    try {
        setCurrentSessionId("s");
        mocks.mine.mockResolvedValue({ sessions: [
            { id: "s", weekday: 2, linked: true, supervisorWindowEnd: new Date(Date.now() + 1000).toISOString() },
        ] });
        const { result } = renderHook(() => useNavigationSession(true));
        await act(async () => {});
        expect(result.current?.role).toBe("Supervisor");
        act(() => vi.advanceTimersByTime(1000));
        expect(result.current?.role).toBe("Instructor");
    } finally {
        vi.useRealTimers();
    }
});

it("rearms a long coverage deadline after the maximum browser timeout", async () => {
    vi.useFakeTimers();
    try {
        const cap = 2_147_483_647;
        setCurrentSessionId("long");
        mocks.mine.mockResolvedValue({ sessions: [{
            id: "long", weekday: 2, access: "oversight", supervisorWindowEnd: new Date(Date.now() + cap + 1000).toISOString(),
        }] });
        const { result } = renderHook(() => useNavigationSession(true));
        await act(async () => {});
        act(() => vi.advanceTimersByTime(cap));
        expect(result.current?.role).toBe("Supervisor");
        act(() => vi.advanceTimersByTime(1000));
        expect(result.current?.role).toBe("Oversight");
    } finally {
        vi.useRealTimers();
    }
});
