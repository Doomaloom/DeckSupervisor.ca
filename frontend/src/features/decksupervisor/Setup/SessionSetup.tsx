import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../../../app/providers/AuthContext";
import { getSetupProgress, updateSetupProgress, type SetupProgress } from "../../../lib/api/sessions/setup";
import { sessionsApi, schematicsV2Api } from "../../../lib/serverApi";
import { formatSessionTermLabel, formatSessionTimeRange } from "../../../shared/session/sessionLabels";
import { getWeekdayLabel, isConflictError } from "../session-management/utils/swimmingSessions";
import PrintPage from "../Print/Print.component";
import SwimmingSchematic, { unwrapSchematicRecord } from "../Schematic/SwimmingSchematic";
import { useSelectedSession } from "../Schematic/useSelectedSession";
import { canEditSchematicV2 } from "../Schematic/utils/layoutV2";
import { checklist, type SetupState } from "./checklist";
import InstructorForm from "./InstructorForm";
import TaskList, { type Step, titles } from "./TaskList";

const primary = "inline-flex min-h-11 items-center justify-center rounded bg-primary px-5 py-2 font-semibold text-accent max-sm:w-full";
const link = "inline-flex min-h-11 items-center font-semibold underline underline-offset-4";
const actions = "flex flex-wrap items-center gap-x-5 gap-y-1";

function ManualLinks() {
    return (
        <div className={actions}>
            <Link className={link} to="/session">Exit setup</Link>
            <Link className={link} to="/rosters">Go to Rosters</Link>
            <Link className={link} to="/">Home</Link>
        </div>
    );
}

function SessionPage({ guided }: { guided: boolean }) {
    const id = useSelectedSession();
    const { user } = useAuth();
    const [attempt, retry] = useState(0);
    if (!id) return <Link className={link} to="/">Choose a session on Home</Link>;
    return <LoadSetup key={[user?.id, id, guided, attempt].join(":")}
        id={id} guided={guided} reload={() => retry(n => n + 1)} />;
}

function LoadSetup({ id, guided, reload }: { id: string; guided: boolean; reload: () => void }) {
    const [state, setState] = useState<SetupState>();
    const [failed, setFailed] = useState(false);
    const [manual, setManual] = useState(false);
    const [params] = useSearchParams();
    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        async function load() {
            const response = await sessionsApi.current(id);
            if (signal.aborted) return;
            if (response.session.id !== id) throw new Error("Session changed");
            if (!canEditSchematicV2(response.access) || response.session.archived_at) {
                setManual(true);
                return;
            }
            const [record, progress] = await Promise.all([
                schematicsV2Api.get(id).catch(error => {
                    if (error?.status === 404) return null;
                    throw error;
                }),
                getSetupProgress(id, signal),
            ]);
            if (!signal.aborted) setState({
                detail: { ...response, classes: response.classes ?? [], instructors: response.instructors ?? [] },
                record: unwrapSchematicRecord(record), progress,
            });
        }
        void load().catch(() => { if (!signal.aborted) setFailed(true); });
        return () => controller.abort();
    }, [id]);

    if (manual) return guided ? <Navigate replace to="/session" /> : (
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
    if (!state) return (
        <div className="grid gap-4">
            {guided && <ManualLinks />}
            {failed ? <p role="alert">Could not load session setup. <button className={link} onClick={reload}>Retry</button></p> :
                <p role="status">Loading session…</p>}
            {!guided && <Link className={link} to="/">Home</Link>}
        </div>
    );
    const status = checklist(state);
    if (!guided && params.get("open") === "1") {
        return <Navigate replace to={status.complete ? "/session" : "/setup"} />;
    }
    const { session } = state.detail;
    const label = [
        session.centre_name, getWeekdayLabel(session.weekday),
        formatSessionTermLabel(session.season, session.year, session.start_date),
        formatSessionTimeRange(session.start_time, session.end_time),
    ].filter(Boolean).join(" · ");
    return (
        <div className="mx-auto grid w-full min-w-0 max-w-6xl grid-cols-1 gap-5 text-text">
            <header className={actions}>
                <p className="mr-auto text-sm font-medium">{label}</p>
                {guided ? <ManualLinks /> : <Link className={link} to="/">Switch session on Home</Link>}
            </header>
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
    const navigate = useNavigate();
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

    async function select(next: Step) {
        if (busy || next === step) return;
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

    async function saveInstructors(rows: { id?: string; display_name: string }[], draft = false) {
        if (busy) return;
        const roster = rows.filter(row => !draft || row.id || row.display_name.trim()).map((row, position) => ({
            id: row.id, display_name: row.display_name.trim(), position,
        }));
        if (!draft && roster.some(row => !row.display_name)) {
            setError("Enter a name for every instructor.");
            return;
        }
        setBusy(true);
        setError("");
        setSavedDraft(false);
        let saved = false;
        try {
            const result = await sessionsApi.replaceInstructors(id, roster, revision);
            if (!alive.current) return;
            saved = true;
            const next = { ...state, detail: {
                ...detail, instructors: result.instructors,
                session: { ...detail.session, revision: result.revision ?? revision + 1 },
            } };
            setState(next);
            const complete = checklist(next).complete;
            const progress = await updateSetupProgress(id, {
                step: draft ? "instructors" : complete ? null : "schematic",
            });
            if (!alive.current) return;
            setState({ ...next, progress });
            if (draft) setSavedDraft(true);
            else if (complete) navigate("/print");
            else setStep("schematic");
        } catch (err) {
            setError(saved ? "Instructors saved. Could not save your place. Reload to continue." :
                isConflictError(err) ? "The session changed elsewhere. Reload before editing." :
                    "Could not save instructors. Check the names and try again.");
        } finally {
            setBusy(false);
        }
    }

    async function accept() {
        if (busy || !record || dirty) return;
        setBusy(true);
        setError("");
        try {
            const latest = await sessionsApi.current(id);
            if (!alive.current) return;
            if (latest.session.revision !== revision) throw new Error("Session changed");
            const progress = await updateSetupProgress(id, { step: null, acceptedRevision: record.revision, expectedSessionRevision: revision });
            if (progress.acceptedRevision !== record.revision) throw new Error("Layout changed");
            if (alive.current) navigate("/print");
        } catch {
            setError("Could not confirm these gaps. Reload and review the latest assignments.");
        } finally {
            setBusy(false);
        }
    }

    if (!capabilities || !user) return null;
    return (
        <>
            <TaskList step={step} staffed={status.staffed} complete={status.complete} busy={busy} select={select} />
            <div>
                <p className="text-sm font-semibold">Task {step === "instructors" ? 1 : 2} of 2</p>
                <h1 className="mt-1 text-3xl font-semibold">{titles[step]}</h1>
            </div>
            {error && <p role="alert">{error} <button onClick={reload} className={link}>Reload</button></p>}
            {savedDraft && <p role="status">Progress saved. You can continue here next time.</p>}
            {step === "instructors" ?
                <InstructorForm key={revision} instructors={status.instructors} onEdit={() => setSavedDraft(false)} busy={busy} onSave={saveInstructors} /> : (
                    <>
                        {!status.count && <p>No classes yet. <Link className={link} to="/">Upload CSV on Home</Link></p>}
                        {status.warning && (
                            <div className="grid gap-2 rounded-card border border-secondary/25 bg-accent p-4" role="status">
                                <p>Saved schematic · {status.warning}. Fix these assignments and save again, or leave the existing teaching assignments in place.</p>
                                {!status.confirmed && status.count > 0 && !status.differences.length && (
                                    <button className={primary} disabled={busy || dirty} onClick={accept}>Mark complete anyway</button>
                                )}
                            </div>
                        )}
                        <SwimmingSchematic sessionId={id} userId={user.id} capabilities={capabilities}
                            workflowCapabilities={workflowCapabilities}
                            initial={state} onReload={reload}
                            onDirty={setDirty} onSaving={setBusy}
                            onSaved={(detail, record) => {
                                const next = { detail, record, progress: state.progress };
                                setState(next);
                                setError("");
                                if (checklist(next).complete) navigate("/print");
                            }}
                        />
                    </>
                )}
        </>
    );
}

export function GuidedSetup() {
    return <SessionPage guided />;
}

export function SessionOverview() {
    return <SessionPage guided={false} />;
}

function PrintProgress({ id }: { id: string }) {
    const [status, setStatus] = useState<SetupProgress["dayOneStatus"]>();
    const [error, setError] = useState(false);
    const [attempt, retry] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        setError(false);
        getSetupProgress(id, signal).then(progress => {
            if (!signal.aborted) setStatus(progress.dayOneStatus);
        }).catch(err => {
            if (!signal.aborted && err?.status !== 403) setError(true);
        });
        return () => controller.abort();
    }, [id, attempt]);
    return (
        <>
            {error && <p role="alert">Could not load Day 1 printing status. <button className={link} onClick={() => retry(n => n + 1)}>Retry</button></p>}
            <PrintPage dayOneStatus={status} onDayOneStatus={async dayOneStatus => {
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
