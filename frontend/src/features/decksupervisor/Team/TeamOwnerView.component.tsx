import AccountSearch from "../accounts/AccountSearch";

import { searchInvitableProfiles } from "../../../lib/serverApi";

import { setCurrentTeamId } from "../../../lib/storage/teamStorage";
import type { useTeamLogic } from "./Team.logic";

type TeamOwnerViewProps = {
    viewModel: Extract<ReturnType<typeof useTeamLogic>, { view: "view2" }>;
};

function TeamOwnerView({ viewModel }: TeamOwnerViewProps) {
    const {
        teamName,
        setTeamName,
        locationsInput,
        setLocationsInput,
        handleCreateTeam,
        loading,
        message,
        teams,
        activeTeamId,
        setActiveTeamId,
        handleUpdateLocations,
        memberIds,
        invitedIds,
        handleInvite,
        invites,
        handleRevokeInvite,
        members,
        user,
        handleRemoveMember,
    } = viewModel;
    return (
        <div
            id="team-page"
            data-component="team-page"
            className="mx-auto flex w-full max-w-6xl flex-col gap-6"
        >
            <div className="rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-md">
                <h2 className="text-2xl font-semibold">Teams</h2>
                <p className="mt-2 text-sm text-secondary/70">
                    Create teams and invite part-time staff.
                </p>
            </div>

            <div className="rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-md">
                <h3 className="text-lg font-semibold">Create a team</h3>
                <div className="mt-4 flex flex-wrap gap-3">
                    <input
                        className="flex-1 rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-sm text-secondary max-sm:min-w-0 max-sm:basis-full max-lg:min-h-11 max-lg:text-base"
                        value={teamName}
                        onChange={(event) => setTeamName(event.target.value)}
                        placeholder="Team name"
                    />
                    <input
                        className="flex-1 rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-sm text-secondary max-sm:min-w-0 max-sm:basis-full max-lg:min-h-11 max-lg:text-base"
                        value={locationsInput}
                        onChange={(event) =>
                            setLocationsInput(event.target.value)}
                        placeholder="Locations (comma separated)"
                    />
                    <button
                        type="button"
                        className="rounded-2xl bg-primary px-4 py-2 text-sm font-semibold text-white transition hover:-translate-y-0.5 hover:bg-secondary max-lg:min-h-11"
                        onClick={handleCreateTeam}
                        disabled={loading}
                    >
                        Create
                    </button>
                </div>
                {message
                    ? (
                        <p className="mt-2 text-sm font-semibold text-secondary">
                            {message}
                        </p>
                    )
                    : null}
            </div>

            {teams.length === 0
                ? (
                    <div className="rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-md">
                        <p className="text-sm text-secondary/70">
                            No teams created yet.
                        </p>
                    </div>
                )
                : (
                    <div className="rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-md">
                        <h3 className="text-lg font-semibold">Manage team</h3>
                        <div className="mt-3 flex flex-wrap items-center gap-3">
                            <select
                                className="rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-sm text-secondary max-lg:min-w-0 max-lg:max-w-full max-lg:min-h-11 max-lg:text-base"
                                value={activeTeamId}
                                onChange={(event) => {
                                    const nextId = event.target.value;
                                    setActiveTeamId(nextId);
                                    setCurrentTeamId(nextId);
                                }}
                            >
                                {teams.map((team) => (
                                    <option key={team.id} value={team.id}>
                                        {team.name}
                                    </option>
                                ))}
                            </select>
                        </div>

                        <div className="mt-4 flex flex-wrap items-center gap-3">
                            <input
                                className="flex-1 rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-sm text-secondary max-sm:min-w-0 max-sm:basis-full max-lg:min-h-11 max-lg:text-base"
                                value={locationsInput}
                                onChange={(event) =>
                                    setLocationsInput(event.target.value)}
                                placeholder="Locations (comma separated)"
                            />
                            <button
                                type="button"
                                className="rounded-2xl bg-secondary px-4 py-2 text-sm font-semibold text-accent transition hover:-translate-y-0.5 hover:bg-accent hover:text-secondary max-lg:min-h-11"
                                onClick={handleUpdateLocations}
                                disabled={loading || !activeTeamId}
                            >
                                Update Locations
                            </button>
                        </div>

                        <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2">
                            <div>
                                <h4 className="text-base font-semibold">
                                    Invite by name
                                </h4>
                                <AccountSearch
                                    key={activeTeamId}
                                    label="Search staff to invite"
                                    disabled={loading || !activeTeamId}
                                    search={async (query) =>
                                        (await searchInvitableProfiles(
                                            activeTeamId,
                                            query,
                                        ))
                                            .results}
                                    renderAction={(result) => {
                                        const alreadyMember = memberIds.has(
                                            result.id,
                                        );
                                        const alreadyInvited = invitedIds.has(
                                            result.id,
                                        );
                                        return (
                                            <button
                                                type="button"
                                                className="mt-2 rounded-lg border border-secondary/40 px-3 py-1 text-sm font-semibold text-secondary disabled:opacity-60 max-lg:min-h-11"
                                                onClick={() =>
                                                    void handleInvite(result)}
                                                disabled={loading ||
                                                    alreadyMember ||
                                                    alreadyInvited}
                                            >
                                                {alreadyMember
                                                    ? "Already in team"
                                                    : alreadyInvited
                                                        ? "Invite sent"
                                                        : "Invite"}
                                            </button>
                                        );
                                    }}
                                />
                            </div>

                            <div>
                                <h4 className="text-base font-semibold">
                                    Pending invites
                                </h4>
                                {invites.length === 0
                                    ? (
                                        <p className="mt-3 text-sm text-secondary/70">
                                            No pending invites.
                                        </p>
                                    )
                                    : (
                                        <div className="mt-3 flex flex-col gap-3">
                                            {invites.map((invite) => (
                                                <div
                                                    key={invite.id}
                                                    className="rounded-2xl border border-secondary/20 bg-bg p-3"
                                                >
                                                    <p className="font-semibold text-secondary max-lg:break-words">
                                                        {invite.profiles
                                                            ?.first_name}{" "}
                                                        {invite.profiles
                                                            ?.last_name}
                                                    </p>
                                                    <p className="text-xs text-secondary/70 max-lg:break-words">
                                                        {invite.profiles?.email}
                                                    </p>
                                                    <button
                                                        type="button"
                                                        className="mt-2 rounded-lg border border-danger/60 px-3 py-1 text-sm font-semibold text-danger transition hover:-translate-y-0.5 hover:bg-danger hover:text-accent max-lg:min-h-11"
                                                        onClick={() =>
                                                            void handleRevokeInvite(
                                                                invite,
                                                            )}
                                                        disabled={loading}
                                                    >
                                                        Revoke
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                    )}

                                <h4 className="mt-6 text-base font-semibold">
                                    Team members
                                </h4>
                                {members.length === 0
                                    ? (
                                        <p className="mt-3 text-sm text-secondary/70">
                                            No members yet.
                                        </p>
                                    )
                                    : (
                                        <div className="mt-3 flex flex-col gap-3">
                                            {members.map((member) => {
                                                const isSelf =
                                                    member.user_id === user?.id;
                                                return (
                                                    <div
                                                        key={member.user_id}
                                                        className="rounded-2xl border border-secondary/20 bg-bg p-3"
                                                    >
                                                        <p className="font-semibold text-secondary max-lg:break-words">
                                                            {member.profiles
                                                                ?.first_name}
                                                            {" "}
                                                            {member.profiles
                                                                ?.last_name}
                                                        </p>
                                                        <p className="text-xs text-secondary/70 max-lg:break-words">
                                                            {member.profiles
                                                                ?.email}
                                                        </p>
                                                        <button
                                                            type="button"
                                                            className="mt-2 rounded-lg border border-secondary/40 px-3 py-1 text-sm font-semibold text-secondary transition hover:-translate-y-0.5 hover:bg-accent disabled:cursor-not-allowed disabled:opacity-60 max-lg:min-h-11"
                                                            onClick={() =>
                                                                void handleRemoveMember(
                                                                    member,
                                                                )}
                                                            disabled={loading ||
                                                                isSelf}
                                                        >
                                                            {isSelf
                                                                ? "Owner"
                                                                : "Remove"}
                                                        </button>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}
                            </div>
                        </div>
                    </div>
                )}
        </div>
    );
}

export default TeamOwnerView;
