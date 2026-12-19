import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowRightIcon, ArrowUpTrayIcon, ClockIcon, PlayCircleIcon } from "@heroicons/react/24/outline";
import { useDay } from "../../../app/providers/DayContext";
import { usePrivateWorkspace } from "../../../app/providers/PrivateWorkspaceContext";
import { useCsvImportFlow } from "../../../app/csv-import/CsvImportFlowContext";
import { setCurrentSessionId } from "../../../lib/storage/sessionStorage";
import { hasIncompleteRosterImport, loadRostersFromWorkspace, onRosterImportChanged } from "../../../shared/rosters/privateRoster";
import { TutorialLibrary } from "../../../shared/tutorials/TutorialLibrary.component";
import { useSessionAccessTime } from "../../../shared/session/sessionAccess";
import { type AccountCapabilities, fetchInstructorSessions, type InstructorSession, sessionsApi } from "../../../lib/serverApi";
import { canManageStaff, SWIMMING, type WorkflowCapabilities } from "../../../state/api/accounts/accountCapabilities";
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
    const [feeds, setFeeds] = useState<{ library: Library; assignments: InstructorSession[]; nextExpiry: number }>();
    const [failure, setFailure] = useState("");
    const [retry, setRetry] = useState(0);

    useEffect(() => {
        let active = true;
        let fetching = false;
        const refresh = async () => {
            if (fetching || document.visibilityState === "hidden") return;
            fetching = true;
            setFailure("");
            const started = Date.now();
            try {
                // Never present a partial result as proof of the role on a dual-capability account.
                const [managed, assigned] = await Promise.all([
                    supervisor ? sessionsApi.mine() : undefined,
                    instructor ? fetchInstructorSessions() : undefined,
                ]);
                if (!active) return;
                const assignments = assigned?.sessions ?? [];
                // A deadline can refer to just one covered class. Refresh to discover
                // remaining linked classes, ignoring already stale deadlines on retry.
                const nextExpiry = assignments.reduce((next, row) => {
                    const expiry = Date.parse(row.windowEnd ?? "");
                    return expiry > started ? Math.min(next, expiry) : next;
                }, Infinity);
                setFeeds({
                    library: { sessions: managed?.sessions ?? [], centres: managed?.centres ?? [] },
                    assignments, nextExpiry,
                });
            } catch {
                if (active) {
                    setFeeds(undefined);
                    setFailure("Could not verify your session access.");
                }
            } finally {
                fetching = false;
            }
        };
        void refresh();
        window.addEventListener("focus", refresh);
        document.addEventListener("visibilitychange", refresh);
        return () => {
            active = false;
            window.removeEventListener("focus", refresh);
            document.removeEventListener("visibilitychange", refresh);
        };
    }, [userId, supervisor, instructor, retry]);

    const { library, assignments, nextExpiry = Infinity } = feeds ?? {};
    const currentCards = () => homeSessions(supervisor ? library : undefined, instructor ? assignments : undefined, Date.now());
    const cards = currentCards();
    const now = useSessionAccessTime([
        ...(library?.sessions ?? []), ...(assignments ?? []),
        ...cards.filter(card => Number.isFinite(card.end)).map(card => ({ windowEnd: new Date(card.end).toISOString() })),
    ]);
    const expired = nextExpiry <= now;
    useEffect(() => {
        if (expired) setRetry(n => n + 1);
    }, [nextExpiry, expired]);
    const visible = cards.filter(card => (card.archived || card.end <= now) === past);
    if (past) visible.sort((a, b) => b.end - a.end);
    const loading = !failure && ((supervisor && !library) || (instructor && !assignments));
    const general = supervisor || instructor;
    const createFromCsv = supervisor && capabilities.designations.some(d => d.programId === SWIMMING);
    const upload = createFromCsv || instructor || cards.some(card => !card.archived && card.role === "Supervisor");

    return <div id="swimming-dashboard" data-component="swimming-dashboard" className="mx-auto w-full min-w-0 max-w-6xl space-y-6 text-text">
        <header className="flex flex-wrap items-center justify-between gap-4">
            <h1 className="text-3xl font-semibold">Home</h1>
            <div className="grid w-full gap-2 sm:flex sm:w-auto sm:flex-wrap">
                {upload && <button type="button" className={primary} onClick={() => requestCsvFile()}>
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
            <p className="mt-1 mb-4 text-muted">{past ? "These sessions have ended or been archived. Your existing access still applies." : "Choose a session to open your tools."}</p>
            {failure && <p role="alert" className="mb-4">{failure} <button type="button" className={secondary} onClick={() => setRetry(n => n + 1)}>Retry</button></p>}
            {failure ? null : loading ? <p role="status">Loading sessions…</p> :
                <SessionGallery key={String(past)} userId={userId} cards={visible} currentCards={currentCards} />}
            {!loading && !failure && !visible.length && <p className="rounded-card border border-line bg-accent p-5">
                {past ? "No past sessions yet." : createFromCsv ? "No active sessions yet. Upload a CSV to get started." : supervisor ? "No active sessions yet." : "No shifts assigned yet."}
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
    const [status, setStatus] = useState<"checking" | "missing" | "incomplete" | "error">("checking");
    const request = useRef(0);
    const selected = cards.find(card => card.id === selection?.id && card.role === selection.role);

    const open = (card: HomeSession, claim = false) => {
        if (!currentCards().some(item => item.id === card.id && item.role === card.role)) {
            setStatus("error");
            return;
        }
        try {
            setCurrentSessionId(card.id);
            setSelectedDay(card.day);
            if (card.role === "Oversight") navigate("/manage-sessions?session=" + encodeURIComponent(card.id));
            else if (card.role === "Instructor") navigate("/instructor/my-classes?session=" + encodeURIComponent(card.id));
            else navigate(claim ? "/session" : "/session?open=1");
        } catch {
            setStatus("error");
        }
    };

    const selectedId = selected?.id;
    useEffect(() => onRosterImportChanged(id => {
        if (id === selectedId) setStatus("incomplete");
    }), [selectedId]);
    useEffect(() => {
        const token = ++request.current;
        if (!selectedId) {
            setSelection(undefined);
            return;
        }
        if (!selection || locked) return;
        setStatus("checking");
        void loadRostersFromWorkspace({
            sessionId: selectedId, workspace: { isLocked: false, loadRoster, listRosterHandles },
        }).then(roster => {
            if (token !== request.current) return;
            if (roster?.sessionId === selectedId) open(selection);
            else setStatus(hasIncompleteRosterImport(selectedId) ? "incomplete" : "missing");
        }).catch(() => { if (token === request.current) setStatus("error"); });
        return () => { request.current++; };
    }, [selection, selectedId, locked, loadRoster, listRosterHandles]);

    return <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,305px),1fr))] gap-4">
        {cards.map(card => {
            const active = selected === card;
            const privateRole = card.role === "Oversight" ? undefined : card.role;
            const token = request.current;
            const choose = () => {
                if (card.role === "Oversight") {
                    open(card);
                    return;
                }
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
                        <span className="text-muted">{card.archived ? "Archived" : card.access}</span>
                        <span className="inline-flex items-center gap-1 font-semibold text-primary">
                            {card.role === "Oversight" ? "Manage session" : locked ? "Unlock workspace" : "Open session"} <ArrowRightIcon className="size-4" aria-hidden />
                        </span>
                    </span>
                </button>
                {active && privateRole && <div className="flex flex-wrap items-center gap-2 border-t border-line p-4 text-sm">
                    {status === "error" ? <p role="alert">Couldn’t open this session. Select it again to retry.</p>
                        : locked ? <p role="status">Unlock your private workspace to check this roster.</p>
                        : status === "checking" ? <p role="status">Checking this session’s roster…</p>
                        : card.archived ? <>
                            <p role="status">This session is archived. You can only open it on a device with its private roster already loaded. CSV uploads are unavailable.</p>
                            <Link to="/" className={secondary}>Back to Home</Link>
                        </> : <>
                            <p role="status">{status === "incomplete"
                                ? "The last import was interrupted. Upload this session’s CSV again to continue."
                                : "This session’s roster is missing on this device. Upload its CSV or claim a shared roster to continue."}</p>
                            <button type="button" className={primary} onClick={() => requestCsvFile({
                                sessionId: card.id, expectedRole: privateRole,
                                label: [card.pool, card.title, card.hours].filter(Boolean).join(" · "),
                                onImported: () => { if (token === request.current) open(card); },
                            })}>Upload session CSV</button>
                            {status !== "incomplete" && <button type="button" className={secondary} onClick={() => open(card, true)}>Claim a shared roster</button>}
                        </>}
                    <button type="button" className="min-h-11 px-3 font-medium text-primary underline" onClick={() => setSelection(undefined)}>Cancel</button>
                </div>}
            </div>;
        })}
    </div>;
}
