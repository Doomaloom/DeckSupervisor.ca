import { useEffect, useMemo, useState } from "react";
import { AdjustmentsHorizontalIcon } from "@heroicons/react/24/outline";
import { useAuth } from "../../../app/providers/AuthContext";
import { managedReviews } from "../../../lib/api/sessions/managedReviews";
import { useSessionGeneration } from "../../../state/api/sessions/sessionsScope";
import { WEEKDAY_OPTIONS } from "../session-management/utils/swimmingSessions";
import { reviewSessions, type ReviewSession } from "./reviews";
import { WeekPicker } from "./WeekPicker";
import Schematics from "./Schematics";
import Rosters from "./Rosters";
import ReportCards from "./ReportCards";

type Page = "Schematics" | "Rosters" | "Report Cards";
const button = "flex min-h-10 items-center justify-center gap-2 rounded border border-secondary bg-accent px-3 text-sm font-semibold text-secondary hover:bg-hover";
const input = "min-h-10 min-w-0 rounded border border-line bg-accent px-2 text-sm text-text";
const all = { pool: "", day: "", name: "", period: "" };

export default function ReviewPage({ page }: { page: Page }) {
    const { user, capabilities } = useAuth();
    const generation = useSessionGeneration();
    if (!user || user.id !== capabilities?.accountId) return <p role="status">Checking account…</p>;
    return <ManagedSessions key={JSON.stringify([user.id, generation, capabilities.roles, capabilities.designations])} page={page} />;
}

function ManagedSessions({ page }: { page: Page }) {
    const [sessions, setSessions] = useState<ReviewSession[]>();
    const [failed, setFailed] = useState(false);
    const [pending, setPending] = useState(false);
    const [attempt, retry] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        setPending(true);
        setFailed(false);
        void managedReviews(controller.signal).then(({ sessions }) => {
            if (!controller.signal.aborted) setSessions(previous => reviewSessions(sessions, previous));
        }).catch(() => {
            if (!controller.signal.aborted) setFailed(true);
        }).finally(() => {
            if (!controller.signal.aborted) setPending(false);
        });
        return () => controller.abort();
    }, [attempt]);
    if (failed) return <div role="alert">Could not load managed sessions.
        <button className={button} onClick={() => retry(n => n + 1)}>Try again</button>
    </div>;
    if (!sessions) return <p role="status">Loading managed sessions…</p>;
    if (!sessions.length) return <div><h1 className="text-2xl font-semibold">{page}</h1>
        <p>No active swimming sessions at the locations you manage.</p></div>;
    return <Scope sessions={sessions} page={page} pending={pending}
        refresh={() => retry(n => n + 1)} refreshed={attempt > 0} />;
}

function Scope({ sessions, page, pending, refresh, refreshed }: {
    sessions: ReviewSession[]; page: Page; pending: boolean; refresh: () => void; refreshed: boolean;
}) {
    const [expanded, expand] = useState(false);
    const [query, search] = useState("");
    const [selection, select] = useState("");
    const [scope, change] = useState({ ...all, term: sessions[0].term });
    const terms = [...new Set(sessions.map(r => r.term))];
    const term = useMemo(() => sessions.filter(r => r.term === scope.term), [sessions, scope.term]);
    const names = new Map(term.map(r => [r.supervisor_key ?? r.id, r.name]));
    const pools = new Map(term.map(r => [r.centre_id, r.pool]));
    const rows = useMemo(() => term.filter(row =>
        (!scope.pool || row.centre_id === scope.pool) && (!scope.name || (row.supervisor_key ?? row.id) === scope.name) &&
        (!scope.day || row.day === scope.day) && (!scope.period || row.period === scope.period))
        .sort((a, b) => a.weekday - b.weekday || a.pool.localeCompare(b.pool) || a.start_time.localeCompare(b.start_time)),
    [term, scope]);
    const changes = rows.filter(r => r.changed).length;
    const selected = term.find(r => r.id === selection);
    const row = rows.find(r => r.id === selection)
        ?? rows.find(r => r.weekday === selected?.weekday && r.period === selected.period)
        ?? rows.find(r => r.weekday === selected?.weekday)
        ?? rows[0];
    const roster = page === "Rosters";
    const reset = () => { change({ ...all, term: terms.includes(scope.term) ? scope.term : terms[0] }); search(""); };
    function field(key: keyof typeof scope, title: string, options: string[], placeholder?: string, labels?: Map<string,string>) {
        return <label className="grid min-w-0 gap-1 text-sm font-medium">{title}
            <select className={input} value={scope[key]} onChange={e => change({
                ...(key === "term" ? all : scope), term: scope.term, [key]: e.target.value,
            })}>
                {placeholder && <option value="">{placeholder}</option>}
                {options.map(value => <option key={value} value={value}>{labels?.get(value) ?? value}</option>)}
            </select>
        </label>;
    }
    return <div className="mx-auto grid w-full min-w-0 max-w-7xl content-start gap-4 text-text">
        <header className="flex flex-wrap items-center justify-between gap-3">
            <div>
                <h1 className="text-2xl font-semibold">{page}</h1>
                <p className="text-sm text-muted">{[scope.term, pools.get(scope.pool) || "All locations", scope.day,
                    scope.period, names.get(scope.name)].filter(Boolean).join(" · ")}</p>
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
                {roster && <input type="search" className={input + " w-56 max-w-full"} aria-label="Find a class"
                    placeholder="Class, code or instructor" value={query} onChange={e => search(e.target.value)} />}
                {roster && query && <button className={button} onClick={() => search("")}>Clear search</button>}
                <button className={button} disabled={pending} onClick={refresh}>{pending ? "Refreshing…" : "Refresh"}</button>
                <button className={button} aria-expanded={expanded} onClick={() => expand(!expanded)}>
                    <AdjustmentsHorizontalIcon className="size-5" />{expanded ? "Hide filters" : "Filters"}
                </button>
            </div>
        </header>
        {refreshed && !pending && <p role="status" className="text-sm text-muted">
            {changes ? "Bookings or assignments changed in " + changes + (changes === 1 ? " session." : " sessions.") : "Up to date."}
        </p>}
        {expanded && <section aria-label="Review filters" className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] items-end gap-3 rounded-card border border-line bg-accent p-3">
            {field("term", "Term", terms)}
            {field("pool", "Location", [...pools.keys()], "All locations", pools)}
            {field("day", "Day", WEEKDAY_OPTIONS.map(d => d.label), "All days")}
            {field("period", "Time", ["AM", "PM"], "All times")}
            {field("name", "Supervisor", [...names.keys()].sort((a,b) => names.get(a)!.localeCompare(names.get(b)!)), "All supervisors", names)}
            <button className={button} onClick={reset}>Reset</button>
        </section>}
        {!row ? <section><p>No sessions match these filters.</p><button className={button} onClick={reset}>Show all sessions</button></section>
            : page === "Report Cards" ? <ReportCards rows={rows} /> : <>
                {!(roster && query.trim()) && <WeekPicker rows={rows} row={row} pick={r => select(r.id)} />}
                {roster ? <Rosters row={row} rows={rows} query={query.trim()} /> : <Schematics row={row} />}
            </>}
    </div>;
}
