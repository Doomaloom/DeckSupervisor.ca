import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { installLocalStorage } from "../../../test/storage";
import Rosters from "./Rosters.component";
const state = vi.hoisted(() => ({ currentTeamId: "team", showAppNotice: vi.fn() }));
vi.mock("../../../app/providers/AuthContext", () => ({
    useAuth: () => ({
        isGuest: false,
        user: { id: "user-1" },
        capabilities: {
            accountId: "user-1",
            emailConfirmed: true,
            roles: [
                {
                    role: "programmer",
                    programId: "00000000-0000-0000-0000-000000005001",
                    scopes: [{ centreId: "centre" }],
                },
            ],
        },
    }),
}));
vi.mock("../../../app/providers/DayContext", () => ({ useDay: () => ({ selectedDay: "Mo" }) }));
vi.mock("../../../app/hooks/useCurrentSession", () => ({
    useCurrentSession: () => ({ access: { mode: "none" }, sessionId: "", session: null }),
}));
vi.mock("../../../app/hooks/useCurrentTeam", () => ({
    useCurrentTeam: () => ({ currentTeamId: state.currentTeamId, currentTeam: { name: "Aquatics" } }),
}));
vi.mock("../../../app/hooks/useCurrentTerm", () => ({
    useCurrentTerm: () => ({ currentTerm: { key: "fall:2026", label: "Fall 2026" } }),
}));
vi.mock("../../../lib/browser/appNotice", () => ({ showAppNotice: state.showAppNotice }));
vi.mock("./hooks/useRosterData", () => ({
    useRosterData: () => ({ students: [], rosters: [], instructorOptions: [], setStudents: vi.fn() }),
}));
vi.mock("./hooks/useCustomRosters", () => ({
    useCustomRosters: () => ({
        customRosters: [],
        saveCustomRosters: vi.fn(),
        updateCustomRosterLevel: vi.fn(),
    }),
}));
beforeEach(() => {
    installLocalStorage();
    window.sessionStorage.clear();
    state.currentTeamId = "team";
    vi.clearAllMocks();
});
it("requires a team before showing full-time rosters", () => {
    state.currentTeamId = "";
    render(<Rosters />);
    expect(screen.getByText(/Select a team/)).toBeVisible();
});
it("validates requests, ignores old unscoped data and keeps changes in the current view", async () => {
    const user = userEvent.setup();
    const key = "cob:full-time-request-list:team:fall:2026";
    const previous = JSON.stringify([
        { id: "old", firstName: "Other", lastName: "Person", instructor: "Coach A", phone: "5550123456" },
    ]);
    window.sessionStorage.setItem(key, previous);
    const { unmount } = render(<Rosters />);
    await user.click(screen.getByRole("button", { name: "Request List" }));
    expect(screen.queryByDisplayValue("Other")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Add Request" }));
    expect(state.showAppNotice).toHaveBeenCalledWith(expect.stringContaining("Enter first name"), "error");
    await user.type(screen.getByPlaceholderText("First name"), "Sam");
    await user.type(screen.getByPlaceholderText("Last name"), "River");
    await user.type(screen.getByPlaceholderText("Phone number"), "5551234567");
    await user.type(screen.getByPlaceholderText("Requested instructor"), "Alex");
    await user.click(screen.getByRole("button", { name: "Add Request" }));
    expect(screen.getAllByDisplayValue("Sam")).toHaveLength(1);
    expect(window.sessionStorage.getItem(key)).toBe(previous);
    expect(window.localStorage.getItem(key)).toBeNull();
    unmount();
    render(<Rosters />);
    await user.click(screen.getByRole("button", { name: "Request List" }));
    expect(screen.queryByDisplayValue("Sam")).toBeNull();
});
