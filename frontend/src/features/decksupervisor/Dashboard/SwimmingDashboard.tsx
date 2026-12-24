import { useContext, useEffect, useReducer, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowRightIcon, ArrowUpTrayIcon, ClockIcon, PlayCircleIcon } from "@heroicons/react/24/outline";
import { useDay } from "../../../app/providers/DayContext";
import { registerWorkspaceClass, usePrivateWorkspace } from "../../../app/providers/PrivateWorkspaceContext";
import { useCsvImportFlow } from "../../../app/csv-import/CsvImportFlowContext";
import { NavigationSessionContext } from "../../../app/layout/useNavigationSession";
import { setCurrentSessionId } from "../../../lib/storage/sessionStorage";
import { onSessionDataWritten } from "../../../lib/sessionDataEvents";
import { type HandoffClassSnapshot, handoffClassesToStudents, hasIncompleteRosterImport, loadRostersFromWorkspace, onRosterImportChanged } from "../../../shared/rosters/privateRoster";
import { TutorialLibrary } from "../../../shared/tutorials/TutorialLibrary.component";
import { useSessionAccessTime } from "../../../shared/session/sessionAccess";
import { type AccountCapabilities, fetchInstructorSessions, type InstructorSession, sessionsApi, type SwimmingSessionLibrary } from "../../../lib/serverApi";
import { canCreateCsvSession, type WorkflowCapabilities } from "../../../state/api/accounts/accountCapabilities";
import { homeSessions, type HomeSession, type Library } from "./homeSessions";

type Props = {
    userId: string;
    capabilities: AccountCapabilities;
    workflowCapabilities: WorkflowCapabilities;
    initialHome?: { visit: string; library: SwimmingSessionLibrary };
    takeSignInHome?: (id: string) => SwimmingSessionLibrary | undefined;
};

type HomeFeeds = {
    capabilities: AccountCapabilities;
    library: Library;
    assignments: InstructorSession[];
    nextExpiry: number;
};

const action = "inline-flex min-h-11 items-center justify-center gap-2 rounded border px-4 py-2 text-sm font-semibold";
const secondary = action + " border-control bg-accent text-primary hover:bg-hover";
const primary = action + " border-primary bg-primary text-onAction hover:bg-actionHover";

// Coverage may expire while the account or the private workspace is opening.
// A new read ignores deadlines that had already passed when it began.
function nextDeadline(library: SwimmingSessionLibrary, after = -Infinity) {
    let next = Infinity;
    function consider(value?: string | null) {
        if (!value) return;
        const deadline = Date.parse(value);
        if (deadline > after) next = Math.min(next, deadline);
    }
    for (const row of library.sessions) {
        consider(row.windowEnd);
        consider(row.instructorWindowEnd);
        consider(row.supervisorWindowEnd);
    }
    for (const row of library.assignments ?? []) consider(row.windowEnd);
    return next;
}

function useHomeFeeds({ userId, capabilities, workflowCapabilities, initialHome, takeSignInHome }: Props) {
    const confirmed = capabilities.accountId === userId && canCreateCsvSession(capabilities);
    const instructor = confirmed && workflowCapabilities.instructor;
    const { rememberLabels } = useContext(NavigationSessionContext);
    const { key } = useLocation();
    const bootstrapHome = useRef(initialHome?.visit === key ? initialHome.library : undefined);
    const { accountId, isLocked, state } = usePrivateWorkspace();
    const mismatch = !!accountId && accountId !== userId;
    const needsUnlockRefresh = useRef(false);
    const [loaded, setFeeds] = useState<HomeFeeds>();
    // Hide old results immediately, even before the previous effect is cancelled.
    const feeds = !mismatch && loaded?.capabilities === capabilities ? loaded : undefined;
    const [failure, setFailure] = useState("");
    const [attempt, retry] = useReducer((count: number) => count + 1, 0);

    useEffect(() => {
        if (isLocked && state !== "preparing") {
            bootstrapHome.current = undefined;
            needsUnlockRefresh.current = true;
        } else if (!isLocked && needsUnlockRefresh.current && !mismatch) {
            needsUnlockRefresh.current = false;
            setFeeds(undefined);
            retry();
        }
    }, [isLocked, state, mismatch]);

    useEffect(() => {
        if (!confirmed || mismatch) {
            bootstrapHome.current = undefined;
            setFeeds(undefined);
            return;
        }
        const controller = new AbortController();
        const { signal } = controller;
        let fetching = false;

        function takeOpeningLibrary() {
            // Consume both possible handoffs, even if the tab just became hidden.
            // A later focus, retry or unlock must use a fresh access check.
            const signInHome = takeSignInHome?.(userId);
            const initial = bootstrapHome.current;
            bootstrapHome.current = undefined;
            if (initial) return initial;
            if (!needsUnlockRefresh.current && attempt === 0) return signInHome;
        }

        const refresh = async () => {
            if (signal.aborted || fetching) return;
            const initial = takeOpeningLibrary();
            if (document.visibilityState === "hidden") return;
            fetching = true;
            setFailure("");
            const started = Date.now();
            try {
                const response = initial && nextDeadline(initial) > started
                    ? initial
                    : await sessionsApi.mine(signal, instructor ? "instructor" : undefined);
                if (signal.aborted) return;
                if (!Array.isArray(response.sessions)) throw new Error("Missing sessions");

                // An empty list is authoritative. Only older servers omit the
                // assignment list, and both roles must be checked before display.
                let assignments: InstructorSession[] = [];
                if (instructor) assignments = response.assignments ?? (await fetchInstructorSessions()).sessions;
                if (signal.aborted) return;
                if (!Array.isArray(assignments)) throw new Error("Missing assignments");
                rememberLabels?.(response.sessions);
                setFeeds({
                    capabilities,
                    library: { sessions: response.sessions, centres: response.centres ?? [] },
                    assignments,
                    nextExpiry: nextDeadline({ ...response, assignments }, started),
                });
            } catch {
                if (!signal.aborted) {
                    setFeeds(undefined);
                    setFailure("Could not verify your session access.");
                }
            } finally {
                fetching = false;
            }
        };
        // A StrictMode remount must leave this one-use snapshot to the live reader.
        void Promise.resolve().then(refresh);
        const unsubscribe = onSessionDataWritten(() => {
            bootstrapHome.current = undefined;
            if (fetching) {
                controller.abort();
                retry();
            }
        });
        window.addEventListener("focus", refresh);
        document.addEventListener("visibilitychange", refresh);
        return () => {
            controller.abort();
            unsubscribe();
            window.removeEventListener("focus", refresh);
            document.removeEventListener("visibilitychange", refresh);
        };
    }, [userId, capabilities, confirmed, instructor, attempt, rememberLabels, mismatch, takeSignInHome]);

    return { feeds, confirmed, instructor, failure, retry };
}

export default function SwimmingDashboard(props: Props) {
    const { userId } = props;
    const { feeds, confirmed, instructor, failure, retry } = useHomeFeeds(props);
    const [query, setQuery] = useSearchParams();
    const past = query.get("past") === "1";
    const { requestCsvFile } = useCsvImportFlow();
    const { library, assignments, nextExpiry = Infinity } = feeds ?? {};
    const currentCards = () => homeSessions(confirmed ? library : undefined, instructor ? assignments : undefined, Date.now());
    const cards = currentCards();
    const now = useSessionAccessTime([
        ...(library?.sessions ?? []), ...(assignments ?? []),
        ...cards.filter(card => Number.isFinite(card.end)).map(card => ({ windowEnd: new Date(card.end).toISOString() })),
    ]);
    const expired = nextExpiry <= now;
    useEffect(() => {
        if (expired) retry();
    }, [nextExpiry, expired, retry]);
    const visible = cards.filter(card => (card.archived || card.end <= now) === past);
    if (past) visible.sort((a, b) => b.end - a.end);
    const loading = !failure && confirmed && !feeds;

    return <div id="swimming-dashboard" data-component="swimming-dashboard" className="mx-auto w-full min-w-0 max-w-6xl space-y-6 text-text">
        <header className="flex flex-wrap items-center justify-between gap-4">
            <h1 className="text-3xl font-semibold">Home</h1>
            <div className="grid w-full gap-2 sm:flex sm:w-auto sm:flex-wrap">
                {confirmed && <button type="button" className={primary} onClick={() => requestCsvFile()}>
                    <ArrowUpTrayIcon className="size-5" aria-hidden /> Upload CSV
                </button>}
                <button type="button" className={secondary} onClick={() => setQuery({ ...(past ? { past: "1" } : {}), tutorials: "1" })}>
                    <PlayCircleIcon className="size-5" aria-hidden /> Watch tutorials
                </button>
                {confirmed && <Link className={secondary} to={past ? "/" : "/?past=1"}>
                    <ClockIcon className="size-5" aria-hidden /> {past ? "View active sessions" : "View past sessions"}
                </Link>}
            </div>
        </header>
        {query.get("tutorials") === "1" && <TutorialLibrary onClose={() => setQuery(past ? { past: "1" } : {}, { replace: true })} />}
        {confirmed && <section aria-labelledby="sessions-heading">
            <h2 id="sessions-heading" className="text-xl font-semibold">{past ? "Past sessions" : "Active sessions"}</h2>
            <p className="mt-1 mb-4 text-muted">{past ? "These sessions have ended or been archived. Your existing access still applies." : "Choose a session to open your tools."}</p>
            {failure && <p role="alert" className="mb-4">{failure} <button type="button" className={secondary} onClick={retry}>Retry</button></p>}
            {failure ? null : loading ? <p role="status">Loading sessions…</p> :
                <SessionGallery key={String(past)} userId={userId} cards={visible} currentCards={currentCards} />}
            {!loading && !failure && !visible.length && <p className="rounded-card border border-line bg-accent p-5">
                {past ? "No past sessions yet." : "No active sessions yet. Upload a CSV to get started."}
            </p>}
        </section>}
        {!confirmed && <p className="rounded-card border border-line bg-accent p-5">
            Confirm your email and sign in again to create or open swimming sessions.
        </p>}
    </div>;
}

// Only the disposable phone build serves synthetic names. Keep the usual
// session key for supervisors and the narrower class keys for instructors.
async function loadPreviewRoster(
    card: HomeSession, userId: string,
    putRoster: ReturnType<typeof usePrivateWorkspace>["putRoster"],
    current: () => boolean,
) {
    const response = await fetch("/__phone/roster");
    if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) return false;
    const fixture: { instructor: string; sessionId: string; accountIds: string[]; classes: HandoffClassSnapshot[] } | null = await response.json();
    if (!fixture || fixture.sessionId !== card.id || !fixture.accountIds.includes(userId)) return false;
    const save = (id: string, classes: HandoffClassSnapshot[]) => putRoster(id, {
        sessionId: card.id, updatedAt: Date.now(), classes,
        students: handoffClassesToStudents(classes, card.day).map(student => ({ ...student, instructor: fixture.instructor })),
        loadedClassIds: classes.map(cls => cls.class_id),
    });
    if (card.role === "Instructor") {
        for (const cls of fixture.classes) {
            if (!current()) return false;
            registerWorkspaceClass(card.id, cls.class_id);
            await save(cls.class_id, [cls]);
        }
    } else if (card.role === "Supervisor" && current()) {
        await save(card.id, fixture.classes);
    } else return false;
    return current();
}

function SessionGallery({ userId, cards, currentCards }: {
    userId: string; cards: HomeSession[]; currentCards: () => HomeSession[];
}) {
    const navigate = useNavigate();
    const { setSelectedDay } = useDay();
    const { requestCsvFile } = useCsvImportFlow();
    const { isLocked, accountId, state, putRoster, loadRoster, listRosterHandles } = usePrivateWorkspace();
    const rosterUnavailable = isLocked || accountId !== userId;
    const [selection, setSelection] = useState<HomeSession>();
    const [status, setStatus] = useState<"checking" | "missing" | "incomplete" | "error">("checking");
    // The roster read and any CSV recovery share a selection. A newer
    // selection, a lock or cancellation makes either late result unusable.
    const selectionVersion = useRef(0);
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
        const version = ++selectionVersion.current;
        if (!selectedId) {
            setSelection(undefined);
            return;
        }
        if (!selection || rosterUnavailable) return;
        setStatus("checking");
        void loadRostersFromWorkspace({
            sessionId: selectedId, workspace: { isLocked: false, loadRoster, listRosterHandles },
        }).then(async roster => {
            const current = () => version === selectionVersion.current && !hasIncompleteRosterImport(selectedId);
            if (version !== selectionVersion.current) return;
            const ready = roster?.sessionId === selectedId ||
                (import.meta.env.VITE_SYNTHETIC_AUTH === "true" && import.meta.env.VITE_PHONE_FIXTURE &&
                    current() && await loadPreviewRoster(selection, userId, putRoster, current));
            if (version !== selectionVersion.current) return;
            if (ready) open(selection);
            else setStatus(hasIncompleteRosterImport(selectedId) ? "incomplete" : "missing");
        }).catch(() => { if (version === selectionVersion.current) setStatus("error"); });
        return () => { selectionVersion.current++; };
    }, [selection, selectedId, rosterUnavailable, loadRoster, listRosterHandles, putRoster, userId]);

    return <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,305px),1fr))] gap-4">
        {cards.map(card => {
            const active = selected === card;
            const privateRole = card.role === "Oversight" ? undefined : card.role;
            const version = selectionVersion.current;
            const choose = () => {
                if (card.role === "Oversight") {
                    open(card);
                    return;
                }
                setStatus("checking");
                setSelection({ ...card });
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
                            {card.role === "Oversight" ? "Manage session" : "Open session"} <ArrowRightIcon className="size-4" aria-hidden />
                        </span>
                    </span>
                </button>
                {active && privateRole && <div className="flex flex-wrap items-center gap-2 border-t border-line p-4 text-sm">
                    {status === "error" ? <p role="alert">Couldn’t open this session. Select it again to retry.</p>
                        : rosterUnavailable ? <p role="status">{state === "preparing" ? "Loading roster…" : "Roster currently unavailable."}</p>
                        : status === "checking" ? <p role="status">Checking this session’s roster…</p>
                        : card.archived ? <>
                            <p role="status">This session is archived. You can only open it on a device with its private roster already loaded. CSV uploads are unavailable.</p>
                            <Link to="/" className={secondary}>Back to Home</Link>
                        </> : <>
                            <p role="status">{status === "incomplete"
                                ? "The last import was interrupted. Upload this session’s CSV again to continue."
                                : "This session’s roster is missing on this device. Upload its CSV or claim a shared roster to continue."}</p>
                            <button type="button" className={primary} onClick={() => requestCsvFile({
                                sessionId: card.id, expectedRole: privateRole, opensSession: true,
                                label: [card.pool, card.title, card.hours].filter(Boolean).join(" · "),
                                onImported: () => { if (version === selectionVersion.current) open(card); },
                            })}>Upload session CSV</button>
                            {status !== "incomplete" && <button type="button" className={secondary} onClick={() => open(card, true)}>Claim a shared roster</button>}
                        </>}
                    <button type="button" className="min-h-11 px-3 font-medium text-primary underline" onClick={() => setSelection(undefined)}>Cancel</button>
                </div>}
            </div>;
        })}
    </div>;
}
