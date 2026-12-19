import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ActionButton, Card, PageShell, TextInput } from "../../../general-components";
import {
    createTeam, createTeamInvite, lookupTeamAccount, removeTeamMember, revokeTeamInvite, updateTeam,
    type SwimmingTeam, type TeamCentre, type TeamLookup,
} from "../../../lib/serverApi";
import { invalidateAccountData } from "../../../state/api/accounts/account";
import { SWIMMING } from "../../../state/api/accounts/accountCapabilities";
import { invalidateTeams, readMemberTeams, readOwnedTeams, readTeamDetails, readTeamMembers } from "../../../state/api/staffing/teams";

type Props = { userId: string; canManage: boolean };
type Member = { account_id: string; first_name: string | null; last_name: string | null };
type Invitation = { id: string; invitee_account_id: string };
type List = { owned: SwimmingTeam[]; joined: SwimmingTeam[]; centres: TeamCentre[] };

export default function SwimmingTeams({ userId, canManage }: Props) {
    const [list, setList] = useState<List>();
    const [selected, select] = useState("");
    const [revision, refresh] = useState(0);
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const [name, setName] = useState("");
    const [places, setPlaces] = useState<string[]>([]);

    useEffect(() => {
        let active = true;
        setList(undefined);
        setError("");
        Promise.all([
            canManage ? readOwnedTeams(userId) : Promise.resolve({ teams: [], centres: [] }),
            readMemberTeams(userId),
        ]).then(([owned, joined]) => {
            if (!active) return;
            const swimming = (t: SwimmingTeam) => t.program_id === SWIMMING;
            setList({ owned: owned.teams.filter(swimming), joined: joined.teams.filter(swimming), centres: owned.centres ?? [] });
        }).catch(() => { if (active) setError("Could not load your teams."); });
        return () => { active = false; };
    }, [userId, canManage, revision]);

    function changed() {
        invalidateTeams(userId, "teams/current", "teams/owned", "teams/member", "teams/details", "teams/members");
        invalidateAccountData(userId);
        refresh(n => n + 1);
    }

    async function create() {
        setBusy(true);
        setError("");
        try {
            const { team } = await createTeam({ name: name.trim(), program_id: SWIMMING, centre_ids: places });
            select(team.id);
            setName("");
            setPlaces([]);
            changed();
        } catch {
            setError("Could not create the team. Check the name and your centre access.");
        } finally {
            setBusy(false);
        }
    }

    const owned = canManage ? list?.owned ?? [] : [];
    const teams = [...owned, ...(list?.joined ?? []).filter(t => !owned.some(o => o.id === t.id))];
    const team = teams.find(t => t.id === selected) ?? teams[0];
    return <PageShell maxWidth="5xl">
        <header className="space-y-2 text-secondary">
            <h2 className="text-2xl font-semibold">Swimming teams</h2>
            <p>Joining a team does not change your class assignments or shift access.</p>
            <Link className="font-semibold underline" to="/account">View my invitations</Link>
        </header>
        {error && <p role="alert">{error} <ActionButton onClick={() => refresh(n => n + 1)}>Reload teams</ActionButton></p>}
        {!list && !error && <p role="status">Loading teams…</p>}
        {list && canManage && <Card>
            <form className="space-y-4" onSubmit={e => { e.preventDefault(); if (!busy && name.trim()) void create(); }}>
                <h3 className="text-lg font-semibold">Create a team</h3>
                <label className="grid gap-1">Team name
                    <TextInput required value={name} onChange={e => setName(e.target.value)} />
                </label>
                {list.centres.length > 0 && <fieldset className="flex min-w-0 flex-wrap gap-4">
                    <legend className="mb-2">Centres (optional)</legend>
                    {list.centres.map(c => <label key={c.id} className="flex items-center gap-2">
                        <input type="checkbox" checked={places.includes(c.id)} onChange={e => setPlaces(e.target.checked ?
                            [...places, c.id] : places.filter(id => id !== c.id))} />{c.name}
                    </label>)}
                </fieldset>}
                <ActionButton type="submit" variant="primary" disabled={busy || !name.trim()}>Create team</ActionButton>
            </form>
        </Card>}
        {list && !team && <Card>You have no Swimming teams yet.</Card>}
        {team && <Card className="space-y-5">
            <label className="grid grid-cols-1 gap-2">Team
                <select className="rounded-xl border border-secondary bg-bg p-3" value={team.id} onChange={e => select(e.target.value)}>
                    {teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
            </label>
            <TeamPanel key={`${team.id}:${revision}`} team={team} owner={owned.includes(team)} userId={userId} changed={changed} />
        </Card>}
    </PageShell>;
}

function TeamPanel({ team, owner, userId, changed }: {
    team: SwimmingTeam; owner: boolean; userId: string; changed: () => void;
}) {
    const [members, setMembers] = useState<Member[]>();
    const [invites, setInvites] = useState<Invitation[]>([]);
    const [name, setName] = useState(team.name);
    const [email, setEmail] = useState("");
    const [match, setMatch] = useState<TeamLookup>();
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState("");
    const [revision, refresh] = useState(0);
    useEffect(() => {
        let active = true;
        setMessage("");
        Promise.all([readTeamMembers(userId, team.id), owner ? readTeamDetails(userId, team.id) : null])
            .then(([people, details]) => {
                if (!active) return;
                setMembers(people.members);
                setInvites(details?.invites ?? []);
            }).catch(() => { if (active) setMessage("Could not load this team."); });
        return () => { active = false; };
    }, [owner, team.id, userId, revision]);

    async function write(action: () => Promise<unknown>) {
        setBusy(true);
        setMessage("");
        try {
            await action();
            changed();
        } catch {
            setMessage("Could not save this change. Reload the team to check its current status.");
        } finally {
            setBusy(false);
        }
    }

    async function lookup() {
        setMatch(undefined);
        setBusy(true);
        setMessage("");
        try {
            const { account } = await lookupTeamAccount(team.id, email.trim());
            if (account.id === userId || members?.some(m => m.account_id === account.id)) {
                setMessage("This person is already on the team.");
            } else setMatch(account);
        } catch {
            setMessage("No account could be confirmed. Check the exact email or try again later.");
        } finally {
            setBusy(false);
        }
    }

    const pending = invites.find(i => i.invitee_account_id === match?.id);
    return <fieldset disabled={busy} className="min-w-0 space-y-5 [overflow-wrap:anywhere]">
        {message && <p role="status">{message} <ActionButton onClick={() => refresh(n => n + 1)}>Reload team</ActionButton></p>}
        {!members && !message && <p role="status">Loading members…</p>}
        {owner && members && <>
            <div className="flex flex-wrap items-end gap-3">
                <label className="grid min-w-0 flex-1 gap-1 max-sm:basis-full">Edit team name
                    <TextInput value={name} onChange={e => setName(e.target.value)} />
                </label>
                <ActionButton disabled={!name.trim() || name.trim() === team.name}
                    onClick={() => write(() => updateTeam(team.id, { name: name.trim() }))}>Rename team</ActionButton>
            </div>
            <form className="flex flex-wrap items-end gap-3" onSubmit={e => { e.preventDefault(); if (!busy) void lookup(); }}>
                <label className="grid min-w-0 flex-1 gap-1 max-sm:basis-full">Exact account email
                    <TextInput type="email" autoComplete="off" required value={email}
                        onChange={e => { setEmail(e.target.value); setMatch(undefined); setMessage(""); }} />
                </label>
                <ActionButton type="submit">Find account</ActionButton>
            </form>
            {match && <div className="flex flex-wrap items-center justify-between gap-3">
                <span>{match.display_name || email}</span>
                {pending
                    ? <ActionButton variant="outline" onClick={() => write(() => revokeTeamInvite(pending.id))}>
                        Revoke pending invitation
                    </ActionButton>
                    : <ActionButton onClick={() => write(() => createTeamInvite(team.id, match.id))}>Send invitation</ActionButton>}
            </div>}
            <h3 className="text-lg font-semibold">Pending invitations ({invites.length})</h3>
            {invites.map(i => <div key={i.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>Invitation {i.id.slice(0, 8)}</span>
                <ActionButton variant="outline" onClick={() => write(() => revokeTeamInvite(i.id))}>Revoke invitation</ActionButton>
            </div>)}
        </>}
        {members && <>
            <h3 className="text-lg font-semibold">Members ({members.length})</h3>
            {members.map(m => <div key={m.account_id} className="flex flex-wrap items-center justify-between gap-2">
                <span>{[m.first_name, m.last_name].filter(Boolean).join(" ") || "Member"}</span>
                {(owner || m.account_id === userId) && <ActionButton variant="outline"
                    onClick={() => write(() => removeTeamMember(team.id, m.account_id))}>
                    {m.account_id === userId ? "Leave team" : "Remove member"}
                </ActionButton>}
            </div>)}
        </>}
    </fieldset>;
}
