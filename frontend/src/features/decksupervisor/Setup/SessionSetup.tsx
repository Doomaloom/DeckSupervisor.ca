import { useCallback, useContext, useLayoutEffect, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRightStartOnRectangleIcon, UsersIcon, HomeIcon } from "@heroicons/react/24/outline";
import { Link, Navigate, useLocation, useSearchParams } from "react-router-dom";
import { useAuth } from "../../../app/providers/AuthContext";
import { NavigationSessionContext } from "../../../app/layout/useNavigationSession";
import { getSessionSetup, getSetupProgress, updateSetupProgress, type SetupProgress } from "../../../lib/api/sessions/setup";
import { sessionsApi } from "../../../lib/serverApi";
import EditGuard, { canLeave } from "../Schematic/EditGuard";
import { isConflictError } from "../session-management/utils/swimmingSessions";
import PrintPage from "../Print/Print.component";
import SwimmingSchematic from "../Schematic/SwimmingSchematic";
import { useSelectedSession } from "../Schematic/useSelectedSession";
import { canEditSchematic } from "../Schematic/utils/sessionLayout";
import { checklist, type SetupState } from "./checklist";
import { SetupLoading } from "./StartingSetup";
import type { InstructorRow } from "./StartingDraft";
import InstructorForm from "./InstructorForm";
import TaskList, { type Step, titles } from "./TaskList";

const primary = "inline-flex min-h-11 items-center justify-center rounded bg-primary px-5 py-2 font-semibold text-accent max-sm:w-full";
const link = "inline-flex min-h-11 items-center font-semibold underline underline-offset-4";
const actions = "flex flex-wrap items-center gap-x-5 gap-y-1";

function ManualLinks() {
    const [rail, setRail] = useState<HTMLElement | null>(null);
    useLayoutEffect(() => setRail(document.getElementById("setup-navigation")), []);
    const item = "flex min-h-11 items-center gap-3 rounded px-3 py-2 text-sm font-medium hover:bg-[var(--rail-hover)]";
    const links = (
        <nav aria-label="Setup navigation" className="grid gap-1 border-t border-current/20 pt-3">
            <Link className={item} to="/session"><ArrowRightStartOnRectangleIcon className="size-5" />Exit setup</Link>
            <Link className={item} to="/rosters"><UsersIcon className="size-5" />Go to Rosters</Link>
            <Link className={item} to="/"><HomeIcon className="size-5" />Home</Link>
        </nav>
    );
    return rail ? createPortal(links, rail) : links;
}

export function SessionPage({ guided }: { guided: boolean }) {
    const id = useSelectedSession();
    const { user } = useAuth();
    const [attempt, retry] = useState(0);
    if (!id) return <Link className={link} to="/">Choose a session on Home</Link>;
    return <LoadSetup key={[user?.id, id, attempt].join(":")}
        id={id} guided={guided} reload={() => retry(n => n + 1)} />;
}

function LoadSetup({ id, guided, reload }: { id: string; guided: boolean; reload: () => void }) {
    const { openingSetup } = useContext(NavigationSessionContext);
    // Capture the handoff once for this account, session and load attempt.
    // Navigation can clear it while the setup page is still mounted.
    const [openingSnapshot] = useState(() => openingSetup?.detail.session.id === id ? openingSetup : undefined);
    const [state, setState] = useState<"loading" | "failed" | "unavailable" | SetupState>("loading");
    const [params] = useSearchParams();
    const location = useLocation();
    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        async function load() {
            const { detail, record, progress } = openingSnapshot ?? await getSessionSetup(id, signal);
            if (signal.aborted) return;
            if (detail.session.id !== id) throw new Error("Session changed");
            if (!canEditSchematic(detail.access) || detail.session.archived_at) {
                setState("unavailable");
                return;
            }
            if (!progress || (record && record.session_id !== id)) throw new Error("Incomplete setup");
            setState({ detail, record, progress });
        }
        void load().catch(() => { if (!signal.aborted) setState("failed"); });
        return () => controller.abort();
    }, [id, openingSnapshot]);

    // Carry only the router key through this automatic redirect. The loaded
    // state lives in this component and disappears with its roster check.
    const redirect = (to: string) => <Navigate replace to={to} state={{ setupFrom: location.key }} />;
    if (state === "unavailable") return guided ? redirect("/session") : (
        <div className="grid gap-4">
            <h1 className="text-2xl font-semibold">Session overview</h1>
            <p>Setup is unavailable with your current access.</p>
            <div className={actions}>
                <Link className={link} to="/rosters">Rosters</Link>
                <Link className={link} to="/print">Print centre</Link>
                <Link className={link} to="/">Home</Link>
            </div>
        </div>
    );
    if (state === "loading" || state === "failed") return (
        <div className="grid gap-4">
            {guided && <ManualLinks />}
            {state === "failed" ? <p role="alert">Could not load session setup. <button className={link} onClick={reload}>Retry</button></p> :
                <SetupLoading>Loading session…</SetupLoading>}
            {!guided && <Link className={link} to="/">Home</Link>}
        </div>
    );
    const status = checklist(state);
    if (!guided && params.get("open") === "1") {
        return redirect(status.complete ? "/session" : "/setup");
    }
    return (
        <div className="mx-auto grid w-full min-w-0 max-w-6xl auto-rows-min grid-cols-1 content-start gap-5 text-text">
            {guided && <ManualLinks />}
            {guided ? <Wizard initial={state} reload={reload} /> : (
                <>
                    <h1 className="text-3xl font-semibold">Session overview</h1>
                    <section className="grid gap-3 rounded-card border border-secondary/20 bg-accent p-5">
                        <h2 className="text-xl font-semibold">{status.complete ? "Setup complete" : "Session setup"}</h2>
                        <p>{status.named.length} named {status.named.length === 1 ? "instructor" : "instructors"} · {status.count} {status.count === 1 ? "class" : "classes"}</p>
                        {!status.complete && <p>Next up · {titles[status.next]}</p>}
                        {status.warning && <p>{status.confirmed && "Accepted gaps · "}{status.warning}</p>}
                        {status.differences.length > 0 && <p>Review teaching assignments on the schematic.</p>}
                        <div className={actions}>
                            <Link className={status.complete ? link : primary} to="/setup">{status.complete ? "Review setup" : "Resume setup"}</Link>
                            <Link className={link} to="/rosters">Rosters</Link>
                            <Link className={link} to="/manage-sessions">Manage Sessions</Link>
                            <Link className={link} to="/schematic">Schematic</Link>
                        </div>
                    </section>
                    <div className={actions}>
                        <Link className={status.complete ? primary : link} to="/print">Open print centre</Link>
                        <span>Day 1 printing · {({ pending: "Pending", printed: "Marked printed", skipped: "No printing needed" })[state.progress.dayOneStatus]}</span>
                    </div>
                </>
            )}
        </div>
    );
}

function Wizard({ initial, reload }: { initial: SetupState; reload: () => void }) {
    const { user, capabilities, workflowCapabilities } = useAuth();
    const [goToPrint, setGoToPrint] = useState(false);
    const [state, setState] = useState(initial);
    const { detail, record } = state;
    const { id, revision } = detail.session;
    const status = checklist(state);
    const [step, setStep] = useState<Step>(() =>
        status.staffed && initial.progress.step ? initial.progress.step : status.next);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [savedDraft, setSavedDraft] = useState(false);
    const [dirty, setDirty] = useState(false);
    const alive = useRef(true);
    useEffect(() => {
        alive.current = true;
        return () => { alive.current = false; };
    }, []);

    async function selectStep(next: Step) {
        if (next === step || !canLeave({ dirty, saving: busy })) return;
        setBusy(true);
        setError("");
        setSavedDraft(false);
        try {
            const progress = await updateSetupProgress(id, { step: next });
            setState(current => ({ ...current, progress }));
            setStep(next);
            setDirty(false);
        } catch {
            setError("Could not save your place. Try again.");
        } finally {
            setBusy(false);
        }
    }

    async function saveInstructors(rows: InstructorRow[], draft = false) {
        if (busy) return;
        // Drafts retain blank imported slots so their class assignments survive.
        const roster = rows
            .filter(row => !draft || row.id || row.display_name.trim())
            .map((row, position) => ({
                id: row.id, display_name: row.display_name.trim(), position,
                ...(row.link_account_id && { link_account_id: row.link_account_id }),
            }));
        if (!draft && roster.some(row => !row.display_name)) {
            setError("Enter a name for every instructor.");
            return;
        }
        setBusy(true);
        setError("");
        setSavedDraft(false);
        let instructorsSaved = false;
        try {
            // A draft stays here. Before the first schematic exists the next
            // step is certain, so the server can save both changes together.
            const knownStep = draft ? "instructors" : record ? undefined : "schematic";
            const result = await sessionsApi.replaceInstructors(id, roster, revision, knownStep);
            if (!alive.current) return;
            instructorsSaved = true;
            setDirty(false);
            const updated = {
                ...state,
                detail: {
                    ...detail,
                    instructors: result.instructors,
                    session: { ...detail.session, revision: result.revision ?? revision + 1 },
                },
            };
            setState(updated);
            // Existing schematics need a fresh assignment check. Older servers
            // also return just the roster. Only save the missing step in either case.
            const progress = result.progress ?? await updateSetupProgress(id, {
                step: knownStep ?? (checklist(updated).complete ? null : "schematic"),
            });
            if (!alive.current) return;
            const saved = { ...updated, progress };
            setState(saved);
            // Progress carries the accepted schematic revision. Check the
            // server's answer before leaving setup for the print centre.
            if (draft) setSavedDraft(true);
            else if (checklist(saved).complete) setGoToPrint(true);
            else setStep("schematic");
        } catch (err) {
            if (instructorsSaved) setError("Instructors saved. Could not save your place. Reload to continue.");
            else if (isConflictError(err)) setError("The session changed elsewhere. Reload before editing.");
            else setError("Could not save instructors. Check the names and try again.");
        } finally {
            setBusy(false);
        }
    }

    async function acceptAssignmentGaps() {
        if (busy || !record || dirty) return;
        setBusy(true);
        setError("");
        try {
            // The PATCH checks both revisions under the session lock.
            const progress = await updateSetupProgress(id, {
                step: null,
                acceptedRevision: record.revision,
                expectedSessionRevision: revision,
            });
            if (progress.acceptedRevision !== record.revision) throw new Error("Layout changed");
            if (alive.current) setGoToPrint(true);
        } catch {
            setError("Could not confirm these gaps. Reload and review the latest assignments.");
        } finally {
            setBusy(false);
        }
    }

    if (!capabilities || !user) return null;
    if (goToPrint) return <Navigate to="/print" />;
    return (
        <>
            <EditGuard dirty={dirty} saving={busy} />
            <TaskList step={step} staffed={status.staffed} complete={status.complete} busy={busy} select={selectStep} />
            <div>
                <p className="text-sm font-semibold">Task {step === "instructors" ? 1 : 2} of 2</p>
                <h1 className="mt-1 text-3xl font-semibold">{titles[step]}</h1>
            </div>
            {error && <p role="alert">{error} <button onClick={() => { if (canLeave({ dirty, saving: busy })) reload(); }} className={link}>Reload</button></p>}
            {savedDraft && <p role="status">Progress saved. You can continue here next time.</p>}
            {step === "instructors" ?
                <InstructorForm key={revision} sessionId={id} accountId={user.id} instructors={status.instructors} onEdit={changed => { setSavedDraft(false); setDirty(changed); }} busy={busy} onSave={saveInstructors} /> : (
                    <>
                        {!status.count && <p>No classes yet. <Link className={link} to="/">Upload CSV on Home</Link></p>}
                        {status.warning && (
                            <div className="grid gap-2 rounded-card border border-secondary/25 bg-accent p-4" role="status">
                                <p>Saved schematic · {status.warning}. Fix these assignments and save again, or leave the existing teaching assignments in place.</p>
                                {!status.confirmed && status.count > 0 && !status.differences.length && (
                                    <button className={primary} disabled={busy || dirty} onClick={acceptAssignmentGaps}>Mark complete anyway</button>
                                )}
                            </div>
                        )}
                        <SwimmingSchematic sessionId={id} userId={user.id} capabilities={capabilities}
                            workflowCapabilities={workflowCapabilities}
                            initial={state} onReload={reload} taskBusy={busy}
                            onDirty={setDirty} onSaving={setBusy}
                            onSaved={(detail, record) => {
                                const next = { detail, record, progress: state.progress };
                                setState(next);
                                setError("");
                                if (checklist(next).complete) setGoToPrint(true);
                            }}
                        />
                    </>
                )}
        </>
    );
}

function PrintProgress({ id }: { id: string }) {
    // Undefined while the session is loading. Only a bare session response
    // (older server or a different access mode) needs a separate status read.
    const [status, setStatus] = useState<SetupProgress["dayOneStatus"] | null>();
    const [error, setError] = useState(false);
    const [attempt, retry] = useState(0);
    const onProgressReady = useCallback((sessionId: string, value: SetupProgress["dayOneStatus"] | null) => {
        if (sessionId !== id) return;
        setError(false);
        setStatus(value);
    }, [id]);
    useEffect(() => {
        if (status !== null) return;
        const controller = new AbortController();
        const { signal } = controller;
        setError(false);
        getSetupProgress(id, signal).then(progress => {
            if (!signal.aborted) setStatus(progress.dayOneStatus);
        }).catch(err => {
            if (!signal.aborted && err?.status !== 403) setError(true);
        });
        return () => controller.abort();
    }, [id, attempt, status]);
    return (
        <>
            {error && <p role="alert">Could not load Day 1 printing status. <button className={link} onClick={() => retry(n => n + 1)}>Retry</button></p>}
            <PrintPage dayOneStatus={status ?? undefined} onProgressReady={onProgressReady} onDayOneStatus={async dayOneStatus => {
                const updated = await updateSetupProgress(id, { dayOneStatus });
                setStatus(updated.dayOneStatus);
            }} />
        </>
    );
}

export function SessionPrint() {
    const { capabilities, user, isGuest } = useAuth();
    const id = useSelectedSession();
    if (!capabilities || isGuest || !id) return <PrintPage />;
    return <PrintProgress key={user?.id + ":" + id} id={id} />;
}
