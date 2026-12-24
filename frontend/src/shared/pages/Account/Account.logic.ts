import { useEffect, useRef, useState } from "react";

import { useAuth } from "../../../app/providers/AuthContext";

import { acceptTeamInvite, declineTeamInvite } from "../../../lib/serverApi";

import { invalidateAccountData, readAccountData } from "../../../state/api/accounts/account";

import { invalidateTeams } from "../../../state/api/staffing/teams";

type InviteEntry = {
    id: string;
    team_id: string;
    status: string;
    teams?: { name: string } | null;
};

type MembershipEntry = {
    team_id: string;
    role: string;
    teams?: { name: string } | null;
};
export function useAccountLogic() {
    const { completeProfile, isGuest, profile, user, workflowCapabilities } = useAuth();
    const [firstName, setFirstName] = useState("");
    const [lastName, setLastName] = useState("");
    const [search, setSearch] = useState(false);
    const [location, setLocation] = useState("");
    const [saveMessage, setSaveMessage] = useState("");
    const [saveError, setSaveError] = useState("");
    const [inviteError, setInviteError] = useState("");
    const [invites, setInvites] = useState<InviteEntry[]>([]);
    const [memberships, setMemberships] = useState<MembershipEntry[]>([]);
    const [loading, setLoading] = useState(false);
    const signedInUserId = useRef<string | null>(null);
    signedInUserId.current = user?.id ?? null;

    useEffect(() => {
        setFirstName(profile?.first_name ?? "");
        setLastName(profile?.last_name ?? "");
        setSearch(!!profile?.instructor_search);
        setLocation(profile?.preferred_location ?? profile?.location ?? "");
    }, [profile]);

    useEffect(() => {
        if (!user) {
            return;
        }
        // A late answer (another account signed in, or the page closed) is never shown.
        let active = true;
        const loadData = async () => {
            const data = await readAccountData(user.id);
            if (!active) {
                return;
            }
            setInvites(data.invites ?? []);
            setMemberships(data.memberships ?? []);
        };
        void loadData();
        return () => {
            active = false;
        };
    }, [user]);

    const handleSaveProfile = async () => {
        const trimmedFirst = firstName.trim();
        const trimmedLast = lastName.trim();
        if (!trimmedFirst || !trimmedLast) {
            setSaveError("Please enter your first and last name.");
            return;
        }
        setSaveError("");
        setSaveMessage("");
        setLoading(true);
        try {
            const saved = await completeProfile(
                trimmedFirst,
                trimmedLast,
                location.trim() || null,
                ...(search !== !!profile?.instructor_search ? [search] : []),
            );
            if (saved) setSaveMessage("Profile updated.");
            else setSaveError("Could not save your profile. Please try again.");
        } finally {
            setLoading(false);
        }
    };

    const handleAcceptInvite = async (invite: InviteEntry) => {
        if (!user) {
            return;
        }
        setLoading(true);
        setInviteError("");
        try {
            await acceptTeamInvite(invite.id);
            // Plan F5: refresh invitations, membership and permissions after the change, once.
            // The account read starts fresh (it never joins a read that began before the write)
            // and the current-team lists everywhere reload.
            invalidateAccountData(user.id);
            invalidateTeams(user.id, "teams/current");
            const data = await readAccountData(user.id, { fresh: true });
            if (signedInUserId.current !== user.id) {
                return;
            }
            setInvites(data.invites ?? []);
            setMemberships(data.memberships ?? []);
        } catch (error) {
            setInviteError(
                error instanceof Error
                    ? error.message
                    : "Failed to accept invite",
            );
        } finally {
            setLoading(false);
        }
    };

    const handleDeclineInvite = async (invite: InviteEntry) => {
        setInviteError("");
        setLoading(true);
        try {
            await declineTeamInvite(invite.id);
            if (user) {
                invalidateAccountData(user.id);
            }
            setInvites((current) =>
                current.filter((item) => item.id !== invite.id)
            );
        } catch (error) {
            setInviteError(
                error instanceof Error
                    ? error.message
                    : "Failed to decline invite",
            );
        } finally {
            setLoading(false);
        }
    };

    if (isGuest) {
        return { view: "guest" as const };
    }

    return {
        view: "ready" as const,
        firstName,
        setFirstName,
        lastName,
        setLastName,
        location,
        setLocation,
        supervisor: workflowCapabilities?.supervisor,
        search,
        setSearch,
        handleSaveProfile,
        loading,
        saveMessage,
        saveError,
        inviteError,
        invites,
        handleAcceptInvite,
        handleDeclineInvite,
        memberships,
    };

}
