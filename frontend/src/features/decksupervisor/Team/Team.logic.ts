import { useEffect, useMemo, useState } from "react";

import { useAuth } from "../../../app/providers/AuthContext";

import { createSessionShare, createTeam, createTeamInvite, fetchMySessions, removeTeamMember, revokeTeamInvite, updateTeam } from "../../../lib/serverApi";

import { invalidateTeams, readMemberTeams, readOwnedTeams, readTeamDetails, readTeamMembers } from "../../../state/api/staffing/teams";

import { getTorontoDate } from "../../../lib/torontoDate";

import { clearCurrentTeamId, setCurrentTeamId } from "../../../lib/storage/teamStorage";

import type { InviteEntry, MemberEntry, ProfileResult, SessionEntry, TeamEntry } from "./Team.types";

export function useTeamLogic() {
    const { accountType, isGuest, user } = useAuth();
    const [teams, setTeams] = useState<TeamEntry[]>([]);
    const [activeTeamId, setActiveTeamId] = useState("");
    const [teamName, setTeamName] = useState("");
    const [locationsInput, setLocationsInput] = useState("");
    const [invites, setInvites] = useState<InviteEntry[]>([]);
    const [members, setMembers] = useState<MemberEntry[]>([]);
    const [loading, setLoading] = useState(false);
    const [message, setMessage] = useState("");
    const [memberTeams, setMemberTeams] = useState<TeamEntry[]>([]);
    const [userSessions, setUserSessions] = useState<SessionEntry[]>([]);
    const [shareSessionId, setShareSessionId] = useState("");
    const [shareDate, setShareDate] = useState(() => getTorontoDate());
    const [shareMemberId, setShareMemberId] = useState("");
    const [shareAllowEdits, setShareAllowEdits] = useState(false);
    const [shareMembers, setShareMembers] = useState<MemberEntry[]>([]);
    const [shareMessage, setShareMessage] = useState("");

    useEffect(() => {
        if (!user || accountType !== "full_time") {
            return;
        }
        // A late answer (another account signed in, the page closed) is never applied.
        let active = true;
        const loadTeams = async () => {
            const response = await readOwnedTeams(user.id);
            if (!active) {
                return;
            }
            const rows = (response.teams ?? []) as TeamEntry[];
            setTeams(rows);
            if (rows.length === 0) {
                setActiveTeamId("");
                clearCurrentTeamId();
                setLocationsInput("");
                return;
            }
            const hasActive = rows.some((team) => team.id === activeTeamId);
            if (!hasActive) {
                setActiveTeamId(rows[0].id);
                setCurrentTeamId(rows[0].id);
                setLocationsInput(
                    (rows[0].available_locations ?? []).join(", "),
                );
            }
        };
        void loadTeams();
        return () => {
            active = false;
        };
    }, [accountType, activeTeamId, user]);

    useEffect(() => {
        if (!user || accountType === "full_time") {
            return;
        }
        let active = true;
        const loadMemberTeams = async () => {
            const response = await readMemberTeams(user.id);
            if (!active) {
                return;
            }
            const rows = (response.teams ?? []) as {
                team_id: string;
                teams: TeamEntry | null;
            }[];
            const nextTeams = rows.map((row) => row.teams).filter(
                Boolean,
            ) as TeamEntry[];
            setMemberTeams(nextTeams);
        };
        const loadSessions = async () => {
            const response = await fetchMySessions();
            if (!active) {
                return;
            }
            setUserSessions((response.sessions ?? []) as SessionEntry[]);
        };
        void loadMemberTeams();
        void loadSessions();
        return () => {
            active = false;
        };
    }, [accountType, user]);

    useEffect(() => {
        if (!activeTeamId || !user || accountType !== "full_time") {
            return;
        }
        let active = true;
        const loadTeamDetails = async () => {
            const response = await readTeamDetails(user.id, activeTeamId);
            if (!active) {
                return;
            }
            setInvites((response.invites ?? []) as InviteEntry[]);
            setMembers((response.members ?? []) as MemberEntry[]);
        };
        void loadTeamDetails();
        return () => {
            active = false;
        };
    }, [accountType, activeTeamId, user]);

    useEffect(() => {
        if (accountType !== "full_time") {
            return;
        }
        const activeTeam = teams.find((team) => team.id === activeTeamId);
        setLocationsInput((activeTeam?.available_locations ?? []).join(", "));
    }, [accountType, activeTeamId, teams]);

    const memberIds = useMemo(
        () => new Set(members.map((member) => member.user_id)),
        [members],
    );
    const invitedIds = useMemo(
        () => new Set(invites.map((invite) => invite.invitee_id)),
        [invites],
    );
    const shareableSessions = useMemo(
        () => userSessions.filter((session) => Boolean(session.team_id)),
        [userSessions],
    );

    useEffect(() => {
        if (!user || accountType === "full_time" || !shareSessionId) {
            setShareMembers([]);
            return;
        }
        const session = shareableSessions.find((item) =>
            item.id === shareSessionId
        );
        if (!session || !session.team_id) {
            setShareMembers([]);
            return;
        }
        const teamId = session.team_id;
        let active = true;
        const loadMembers = async () => {
            const response = await readTeamMembers(user.id, teamId);
            if (!active) {
                return;
            }
            const rows = (response.members ?? []) as MemberEntry[];
            setShareMembers(
                rows.filter((member) => member.user_id !== user.id),
            );
        };
        void loadMembers();
        return () => {
            active = false;
        };
    }, [accountType, shareSessionId, shareableSessions, user]);

    const handleCreateTeam = async () => {
        if (!user || !teamName.trim()) {
            return;
        }
        const locations = locationsInput
            .split(",")
            .map((value) => value.trim())
            .filter(Boolean);
        setLoading(true);
        setMessage("");
        try {
            const response = await createTeam({
                name: teamName.trim(),
                available_locations: locations,
            });
            const data = response.team as TeamEntry | undefined;
            // Plan F5: team lists everywhere (every useCurrentTeam) reload after a created team.
            invalidateTeams(user.id, "teams/current", "teams/owned");
            if (data) {
                setTeams((current) => [...current, data]);
                setActiveTeamId(data.id);
                setCurrentTeamId(data.id);
                setTeamName("");
                setLocationsInput((data.available_locations ?? []).join(", "));
                setMessage("Team created.");
            }
        } finally {
            setLoading(false);
        }
    };

    const handleInvite = async (profile: ProfileResult) => {
        if (!activeTeamId) {
            return;
        }
        setLoading(true);
        setMessage("");
        try {
            const response = await createTeamInvite(activeTeamId, profile.id);
            if (user) {
                invalidateTeams(user.id, "teams/details");
            }
            const data = response.invite;
            if (data) {
                setInvites((current) => [...current, data]);
            }
        } catch (error) {
            setMessage(
                error instanceof Error
                    ? error.message
                    : "Failed to invite user",
            );
        } finally {
            setLoading(false);
        }
    };

    const handleRevokeInvite = async (invite: InviteEntry) => {
        setLoading(true);
        setMessage("");
        try {
            await revokeTeamInvite(invite.id);
            if (user) {
                invalidateTeams(user.id, "teams/details");
            }
            setInvites((current) =>
                current.filter((item) => item.id !== invite.id)
            );
        } catch (error) {
            setMessage(
                error instanceof Error
                    ? error.message
                    : "Failed to revoke invite",
            );
        } finally {
            setLoading(false);
        }
    };

    const handleUpdateLocations = async () => {
        if (!activeTeamId) {
            return;
        }
        const locations = locationsInput
            .split(",")
            .map((value) => value.trim())
            .filter(Boolean);
        setLoading(true);
        setMessage("");
        try {
            await updateTeam(activeTeamId, { available_locations: locations });
            if (user) {
                invalidateTeams(user.id, "teams/current", "teams/owned");
            }
            setTeams((current) =>
                current.map((team) =>
                    team.id === activeTeamId
                        ? { ...team, available_locations: locations }
                        : team
                )
            );
            setMessage("Locations updated.");
        } catch (error) {
            setMessage(
                error instanceof Error
                    ? error.message
                    : "Failed to update locations",
            );
        } finally {
            setLoading(false);
        }
    };

    const handleShareSession = async () => {
        if (!user || !shareSessionId || !shareMemberId || !shareDate) {
            setShareMessage("Select a session, teammate, and date.");
            return;
        }
        setLoading(true);
        setShareMessage("");
        try {
            await createSessionShare({
                session_id: shareSessionId,
                share_date: shareDate,
                shared_with: shareMemberId,
                allow_roster_edits: shareAllowEdits,
            });
            setShareMessage("Session shared.");
            setShareMemberId("");
        } catch (error) {
            setShareMessage(
                error instanceof Error
                    ? error.message
                    : "Failed to share session",
            );
        } finally {
            setLoading(false);
        }
    };

    const handleRemoveMember = async (member: MemberEntry) => {
        if (!activeTeamId) {
            return;
        }
        setLoading(true);
        try {
            await removeTeamMember(activeTeamId, member.user_id);
            if (user) {
                invalidateTeams(user.id, "teams/details", "teams/members", "teams/current");
            }
            setMembers((current) =>
                current.filter((item) => item.user_id !== member.user_id)
            );
        } finally {
            setLoading(false);
        }
    };

    if (isGuest) {
        return { view: "hidden" as const };
    }

    if (accountType !== "full_time") {
        return {
            view: "ready" as const,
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
        };
    }

    return {
        view: "view2" as const,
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
    };

}
