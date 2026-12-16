// Characterization tests: pin CURRENT Team page behaviour per role (guest, part-time, full-time)
// before Team.component / Team.logic are split.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import TeamPage from "./Team.component";

const mocks = vi.hoisted(() => ({
    auth: {
        accountType: "full_time",
        isGuest: false,
        user: { id: "owner" } as { id: string } | null,
    },
    fetchOwnedTeams: vi.fn(),
    fetchMemberTeams: vi.fn(),
    fetchMySessions: vi.fn(),
    fetchTeamDetails: vi.fn(),
    fetchTeamMembers: vi.fn(),
    createTeam: vi.fn(),
    updateTeam: vi.fn(),
    createTeamInvite: vi.fn(),
    revokeTeamInvite: vi.fn(),
    removeTeamMember: vi.fn(),
    createSessionShare: vi.fn(),
    searchInvitableProfiles: vi.fn(),
    setCurrentTeamId: vi.fn(),
    clearCurrentTeamId: vi.fn(),
}));
vi.mock("../../../app/providers/AuthContext", () => ({ useAuth: () => mocks.auth }));
vi.mock("../../../lib/serverApi", () => mocks);
vi.mock("../../../lib/storage/teamStorage", () => ({
    setCurrentTeamId: mocks.setCurrentTeamId,
    clearCurrentTeamId: mocks.clearCurrentTeamId,
}));

const person = (first: string) => ({
    first_name: first,
    last_name: "Person",
    email: `${first.toLowerCase()}@example.invalid`,
});
const renderPage = () =>
    render(
        <MemoryRouter>
            <TeamPage />
        </MemoryRouter>,
    );
const apiCalls = () =>
    Object.entries(mocks)
        .filter(([name, fn]) =>
            name !== "auth" && name !== "setCurrentTeamId" &&
            name !== "clearCurrentTeamId" &&
            (fn as ReturnType<typeof vi.fn>).mock.calls.length > 0
        )
        .map(([name]) => name);

beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.accountType = "full_time";
    mocks.auth.isGuest = false;
    mocks.auth.user = { id: "owner" };
    mocks.fetchOwnedTeams.mockResolvedValue({
        teams: [
            { id: "team-a", name: "Team A", available_locations: ["Pool 1", "Pool 2"] },
            { id: "team-b", name: "Team B" },
        ],
    });
    mocks.fetchTeamDetails.mockResolvedValue({
        invites: [{
            id: "inv-1",
            invitee_id: "u-inv",
            status: "pending",
            profiles: person("Invited"),
        }],
        members: [
            { user_id: "owner", role: "owner", profiles: person("Owner") },
            { user_id: "u-mem", role: "member", profiles: person("Member") },
        ],
    });
    mocks.fetchMemberTeams.mockResolvedValue({
        teams: [
            { team_id: "t1", teams: { id: "t1", name: "Member Team", available_locations: ["East", "West"] } },
            { team_id: "t2", teams: null },
        ],
    });
    mocks.fetchMySessions.mockResolvedValue({
        sessions: [
            {
                id: "s-team",
                team_id: "t1",
                session_day: "Mo",
                session_season: "Fall",
                session_year: 2026,
                start_date: "2026-09-14",
                end_date: null,
                session_start_time24: "18:00",
                session_end_time24: "19:00",
            },
            {
                id: "s-solo",
                team_id: null,
                session_day: "Tu",
                session_season: "Fall",
                session_year: 2026,
                start_date: "2026-09-15",
                end_date: null,
                session_start_time24: null,
                session_end_time24: null,
            },
        ],
    });
    mocks.fetchTeamMembers.mockResolvedValue({
        members: [
            { user_id: "owner", role: "owner", profiles: person("Owner") },
            { user_id: "u-mate", role: "member", profiles: person("Mate") },
        ],
    });
    mocks.createSessionShare.mockResolvedValue({});
    mocks.updateTeam.mockResolvedValue({});
    mocks.revokeTeamInvite.mockResolvedValue({});
    mocks.removeTeamMember.mockResolvedValue({});
});

describe("guest", () => {
    it("shows the sign-in prompt and makes no team request", async () => {
        mocks.auth.isGuest = true;
        mocks.auth.user = null;
        renderPage();
        expect(screen.getByText("Sign in to manage teams")).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Go to Sign In" })).toHaveAttribute(
            "href",
            "/sign-in",
        );
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(apiCalls()).toEqual([]);
        expect(mocks.setCurrentTeamId).not.toHaveBeenCalled();
    });
});

describe("part-time member", () => {
    beforeEach(() => {
        mocks.auth.accountType = "part_time";
    });

    it("lists member teams and shares a session with a teammate", async () => {
        renderPage();
        await screen.findByText("Member Team");
        expect(screen.getByText("Locations: East, West")).toBeInTheDocument();
        expect(mocks.fetchOwnedTeams).not.toHaveBeenCalled();
        expect(mocks.fetchTeamDetails).not.toHaveBeenCalled();
        const [sessionSelect, mateSelect] = screen.getAllByRole("combobox") as HTMLSelectElement[];
        await waitFor(() => expect(sessionSelect.options.length).toBe(2));
        expect(Array.from(sessionSelect.options).map((o) => o.value)).toEqual(["", "s-team"]);
        expect(sessionSelect.options[1].textContent).toBe("Monday Fall 2026 | 6:00 PM-7:00 PM");
        fireEvent.change(sessionSelect, { target: { value: "s-team" } });
        await waitFor(() => expect(mocks.fetchTeamMembers).toHaveBeenCalledWith("t1"));
        await waitFor(() =>
            expect(Array.from(mateSelect.options).map((o) => o.value)).toEqual(["", "u-mate"])
        );
        fireEvent.change(mateSelect, { target: { value: "u-mate" } });
        fireEvent.change(screen.getByLabelText("Share Date"), { target: { value: "2026-10-01" } });
        fireEvent.click(screen.getByLabelText("Allow roster edits"));
        fireEvent.click(screen.getByRole("button", { name: "Share Session" }));
        await screen.findByText("Session shared.");
        expect(mocks.createSessionShare).toHaveBeenCalledWith({
            session_id: "s-team",
            share_date: "2026-10-01",
            shared_with: "u-mate",
            allow_roster_edits: true,
        });
        expect(mateSelect).toHaveValue("");
    });

    it("asks for a session, teammate and date before sharing", async () => {
        renderPage();
        await screen.findByText("Member Team");
        fireEvent.click(screen.getByRole("button", { name: "Share Session" }));
        expect(await screen.findByText("Select a session, teammate, and date.")).toBeInTheDocument();
        expect(mocks.createSessionShare).not.toHaveBeenCalled();
    });

    it("shows the share failure message from the server", async () => {
        mocks.createSessionShare.mockRejectedValue(new Error("Not allowed"));
        renderPage();
        await screen.findByText("Member Team");
        const [sessionSelect, mateSelect] = screen.getAllByRole("combobox") as HTMLSelectElement[];
        await waitFor(() => expect(sessionSelect.options.length).toBe(2));
        fireEvent.change(sessionSelect, { target: { value: "s-team" } });
        await waitFor(() => expect(mateSelect.options.length).toBe(2));
        fireEvent.change(mateSelect, { target: { value: "u-mate" } });
        fireEvent.click(screen.getByRole("button", { name: "Share Session" }));
        expect(await screen.findByText("Not allowed")).toBeInTheDocument();
    });
});

describe("full-time owner", () => {
    it("loads owned teams, selects the first, publishes it and shows its invites and members", async () => {
        renderPage();
        await screen.findByText("Pending invites");
        // the load effect depends on activeTeamId, so selecting the first team loads once more
        expect(mocks.fetchOwnedTeams).toHaveBeenCalledTimes(2);
        expect(mocks.fetchMemberTeams).not.toHaveBeenCalled();
        expect(mocks.setCurrentTeamId).toHaveBeenCalledWith("team-a");
        await waitFor(() => expect(mocks.fetchTeamDetails).toHaveBeenCalledWith("team-a"));
        expect(await screen.findByText("Invited Person")).toBeInTheDocument();
        expect(screen.getByText("Member Person")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Owner" })).toBeDisabled();
        expect(screen.getByRole("button", { name: "Remove" })).toBeEnabled();
        expect(screen.getAllByPlaceholderText("Locations (comma separated)")[1]).toHaveValue("Pool 1, Pool 2");
    });

    it("switching teams stores the new current team and reloads its details", async () => {
        renderPage();
        await screen.findByText("Invited Person");
        mocks.setCurrentTeamId.mockClear();
        fireEvent.change(screen.getByRole("combobox"), { target: { value: "team-b" } });
        expect(mocks.setCurrentTeamId).toHaveBeenCalledWith("team-b");
        await waitFor(() => expect(mocks.fetchTeamDetails).toHaveBeenCalledWith("team-b"));
        await waitFor(() =>
            expect(screen.getAllByPlaceholderText("Locations (comma separated)")[1]).toHaveValue("")
        );
    });

    it("updates locations as a trimmed list and reports success", async () => {
        renderPage();
        await screen.findByText("Invited Person");
        fireEvent.change(screen.getAllByPlaceholderText("Locations (comma separated)")[1], {
            target: { value: " A , ,B ,, C" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Update Locations" }));
        await screen.findByText("Locations updated.");
        expect(mocks.updateTeam).toHaveBeenCalledWith("team-a", { available_locations: ["A", "B", "C"] });
    });

    it("creates a team, makes it current and clears the name", async () => {
        mocks.createTeam.mockResolvedValue({
            team: { id: "team-c", name: "Team C", available_locations: ["X"] },
        });
        const initial = { teams: [{ id: "team-a", name: "Team A" }] };
        mocks.fetchOwnedTeams.mockResolvedValueOnce(initial).mockResolvedValue({
            teams: [...initial.teams, { id: "team-c", name: "Team C" }],
        });
        renderPage();
        await screen.findByText("Invited Person");
        fireEvent.change(screen.getByPlaceholderText("Team name"), { target: { value: " Team C " } });
        fireEvent.change(screen.getAllByPlaceholderText("Locations (comma separated)")[0], {
            target: { value: "X, Y" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Create" }));
        await screen.findByText("Team created.");
        expect(mocks.createTeam).toHaveBeenCalledWith({ name: "Team C", available_locations: ["X", "Y"] });
        expect(mocks.setCurrentTeamId).toHaveBeenLastCalledWith("team-c");
        expect(screen.getByPlaceholderText("Team name")).toHaveValue("");
        expect(screen.getByRole("combobox")).toHaveValue("team-c");
    });

    it("does not create a team without a name", async () => {
        renderPage();
        await screen.findByText("Invited Person");
        fireEvent.click(screen.getByRole("button", { name: "Create" }));
        expect(mocks.createTeam).not.toHaveBeenCalled();
    });

    it("revokes an invite and removes a member, updating the lists", async () => {
        renderPage();
        const invited = (await screen.findByText("Invited Person")).closest("div")!;
        fireEvent.click(within(invited).getByRole("button", { name: "Revoke" }));
        await waitFor(() => expect(screen.queryByText("Invited Person")).toBeNull());
        expect(mocks.revokeTeamInvite).toHaveBeenCalledWith("inv-1");
        expect(screen.getByText("No pending invites.")).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Remove" }));
        await waitFor(() => expect(screen.queryByText("Member Person")).toBeNull());
        expect(mocks.removeTeamMember).toHaveBeenCalledWith("team-a", "u-mem");
    });

    it("shows the error message when revoking fails and keeps the invite", async () => {
        mocks.revokeTeamInvite.mockRejectedValue(new Error("Nope"));
        renderPage();
        const invited = (await screen.findByText("Invited Person")).closest("div")!;
        fireEvent.click(within(invited).getByRole("button", { name: "Revoke" }));
        expect(await screen.findByText("Nope")).toBeInTheDocument();
        expect(screen.getByText("Invited Person")).toBeInTheDocument();
    });

    it("with no owned teams clears the stored current team and shows the empty state", async () => {
        mocks.fetchOwnedTeams.mockResolvedValue({ teams: [] });
        renderPage();
        await screen.findByText("No teams created yet.");
        expect(mocks.clearCurrentTeamId).toHaveBeenCalledTimes(1);
        expect(mocks.setCurrentTeamId).not.toHaveBeenCalled();
        expect(mocks.fetchTeamDetails).not.toHaveBeenCalled();
    });
});

describe("page identity and loading guards", () => {
    it("keeps the team-page anchor on the sign-in prompt for guests", () => {
        mocks.auth.isGuest = true;
        mocks.auth.user = null;
        const { container } = renderPage();
        const root = container.querySelector("#team-page");
        expect(root).not.toBeNull();
        expect(root).toHaveAttribute("data-component", "team-page");
    });

    it("resets the invite search when the active team changes", async () => {
        mocks.searchInvitableProfiles.mockResolvedValue({
            results: [{ id: "staff", ...person("Alex") }],
        });
        renderPage();
        await screen.findByText("Invited Person");
        const input = screen.getByLabelText("Search staff to invite");
        fireEvent.change(input, { target: { value: "Alex" } });
        fireEvent.click(screen.getByRole("button", { name: "Search" }));
        expect(await screen.findByRole("button", { name: "Invite" })).toBeInTheDocument();
        expect(input).toHaveValue("Alex");
        fireEvent.change(screen.getByRole("combobox"), { target: { value: "team-b" } });
        await waitFor(() => expect(mocks.fetchTeamDetails).toHaveBeenCalledWith("team-b"));
        expect(screen.getByLabelText("Search staff to invite")).toHaveValue("");
        expect(screen.queryByRole("button", { name: "Invite" })).toBeNull();
    });

    it("disables the member share button while a share is in flight", async () => {
        mocks.auth.accountType = "part_time";
        let finish: (value: unknown) => void = () => {};
        mocks.createSessionShare.mockReturnValue(new Promise((resolve) => (finish = resolve)));
        renderPage();
        await screen.findByText("Member Team");
        const [sessionSelect, mateSelect] = screen.getAllByRole("combobox") as HTMLSelectElement[];
        await waitFor(() => expect(sessionSelect.options.length).toBe(2));
        fireEvent.change(sessionSelect, { target: { value: "s-team" } });
        await waitFor(() => expect(mateSelect.options.length).toBe(2));
        fireEvent.change(mateSelect, { target: { value: "u-mate" } });
        const button = screen.getByRole("button", { name: "Share Session" });
        expect(button).toBeEnabled();
        fireEvent.click(button);
        await waitFor(() => expect(button).toBeDisabled());
        finish({});
        await screen.findByText("Session shared.");
        expect(button).toBeEnabled();
    });
});
