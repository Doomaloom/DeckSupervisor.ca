import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowRightIcon, ArrowUpTrayIcon, ClockIcon, PlayCircleIcon } from "@heroicons/react/24/outline";
import { useDay } from "../../../app/providers/DayContext";
import { usePrivateWorkspace } from "../../../app/providers/PrivateWorkspaceContext";
import { useCsvImportFlow } from "../../../app/csv-import/CsvImportFlowContext";
import { setCurrentSessionId } from "../../../lib/storage/sessionStorage";
import { loadRostersFromWorkspace } from "../../../shared/rosters/privateRoster";
import { TutorialLibrary } from "../../../shared/tutorials/TutorialLibrary.component";
import { useSessionAccessTime } from "../../../shared/session/sessionAccess";
import { type AccountCapabilities, fetchInstructorSessions, type InstructorSession, sessionsApi } from "../../../lib/serverApi";
import { canManageStaff, type WorkflowCapabilities } from "../../../state/api/accounts/accountCapabilities";
import { homeSessions, type HomeSession, type Library } from "./homeSessions";

type Props = {
    userId: string;
    capabilities: AccountCapabilities;
    workflowCapabilities: WorkflowCapabilities;
};

const action = "inline-flex min-h-11 items-center justify-center gap-2 rounded border px-4 py-2 text-sm font-semibold";
const secondary = action + " border-control bg-accent text-primary hover:bg-hover";
const primary = action + " border-primary bg-primary text-onAction hover:bg-actionHover";

export default function SwimmingDashboard({ userId, capabilities, workflowCapabilities }: Props) {
    const { supervisor, instructor } = workflowCapabilities;
    const [query, setQuery] = useSearchParams();
    const past = query.get("past") === "1";
    const { requestCsvFile } = useCsvImportFlow();
    const [library, setLibrary] = useState<Library>();
    const [assignments, setAssignments] = useState<InstructorSession[]>();
    const [failure, setFailure] = useState("");
    const [retry, setRetry] = useState(0);

    useEffect(() => {
        let active = true;
        setLibrary(undefined);
        setAssignments(undefined);
        setFailure("");
        if (supervisor) void sessionsApi.mine().then(data => {
            if (active) setLibrary({ sessions: data.sessions ?? [], centres: data.centres ?? [] });
        }).catch(() => { if (active) setFailure("Could not load supervised sessions."); });
        if (instructor) void fetchInstructorSessions().then(data => {
            if (active) setAssignments(data.sessions ?? []);
        }).catch(() => { if (active) setFailure("Could not load teaching assignments."); });
        return () => { active = false; };
    }, [userId, supervisor, instructor, retry]);

    const currentCards = () => homeSessions(supervisor ? library : undefined, instructor ? assignments : undefined, Date.now());
    const cards = currentCards();
    const now = useSessionAccessTime([
        ...(library?.sessions ?? []), ...(assignments ?? []),
        ...cards.filter(card => Number.isFinite(card.end)).map(card => ({ windowEnd: new Date(card.end).toISOString() })),
    ]);
    const visible = cards.filter(card => (card.end <= now) === past);
    if (past) visible.sort((a, b) => b.end - a.end);
    const loading = !failure && ((supervisor && !library) || (instructor && !assignments));
    const general = supervisor || instructor;

    return <div id="swimming-dashboard" data-component="swimming-dashboard" className="mx-auto w-full min-w-0 max-w-6xl space-y-6 text-text">
        <header className="flex flex-wrap items-center justify-between gap-4">
            <h1 className="text-3xl font-semibold">Home</h1>
            <div className="grid w-full gap-2 sm:flex sm:w-auto sm:flex-wrap">
                {general && <button type="button" className={primary} onClick={() => requestCsvFile()}>
                    <ArrowUpTrayIcon className="size-5" aria-hidden /> Upload CSV
                </button>}
                <button type="button" className={secondary} onClick={() => setQuery({ ...(past ? { past: "1" } : {}), tutorials: "1" })}>
                    <PlayCircleIcon className="size-5" aria-hidden /> Watch tutorials
                </button>
                {general && <Link className={secondary} to={past ? "/" : "/?past=1"}>
                    <ClockIcon className="size-5" aria-hidden /> {past ? "View active sessions" : "View past sessions"}
                </Link>}
            </div>
        </header>
        {query.get("tutorials") === "1" && <TutorialLibrary onClose={() => setQuery(past ? { past: "1" } : {}, { replace: true })} />}
        {general && <section aria-labelledby="sessions-heading">
            <h2 id="sessions-heading" className="text-xl font-semibold">{past ? "Past sessions" : "Active sessions"}</h2>
            <p className="mt-1 mb-4 text-muted">{past ? "These sessions have ended. Your existing access still applies." : "Choose a session to open your tools."}</p>
            {failure && <p role="alert" className="mb-4">{failure} <button type="button" className={secondary} onClick={() => setRetry(n => n + 1)}>Retry</button></p>}
            {loading ? <p role="status">Loading sessions…</p> :
                <SessionGallery key={String(past)} userId={userId} cards={visible} currentCards={currentCards} />}
            {!loading && !failure && !visible.length && <p className="rounded-card border border-line bg-accent p-5">
                {past ? "No past sessions yet." : supervisor ? "No active sessions yet. Upload a CSV to get started." : "No shifts assigned yet."}
            </p>}
        </section>}
        <div className="flex flex-wrap gap-x-5 text-sm font-medium text-primary [&>a]:inline-flex [&>a]:min-h-11 [&>a]:items-center [&>a]:underline">
            {!general && <Link to="/account">My Account</Link>}
            {supervisor && <><Link to="/manage-sessions">Manage Sessions</Link><Link to="/manage-sessions?new=1">New Session</Link></>}
            {canManageStaff(capabilities) && <Link to="/staff">Staff Management</Link>}
        </div>
    </div>;
}

function SessionGallery({ userId, cards, currentCards }: {
    userId: string; cards: HomeSession[]; currentCards: () => HomeSession[];
}) {
    const navigate = useNavigate();
    const { setSelectedDay } = useDay();
    const { requestCsvFile } = useCsvImportFlow();
    const { isLocked, accountId, unlock, loadRoster, listRosterHandles } = usePrivateWorkspace();
    const locked = isLocked || accountId !== userId;
    const [selection, setSelection] = useState<HomeSession>();
    const [status, setStatus] = useState<"checking" | "missing" | "error">("checking");
    const request = useRef(0);
    const selected = cards.find(card => card.id === selection?.id && card.role === selection.role);

    const open = (card: HomeSession) => {
        if (!currentCards().some(item => item.id === card.id && item.role === card.role)) {
            setStatus("error");
            return;
        }
        try {
            setCurrentSessionId(card.id);
            setSelectedDay(card.day);
            navigate(card.role === "Supervisor" ? "/session?open=1" : "/instructor/my-classes?session=" + encodeURIComponent(card.id));
        } catch {
            setStatus("error");
        }
    };

    const selectedId = selected?.id;
    useEffect(() => {
        const token = ++request.current;
        if (!selection || !selectedId || locked) return;
        setStatus("checking");
        void loadRostersFromWorkspace({
            sessionId: selectedId, workspace: { isLocked: false, loadRoster, listRosterHandles },
        }).then(roster => {
            if (token !== request.current) return;
            if (roster?.sessionId === selectedId) open(selection);
            else setStatus("missing");
        }).catch(() => { if (token === request.current) setStatus("error"); });
        return () => { request.current++; };
    }, [selection, selectedId, locked, loadRoster, listRosterHandles]);

    return <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,305px),1fr))] gap-4">
        {cards.map(card => {
            const active = selected === card;
            const token = request.current;
            const choose = () => {
                setStatus("checking");
                setSelection({ ...card });
                if (locked) void unlock().catch(() => setStatus("error"));
            };
            return <div key={card.id} className="flex min-w-0 flex-col rounded-card border border-line bg-accent shadow-sm transition hover:border-primary">
                <button type="button" onClick={choose} className="flex w-full flex-1 flex-col rounded-card text-left [overflow-wrap:anywhere]">
                    <span className="flex w-full flex-wrap items-center justify-between gap-2 px-5 pt-4 text-sm font-medium">
                        <span>{card.title}</span>
                        <span className={"rounded-full px-3 py-1 text-xs font-semibold " + (card.role === "Supervisor" ? "bg-bg text-primary" : "bg-primary text-onAction")}>{card.role}</span>
                    </span>
                    <span className="grid w-full gap-1 px-5 py-4">
                        <strong className="text-xl font-semibold leading-tight">{card.pool}</strong>
                        {card.hours && <span>{card.hours}</span>}
                        {card.dates && <span className="text-sm text-muted">{card.dates}</span>}
                    </span>
                    <span className="mt-auto flex w-full flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-4 text-sm">
                        <span className="text-muted">{card.access}</span>
                        <span className="inline-flex items-center gap-1 font-semibold text-primary">
                            {locked ? "Unlock workspace" : "Open session"} <ArrowRightIcon className="size-4" aria-hidden />
                        </span>
                    </span>
                </button>
                {active && <div className="space-y-2 border-t border-line p-4 text-sm">
                    {status === "error" ? <p role="alert">Couldn’t open this session. Select it again to retry.</p>
                        : locked ? <p role="status">Unlock your private workspace to check this roster.</p>
                        : status === "checking" ? <p role="status">Checking this session’s roster…</p>
                        : <>
                            <p role="status">This session’s roster is missing on this device. Upload its CSV to continue.</p>
                            <button type="button" className={primary} onClick={() => requestCsvFile({
                                sessionId: card.id, label: [card.pool, card.title, card.hours].filter(Boolean).join(" · "),
                                onImported: () => { if (token === request.current) open(card); },
                            })}>Upload session CSV</button>
                        </>}
                    <button type="button" className="min-h-11 px-3 font-medium text-primary underline" onClick={() => setSelection(undefined)}>Cancel</button>
                </div>}
            </div>;
        })}
    </div>;
}
