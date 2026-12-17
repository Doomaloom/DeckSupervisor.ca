import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SWIMMING } from "../../../state/api/accounts/accountCapabilities";
import SwimmingTeams from "./SwimmingTeams";

const mockApi = vi.hoisted(() => ({
    createTeam: vi.fn(),
    createTeamInvite: vi.fn(),
    lookupTeamAccount: vi.fn(),
    removeTeamMember: vi.fn(),
    revokeTeamInvite: vi.fn(),
    updateTeam: vi.fn(),
    readOwnedTeams: vi.fn(),
    readMemberTeams: vi.fn(),
    readTeamDetails: vi.fn(),
    readTeamMembers: vi.fn(),
    invalidateTeams: vi.fn(),
    invalidateAccountData: vi.fn(),
}));

vi.mock("../../../lib/serverApi", async () => {
    const actual = await vi.importActual<typeof import("../../../lib/serverApi")>("../../../lib/serverApi");
    return {
        ...actual,
        createTeam: mockApi.createTeam,
        createTeamInvite: mockApi.createTeamInvite,
        lookupTeamAccount: mockApi.lookupTeamAccount,
        removeTeamMember: mockApi.removeTeamMember,
        revokeTeamInvite: mockApi.revokeTeamInvite,
        updateTeam: mockApi.updateTeam,
    };
});

vi.mock("../../../state/api/staffing/teams", () => ({
    readOwnedTeams: mockApi.readOwnedTeams,
    readMemberTeams: mockApi.readMemberTeams,
    readTeamDetails: mockApi.readTeamDetails,
    readTeamMembers: mockApi.readTeamMembers,
    invalidateTeams: mockApi.invalidateTeams,
}));

vi.mock("../../../state/api/accounts/account", () => ({
    invalidateAccountData: mockApi.invalidateAccountData,
}));

const CAMPS = "00000000-0000-0000-0000-000000005002";

function renderTeams(userId: string, canManage: boolean) {
    return render(
        <MemoryRouter>
            <SwimmingTeams key={userId} userId={userId} canManage={canManage} />
        </MemoryRouter>,
    );
}

beforeEach(() => {
    vi.clearAllMocks();
    mockApi.createTeam.mockResolvedValue({ team: { id: "team-new" } });
    mockApi.createTeamInvite.mockResolvedValue({ invite: { id: "inv-new" } });
    mockApi.lookupTeamAccount.mockResolvedValue({ account: { id: "acct-2", display_name: "Sam Swimmer" } });
    mockApi.removeTeamMember.mockResolvedValue(undefined);
    mockApi.revokeTeamInvite.mockResolvedValue(undefined);
    mockApi.updateTeam.mockResolvedValue({ team: { id: "team-1", name: "Cedar Renamed" } });
    mockApi.readOwnedTeams.mockResolvedValue({
        teams: [
            { id: "team-1", name: "Cedar Swim Team", program_id: SWIMMING, centres: ["centre-1"] },
            { id: "team-camps", name: "Cedar Camps Team", program_id: CAMPS, centres: ["centre-1"] },
        ],
        centres: [{ id: "centre-1", name: "Cedar Pool" }],
    });
    mockApi.readMemberTeams.mockResolvedValue({ teams: [] });
    mockApi.readTeamDetails.mockResolvedValue({
        invites: [{ id: "11111111-2222-3333-4444-555555555555", invitee_account_id: "acct-9" }],
    });
    mockApi.readTeamMembers.mockResolvedValue({
        members: [
            { account_id: "prog-1", first_name: "Alex", last_name: "Prog" },
            { account_id: "inst-1", first_name: "Jordan", last_name: "Swim" },
        ],
    });
});

describe("SwimmingTeams", () => {
    it("filters non-Swimming teams, creates/renames a team, looks up and invites, revokes, and removes a member", async () => {
        const user = userEvent.setup();
        renderTeams("prog-1", true);

        await screen.findByText("Edit team name");
        expect(screen.getByRole("option", { name: "Cedar Swim Team" })).toBeInTheDocument();
        expect(screen.queryByRole("option", { name: "Cedar Camps Team" })).toBeNull();
        expect(screen.getByText("Alex Prog")).toBeInTheDocument();
        expect(screen.getByText("Jordan Swim")).toBeInTheDocument();
        expect(document.body.textContent).not.toContain("@example.test");

        await user.type(screen.getByLabelText("Team name"), "North Squad");
        await user.click(screen.getByLabelText("Cedar Pool"));
        await user.click(screen.getByRole("button", { name: "Create team" }));
        await waitFor(() => expect(mockApi.createTeam).toHaveBeenCalledWith({
            name: "North Squad",
            program_id: SWIMMING,
            centre_ids: ["centre-1"],
        }));

        const renameInput = screen.getByLabelText("Edit team name");
        await user.clear(renameInput);
        await user.type(renameInput, "Cedar Renamed");
        await user.click(screen.getByRole("button", { name: "Rename team" }));
        await waitFor(() => expect(mockApi.updateTeam).toHaveBeenCalledWith("team-1", { name: "Cedar Renamed" }));

        await user.type(screen.getByLabelText("Exact account email"), "sam@example.test");
        await user.click(screen.getByRole("button", { name: "Find account" }));
        await screen.findByText("Sam Swimmer");
        expect(mockApi.lookupTeamAccount).toHaveBeenCalledWith("team-1", "sam@example.test");
        await user.click(screen.getByRole("button", { name: "Send invitation" }));
        await waitFor(() => expect(mockApi.createTeamInvite).toHaveBeenCalledWith("team-1", "acct-2"));

        await user.click(screen.getByRole("button", { name: "Revoke invitation" }));
        await waitFor(() => expect(mockApi.revokeTeamInvite).toHaveBeenCalledWith("11111111-2222-3333-4444-555555555555"));

        const removeButtons = screen.getAllByRole("button", { name: "Remove member" });
        expect(removeButtons).toHaveLength(1);
        await user.click(removeButtons[0]);
        await waitFor(() => expect(mockApi.removeTeamMember).toHaveBeenCalledWith("team-1", "inst-1"));
    });

    it("targets the pending invitation for the confirmed account and clears the match on edit", async () => {
        const user = userEvent.setup();
        mockApi.readTeamDetails.mockResolvedValueOnce({ invites: [
            { id: "first", invitee_account_id: "acct-9" },
            { id: "second", invitee_account_id: "acct-2" },
        ] });
        renderTeams("prog-1", true);
        const email = await screen.findByLabelText("Exact account email");
        await user.type(email, "sam@example.test");
        await user.click(screen.getByText("Find account"));
        await screen.findByText("Revoke pending invitation");
        expect(screen.queryByText("Send invitation")).toBeNull();
        await user.type(email, "x");
        expect(screen.queryByText("Revoke pending invitation")).toBeNull();
        await user.type(email, "{Backspace}");
        await user.click(screen.getByText("Find account"));
        await user.click(await screen.findByText("Revoke pending invitation"));
        expect(mockApi.revokeTeamInvite).toHaveBeenCalledExactlyOnceWith("second");
        await screen.findByText("Pending invitations (1)");
        expect(screen.queryByText("Revoke pending invitation")).toBeNull();
    });

    it("hides management controls for members, lets a member leave, and shows empty state when none", async () => {
        const user = userEvent.setup();
        mockApi.readMemberTeams.mockResolvedValueOnce({
            teams: [{ id: "team-1", name: "Cedar Swim Team", program_id: SWIMMING, centres: ["centre-1"] }],
        });

        const view = renderTeams("inst-1", false);
        await screen.findByText("Members (2)");
        expect(mockApi.readOwnedTeams).not.toHaveBeenCalled();
        expect(mockApi.readTeamDetails).not.toHaveBeenCalled();
        expect(screen.queryByRole("button", { name: "Create team" })).toBeNull();
        expect(screen.queryByRole("button", { name: "Rename team" })).toBeNull();
        expect(screen.queryByRole("button", { name: "Find account" })).toBeNull();

        await user.click(screen.getByRole("button", { name: "Leave team" }));
        await waitFor(() => expect(mockApi.removeTeamMember).toHaveBeenCalledWith("team-1", "inst-1"));

        mockApi.readMemberTeams.mockResolvedValueOnce({ teams: [] });
        view.rerender(
            <MemoryRouter>
                <SwimmingTeams key="inst-2" userId="inst-2" canManage={false} />
            </MemoryRouter>,
        );
        await screen.findByText("You have no Swimming teams yet.");
        expect(screen.queryByText("Cedar Swim Team")).toBeNull();
    });
});
