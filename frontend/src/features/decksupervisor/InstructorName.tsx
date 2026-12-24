import { MagnifyingGlassIcon } from "@heroicons/react/24/outline";
import { useEffect, useState } from "react";
import { useAuth } from "../../app/providers/AuthContext";
import { TextInput } from "../../general-components";
import { sessionsApi, type SessionLinkAccount } from "../../lib/serverApi";

type Draft = { display_name: string; account_id?: string | null; link_account_id?: string };
type Props = {
    row: Draft;
    sessionId?: string;
    label: string;
    busy: boolean;
    onChange: (change: Pick<Draft, "display_name" | "link_account_id">) => void;
};

export default function InstructorName({ row, label, sessionId, busy, onChange }: Props) {
    const { user, profile, isGuest, workflowCapabilities } = useAuth();
    const [editing, setEditing] = useState(false);
    const search = sessionId && !row.account_id && !isGuest && user && profile?.id === user.id
        && profile.instructor_search && workflowCapabilities.supervisor;
    const query = row.display_name.trim();
    return (
        <div className="grid min-w-0 flex-1 gap-1 text-sm font-medium"
            onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setEditing(false); }}
            onKeyDown={event => { if (event.key === "Escape") setEditing(false); }}>
            <label className="grid gap-1">
                {label}
                <span className="relative">
                    <TextInput required pattern=".*\S.*" autoComplete="off" value={row.display_name}
                        className="min-h-11 w-full min-w-0 pr-9 text-base"
                        onFocus={() => setEditing(true)}
                        onChange={event => {
                            setEditing(true);
                            onChange({ display_name: event.target.value, link_account_id: undefined });
                        }}
                    />
                    {search && <MagnifyingGlassIcon aria-hidden className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2" />}
                </span>
            </label>
            {row.link_account_id && (
                <button type="button" disabled={busy} className="text-left underline"
                    onClick={() => onChange({ display_name: row.display_name, link_account_id: undefined })}>
                    Account selected · Remove link before saving
                </button>
            )}
            {search && sessionId && editing && !busy && !row.link_account_id && Array.from(query).length >= 2 && (
                <Matches key={JSON.stringify([user.id, sessionId, query])} sessionId={sessionId} query={query} onChange={onChange} />
            )}
        </div>
    );
}

// A new query unmounts the old list immediately, even while the next request is debounced.
function Matches({ sessionId, query, onChange }: Required<Pick<Props, "sessionId" | "onChange">> & { query: string }) {
    const [matches, setMatches] = useState<SessionLinkAccount[] | null>();
    useEffect(() => {
        const controller = new AbortController();
        const timer = setTimeout(() => {
            void sessionsApi.searchInstructorAccounts(sessionId, query, controller.signal)
                .then(({ accounts }) => setMatches(accounts))
                .catch(() => { if (!controller.signal.aborted) setMatches(null); });
        }, 300);
        return () => { clearTimeout(timer); controller.abort(); };
    }, [sessionId, query]);
    if (matches === undefined) return null;
    if (!matches?.length) return <p role="status">{matches ? "No matches." : "Search unavailable."} You can save the name without linking.</p>;
    // Names are the only identifying detail returned by search. Never ask
    // someone to choose between indistinguishable accounts.
    const unique = matches.filter(match => matches.filter(other =>
        other.display_name?.toLowerCase() === match.display_name?.toLowerCase()).length === 1);
    return (
        <div className="grid gap-1 rounded border border-secondary/20 bg-bg p-2">
            {unique.length < matches.length && (
                <p role="status">Multiple accounts share a name. Save the name and link by email in Manage Session.</p>
            )}
            {unique.map(({ id, display_name }) => display_name && (
                <button key={id} type="button" className="min-h-10 text-left underline"
                    onMouseDown={event => event.preventDefault()}
                    onClick={() => onChange({ display_name, link_account_id: id })}>
                    Link {display_name}
                </button>
            ))}
        </div>
    );
}
