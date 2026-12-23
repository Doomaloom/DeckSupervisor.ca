import { act, render, screen, waitFor } from "@testing-library/react";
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
    readSwimmingTeamPage: vi.fn(),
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
    readSwimmingTeamPage: mockApi.readSwimmingTeamPage,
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
    // Exercise the compatibility path when an older server ignores include=management.
    mockApi.readSwimmingTeamPage.mockReset().mockResolvedValue({ teams: [] });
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
    const management = {
        can_manage: true,
        teams: [
            { id: "team-1", name: "Cedar", owner: true },
            { id: "team-2", name: "North", owner: false },
        ],
        centres: [{ id: "c1", name: "Cedar Pool" }],
        panel: {
            team_id: "team-1",
            members: [{ account_id: "inst-1", first_name: "Jordan", last_name: "Swim" }],
            invites: [{ id: "invite-1", invitee_account_id: "acct-9" }],
        },
    };

    it("uses one fresh read when opening a team and one after each change", async () => {
        const user = userEvent.setup();
        mockApi.readSwimmingTeamPage
            .mockResolvedValueOnce({ management })
            .mockResolvedValueOnce({
                management: { ...management, panel: { ...management.panel, invites: [] } },
            });
        renderTeams("prog-1", true);
        await user.click(await screen.findByRole("button", { name: "Revoke invitation" }));
        await screen.findByText("Pending invitations (0)");
        expect(mockApi.revokeTeamInvite).toHaveBeenCalledExactlyOnceWith("invite-1");
        expect(mockApi.readSwimmingTeamPage.mock.calls).toEqual([
            ["prog-1", true, ""],
            ["prog-1", true, ""],
        ]);
        expect(mockApi.readOwnedTeams).not.toHaveBeenCalled();
        expect(mockApi.readMemberTeams).not.toHaveBeenCalled();
        expect(mockApi.readTeamMembers).not.toHaveBeenCalled();
        expect(mockApi.readTeamDetails).not.toHaveBeenCalled();
    });

    it("keeps an invitation after a denied revoke and refreshes only on manual reload", async () => {
        const user = userEvent.setup();
        mockApi.readSwimmingTeamPage.mockResolvedValue({ management });
        mockApi.revokeTeamInvite.mockRejectedValueOnce(new Error("Private details"));
        renderTeams("prog-1", true);
        expect(await screen.findByRole("button", { name: "Create team" })).toBeDisabled();
        await user.click(screen.getByRole("button", { name: "Revoke invitation" }));
        expect(await screen.findByText(/Could not save this change/)).toBeVisible();
        expect(screen.queryByText("Private details")).not.toBeInTheDocument();
        expect(screen.getByText("Pending invitations (1)")).toBeVisible();
        expect(mockApi.readSwimmingTeamPage).toHaveBeenCalledTimes(1);
        expect(mockApi.invalidateTeams).not.toHaveBeenCalled();
        await user.click(screen.getByRole("button", { name: "Reload team" }));
        expect(mockApi.readSwimmingTeamPage).toHaveBeenCalledTimes(2);
        expect(mockApi.revokeTeamInvite).toHaveBeenCalledExactlyOnceWith("invite-1");
    });

    it("hides the previous panel during a selection change and discards a late owner read on role loss", async () => {
        const user = userEvent.setup();
        let finish!: (result: unknown) => void;
        const pending = new Promise(resolve => { finish = resolve; });
        mockApi.readSwimmingTeamPage
            .mockResolvedValueOnce({ management })
            .mockReturnValueOnce(pending)
            .mockResolvedValueOnce({
                management: { can_manage: false, teams: [], centres: [], panel: null },
            });
        const view = renderTeams("prog-1", true);
        await screen.findByText("Jordan Swim");
        await user.selectOptions(screen.getByRole("combobox"), "team-2");
        expect(mockApi.readSwimmingTeamPage).toHaveBeenLastCalledWith("prog-1", true, "team-2");
        expect(screen.queryByText("Jordan Swim")).toBeNull();
        expect(screen.queryByText("Revoke invitation")).toBeNull();
        view.rerender(
            <MemoryRouter>
                <SwimmingTeams key="prog-1" userId="prog-1" canManage={false} />
            </MemoryRouter>,
        );
        await screen.findByText("You have no Swimming teams yet.");
        await act(async () => finish({ management: {
            ...management,
            teams: [management.teams[0]],
        } }));
        expect(mockApi.readSwimmingTeamPage).toHaveBeenLastCalledWith("prog-1", false, "");
        expect(screen.queryByText("Jordan Swim")).toBeNull();
        expect(screen.queryByText("Create team")).toBeNull();
    });

    it("shows a load error on denied or mismatched responses without retrying independent reads", async () => {
        const user = userEvent.setup();
        mockApi.readSwimmingTeamPage
            .mockRejectedValueOnce(Object.assign(new Error(), { status: 403 }))
            .mockResolvedValueOnce({ management });
        renderTeams("inst-1", false);
        await user.click(await screen.findByRole("button", { name: "Reload teams" }));
        await screen.findByRole("alert");
        expect(mockApi.readSwimmingTeamPage).toHaveBeenCalledTimes(2);
        expect(mockApi.readMemberTeams).not.toHaveBeenCalled();
        expect(mockApi.readOwnedTeams).not.toHaveBeenCalled();
        expect(screen.queryByText("Jordan Swim")).toBeNull();
    });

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
