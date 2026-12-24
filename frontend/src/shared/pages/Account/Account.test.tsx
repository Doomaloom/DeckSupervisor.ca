import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import Account from "./Account.component";
const mocks = vi.hoisted(() => ({ workflowCapabilities: { supervisor: true }, completeProfile: vi.fn(), fetchAccountData: vi.fn(), acceptTeamInvite: vi.fn(), declineTeamInvite: vi.fn(), isGuest: false, user: { id: "staff" } as {
        id: string;
    } | null, profile: { first_name: "Alex", last_name: "River", location: "Pool" } }));
vi.mock("../../../app/providers/AuthContext", () => ({ useAuth: () => mocks }));
vi.mock("../../../lib/serverApi", () => mocks);
beforeEach(() => { mocks.isGuest = false; mocks.user = { id: "staff" }; mocks.fetchAccountData.mockReset().mockResolvedValue({ invites: [], memberships: [] }); mocks.completeProfile.mockReset().mockResolvedValue(true); mocks.acceptTeamInvite.mockReset().mockResolvedValue(undefined); });
function setup() { render(<MemoryRouter><Account /></MemoryRouter>); }
it("offers sign-in in guest mode without loading private data", () => { mocks.isGuest = true; mocks.user = null; setup(); expect(screen.getByRole("link", { name: "Go to Sign In" })).toHaveAttribute("href", "/sign-in"); expect(mocks.fetchAccountData).not.toHaveBeenCalled(); });
it("saves the profile and rejects missing required names", async () => {
    const user = userEvent.setup();
    setup();
    await user.clear(screen.getByPlaceholderText("First name"));
    await user.type(screen.getByPlaceholderText("First name"), "Sam");
    await user.click(screen.getByRole("button", { name: "Save Profile" }));
    expect(mocks.completeProfile).toHaveBeenCalledWith("Sam", "River", "Pool");
    await user.clear(screen.getByPlaceholderText("First name"));
    await user.click(screen.getByRole("button", { name: "Save Profile" }));
    expect(screen.getByText("Please enter your first and last name.")).toBeVisible();
    expect(mocks.completeProfile).toHaveBeenCalledOnce();
});
it("explicitly clears the location when the user empties the field", async () => {
    const user = userEvent.setup();
    setup();
    await user.clear(screen.getByPlaceholderText("Default work location"));
    await user.click(screen.getByRole("button", { name: "Save Profile" }));
    expect(mocks.completeProfile).toHaveBeenCalledWith("Alex", "River", null);
});
it("shows an error instead of success when the profile save fails", async () => {
    mocks.completeProfile.mockResolvedValue(false);
    const user = userEvent.setup();
    setup();
    await user.clear(screen.getByPlaceholderText("First name"));
    await user.type(screen.getByPlaceholderText("First name"), "Sam");
    await user.click(screen.getByRole("button", { name: "Save Profile" }));
    expect(await screen.findByText("Could not save your profile. Please try again.")).toBeVisible();
    expect(screen.queryByText("Profile updated.")).not.toBeInTheDocument();
});
it("accepts an invite and refreshes memberships", async () => {
    mocks.fetchAccountData.mockResolvedValueOnce({ invites: [{ id: "invite", team_id: "team", status: "pending", teams: { name: "Aquatics" } }], memberships: [] });
    setup();
    await userEvent.setup().click(await screen.findByRole("button", { name: "Accept" }));
    expect(mocks.acceptTeamInvite).toHaveBeenCalledWith("invite");
    expect(await screen.findByText(/No pending invites/)).toBeVisible();
});

it("opts in to instructor search only on an explicit profile save", async () => {
    const user = userEvent.setup();
    setup();
    const checkbox = screen.getByRole("checkbox", { name: /Search for accounts/ });
    expect(checkbox).not.toBeChecked();
    await user.click(checkbox);
    expect(mocks.completeProfile).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Save Profile" }));
    expect(mocks.completeProfile).toHaveBeenCalledWith("Alex", "River", "Pool", true);
});
