import { MagnifyingGlassIcon } from "@heroicons/react/24/outline";
import { useEffect, useState } from "react";
import { useAuth } from "../../app/providers/AuthContext";
import { TextInput } from "../../general-components";
import { sessionsApi, type InstructorMatch } from "../../lib/serverApi";
import { lookupPause } from "./instructorLookup";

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
                <Matches key={JSON.stringify([user.id, sessionId, query])} userId={user.id} sessionId={sessionId} query={query} onChange={onChange} />
            )}
        </div>
    );
}

// A new query unmounts the old list immediately, even while the next request is debounced.
function Matches({ userId, sessionId, query, onChange }: Required<Pick<Props, "sessionId" | "onChange">> & { userId: string; query: string }) {
    const [matches, setMatches] = useState<InstructorMatch[] | string>();
    useEffect(() => {
        const controller = new AbortController();
        const timer = setTimeout(() => {
            const pause = lookupPause("name", userId);
            if (pause) return setMatches(pause);
            void sessionsApi.searchInstructorAccounts(sessionId, query, controller.signal)
                .then(({ accounts }) => setMatches(accounts))
                .catch(error => {
                    if (!controller.signal.aborted) setMatches(lookupPause("name", userId, error) ?? "Search unavailable.");
                });
        }, 300);
        return () => { clearTimeout(timer); controller.abort(); };
    }, [userId, sessionId, query]);
    if (matches === undefined) return null;
    if (typeof matches === "string" || !matches.length) {
        return <p role="status">{typeof matches === "string" ? matches : "No matches."} You can save the name without linking.</p>;
    }
    return (
        <div className="grid gap-1 rounded border border-secondary/20 bg-bg p-2">
            {matches.some(match => !match.id) && (
                <p role="status">Multiple accounts share a name. Save the name and link by email in Manage Session.</p>
            )}
            {matches.map(({ id, display_name }) => id && display_name && (
                <button key={id} type="button" className="min-h-10 text-left underline"
                    onMouseDown={event => event.preventDefault()}
                    onClick={() => onChange({ display_name, link_account_id: id })}>
                    Link {display_name}
                </button>
            ))}
        </div>
    );
}
