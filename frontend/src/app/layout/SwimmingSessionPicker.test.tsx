import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { DayProvider } from "../providers/DayContext";
import { getCurrentSessionId } from "../../lib/storage/sessionStorage";
import { getSelectedDay } from "../../lib/storage/storage";
import { SwimmingSessionPicker } from "./SwimmingSessionPicker";

const mocks = vi.hoisted(() => ({ mine: vi.fn(), auth: vi.fn() }));
vi.mock("../providers/AuthContext", () => ({ useAuth: mocks.auth }));
vi.mock("../../lib/serverApi", () => ({ sessionsApi: { mine: mocks.mine } }));

beforeEach(() => {
    sessionStorage.clear();
    mocks.auth.mockReturnValue({ user: { id: "a" }, capabilities: {}, loading: false });
    mocks.mine.mockResolvedValue({ sessions: [
        { id: "s1", centre_name: "Cedar", weekday: 2, access: "responsible" },
        { id: "s2", centre_name: "Lake", weekday: 6, access: "linked" },
        { id: "private", centre_name: "Hidden", weekday: 1 },
    ] });
});

it("selects an accessible session and its day for other workflows", async () => {
    render(<DayProvider><SwimmingSessionPicker /></DayProvider>);
    const picker = await screen.findByRole("combobox", { name: "Current session" });
    await screen.findByRole("option", { name: "Lake · Saturday" });
    expect(screen.queryByRole("option", { name: /Hidden/ })).toBeNull();
    fireEvent.change(picker, { target: { value: "s2" } });
    expect(getCurrentSessionId()).toBe("s2");
    expect(getSelectedDay()).toBe("Sa");
    await waitFor(() => expect(picker).toHaveValue("s2"));
});

it("cancels an outstanding account read before logout and on unmount", () => {
    const unregister = vi.fn();
    const registerBeforeSignOut = vi.fn((_hook: () => void) => unregister);
    mocks.auth.mockReturnValue({ user: { id: "a" }, capabilities: {}, loading: false, registerBeforeSignOut });
    mocks.mine.mockReturnValue(new Promise(() => {}));
    const { unmount } = render(<DayProvider><SwimmingSessionPicker /></DayProvider>);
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
    render(<DayProvider><SwimmingSessionPicker /></DayProvider>);
    const picker = screen.getByRole("combobox", { name: "Current session" });
    await screen.findByRole("option", { name: /Tuesday · 9:00 AM-11:00 AM/ });
    const afternoon = screen.getByRole<HTMLOptionElement>("option", { name: /Tuesday · 1:00 PM-3:00 PM · Blue/ });
    fireEvent.change(picker, { target: { value: afternoon.value } });
    expect(getCurrentSessionId()).toBe("late");
    expect(getSelectedDay()).toBe("Tu");
    const red = screen.getByRole<HTMLOptionElement>("option", { name: /Red · red-b/ });
    fireEvent.change(picker, { target: { value: red.value } });
    expect(getCurrentSessionId()).toBe("red-b");
});
