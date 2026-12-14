import { getSessionLabel } from "./Team.session";
import type { useTeamLogic } from "./Team.logic";

type TeamMemberViewProps = {
    viewModel: Extract<ReturnType<typeof useTeamLogic>, { view: "ready" }>;
};

function TeamMemberView({ viewModel }: TeamMemberViewProps) {
    const {
        memberTeams,
        shareSessionId,
        setShareSessionId,
        shareableSessions,
        shareMemberId,
        setShareMemberId,
        shareMembers,
        shareDate,
        setShareDate,
        shareAllowEdits,
        setShareAllowEdits,
        handleShareSession,
        loading,
        shareMessage,
    } = viewModel;
    return (
        <div
            id="team-page"
            data-component="team-page"
            className="mx-auto flex w-full max-w-5xl flex-col gap-6"
        >
            <div className="rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-md">
                <h2 className="text-2xl font-semibold">My Team</h2>
                <p className="mt-2 text-sm text-secondary/70">
                    View your teams and share sessions when you need
                    coverage.
                </p>
            </div>

            <div className="rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-md">
                <h3 className="text-lg font-semibold">Teams</h3>
                {memberTeams.length === 0
                    ? (
                        <p className="mt-3 text-sm text-secondary/70">
                            No team memberships found.
                        </p>
                    )
                    : (
                        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
                            {memberTeams.map((team) => (
                                <div
                                    key={team.id}
                                    className="rounded-2xl border border-secondary/20 bg-bg p-4"
                                >
                                    <p className="font-semibold text-secondary max-lg:break-words">
                                        {team.name}
                                    </p>
                                    {team.available_locations?.length
                                        ? (
                                            <p className="text-xs text-secondary/70 max-lg:break-words">
                                                Locations:{" "}
                                                {team.available_locations
                                                    .join(", ")}
                                            </p>
                                        )
                                        : null}
                                </div>
                            ))}
                        </div>
                    )}
            </div>

            <div className="rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-md">
                <h3 className="text-lg font-semibold">Share a session</h3>
                <p className="mt-2 text-sm text-secondary/70">
                    Share a session for a specific date with a teammate
                    covering your shift.
                </p>
                <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                    <label className="flex flex-col gap-2 text-sm font-semibold text-secondary">
                        Session
                        <select
                            className="rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-sm text-secondary max-lg:min-h-11 max-lg:text-base"
                            value={shareSessionId}
                            onChange={(event) =>
                                setShareSessionId(event.target.value)}
                        >
                            <option value="">Select a session</option>
                            {shareableSessions.map((session) => (
                                <option key={session.id} value={session.id}>
                                    {getSessionLabel(session)}
                                </option>
                            ))}
                        </select>
                    </label>
                    <label className="flex flex-col gap-2 text-sm font-semibold text-secondary">
                        Teammate
                        <select
                            className="rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-sm text-secondary max-lg:min-h-11 max-lg:text-base"
                            value={shareMemberId}
                            onChange={(event) =>
                                setShareMemberId(event.target.value)}
                        >
                            <option value="">Select a teammate</option>
                            {shareMembers.map((member) => (
                                <option
                                    key={member.user_id}
                                    value={member.user_id}
                                >
                                    {member.profiles?.first_name}{" "}
                                    {member.profiles?.last_name}
                                </option>
                            ))}
                        </select>
                    </label>
                    <label className="flex flex-col gap-2 text-sm font-semibold text-secondary">
                        Share Date
                        <input
                            className="rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-sm text-secondary max-lg:min-h-11 max-lg:text-base"
                            type="date"
                            value={shareDate}
                            onChange={(event) =>
                                setShareDate(event.target.value)}
                        />
                    </label>
                    <label className="flex items-center gap-2 text-sm font-semibold text-secondary max-lg:min-h-11">
                        <input
                            className="max-lg:h-5 max-lg:w-5"
                            type="checkbox"
                            checked={shareAllowEdits}
                            onChange={(event) =>
                                setShareAllowEdits(event.target.checked)}
                        />
                        Allow roster edits
                    </label>
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-3">
                    <button
                        type="button"
                        className="rounded-2xl bg-secondary px-4 py-2 text-sm font-semibold text-accent transition hover:-translate-y-0.5 hover:bg-accent hover:text-secondary max-lg:min-h-11"
                        onClick={handleShareSession}
                        disabled={loading}
                    >
                        Share Session
                    </button>
                    {shareMessage
                        ? (
                            <span className="text-sm font-semibold text-secondary">
                                {shareMessage}
                            </span>
                        )
                        : null}
                </div>
            </div>
        </div>
    );
}

export default TeamMemberView;
