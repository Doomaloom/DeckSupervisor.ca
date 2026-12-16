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
    await screen.findByRole("option", { name: "Lake" });
    expect(screen.queryByRole("option", { name: "Hidden" })).toBeNull();
    fireEvent.change(picker, { target: { value: "s2" } });
    expect(getCurrentSessionId()).toBe("s2");
    expect(getSelectedDay()).toBe("Sa");
    await waitFor(() => expect(picker).toHaveValue("s2"));
});
