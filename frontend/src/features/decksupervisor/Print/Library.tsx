import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowPathIcon, CheckIcon, ChevronRightIcon } from "@heroicons/react/24/outline";
import { fetchRosterPrintUpdates } from "../../../lib/serverApi";
import { readQueue } from "./PrintUpdatesModal/usePrivatePrintUpdates";
import { Paper, sections, type PrintModel, type usePreview } from "./Preview";

export type PrintProps = {
    dayOneStatus?: "pending" | "printed" | "skipped";
    onDayOneStatus?: (status: "printed" | "skipped") => Promise<void>;
};

const outline = "inline-flex items-center justify-center gap-2 rounded border border-secondary/25 px-4 min-h-11 text-sm font-medium hover:bg-primary/10";
const action = "inline-flex items-center justify-center gap-2 rounded bg-primary text-accent px-4 min-h-11 text-sm font-semibold hover:opacity-90";
const surface = "grid min-w-0 items-center gap-4 rounded-card border border-secondary/20 bg-accent p-4 sm:px-5";

export function DayOneStatus({ dayOneStatus, onDayOneStatus }: PrintProps) {
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState(false);
    if (!dayOneStatus) return null;
    if (dayOneStatus !== "pending") return <span className="text-sm font-medium">{dayOneStatus === "printed" ? "Marked printed" : "No printing needed"}</span>;
    async function save(status: "printed" | "skipped") {
        setSaving(true);
        setError(false);
        try { await onDayOneStatus?.(status); }
        catch { setError(true); }
        finally { setSaving(false); }
    }
    return <div className="flex flex-wrap items-center gap-2 border-t border-secondary/20 pt-3">
        <span className="mr-auto text-sm font-medium">Day 1 printing pending</span>
        {onDayOneStatus && <>
            <button className={outline + " max-sm:w-full"} type="button" disabled={saving} onClick={() => void save("printed")}>Mark printed</button>
            <button className={outline + " max-sm:w-full"} type="button" disabled={saving} onClick={() => void save("skipped")}>No printing needed</button>
        </>}
        {error && <p role="alert">Could not save. Try again.</p>}
    </div>;
}

function useUpdateCount(model: PrintModel) {
    const [count, setCount] = useState<number | null | undefined>();
    const sessionId = model.currentSession?.id;
    const privateQueue = !!model.updateSheets;
    const snapshot = model.printSnapshot;
    const reviewed = useRef<PrintModel["printSnapshot"]>(undefined);
    const reviewing = model.activeModal === "updates";
    const enabled = !model.isGuest && !!sessionId && !reviewing;
    useEffect(() => {
        setCount(undefined);
        if (reviewing) reviewed.current = snapshot;
        if (!enabled) return;
        if (privateQueue && snapshot && snapshot !== reviewed.current) {
            setCount(snapshot.pending_updates);
            return;
        }
        const controller = new AbortController();
        const { signal } = controller;
        const rows = privateQueue ? readQueue(sessionId, signal) : fetchRosterPrintUpdates(sessionId).then(data => data.updates);
        void rows.then(list => { if (!signal.aborted) setCount(list.length); })
            .catch(() => { if (!signal.aborted) setCount(null); });
        return () => controller.abort();
    }, [sessionId, enabled, privateQueue, snapshot, reviewing]);
    return count;
}

function Updates({ model, count }: { model: PrintModel; count: ReturnType<typeof useUpdateCount> }) {
    const enabled = !model.isGuest && !!model.currentSession?.id;
    const Icon = count === 0 ? CheckIcon : ArrowPathIcon;
    return <section className={surface + " grid-cols-[auto_1fr] sm:grid-cols-[auto_1fr_auto]" + (count ? " border-l-4 border-l-primary" : "")}>
        <Icon aria-hidden className="size-10 rounded bg-primary/10 p-2 text-primary" />
        <div>
            <h3 className="text-lg font-semibold">Print updates</h3>
            <p className="text-sm text-secondary/80">{!enabled ? "Sign in to track roster changes." :
                count === undefined ? "Checking for changes…" : count === null ? "Could not check the queue." :
                count === 0 ? "All caught up. No reprints waiting." : count === 1 ? "1 class has a new roster." : count + " classes have new rosters."}</p>
        </div>
        <button type="button" className={(count ? action : outline) + " max-sm:col-span-2 sm:min-w-48"}
            onClick={() => model.setActiveModal("updates")}>{count === 0 ? "View queue" : "Review changes"} <ChevronRightIcon className="size-4" /></button>
    </section>;
}

const cards = [
    { key: "instructors", hint: "Attendance and skill sheets grouped by instructor." },
    { key: "masterlist", hint: "The full roster by class or in alphabetical order." },
    { key: "schematic", hint: "The class schedule and instructor assignments." },
] as const;

export function Library({ model, preview, openPack, ...status }: PrintProps & {
    model: PrintModel; preview: ReturnType<typeof usePreview>; openPack: (section: number) => void;
}) {
    // Keep the count through document dialogs. Only the updates dialog
    // can change the queue, so recheck it on return from there.
    const count = useUpdateCount(model);
    if (model.activeModal) return null;
    const thumbnail = (index: number) => preview.pages[index] ?? (index === 2 ? preview.pendingSheets : undefined);
    return <>
        <header className="flex flex-wrap items-center justify-between gap-3">
            <div><h2 className="text-2xl font-semibold">Print centre</h2>
                <p className="text-sm text-secondary/80">{model.sessionTitle}</p></div>
            <Link className={outline + " max-sm:w-full"} to="/session">Leave print centre</Link>
        </header>
        <section className={surface + " xl:grid-cols-[1fr_2fr_auto]"}>
            <div>
                <h3 className="text-xl font-semibold">Day 1 pack</h3>
                <p className="text-sm text-secondary/80" role="status">{preview.error || (preview.total ? preview.total + " pages for the whole team" : "Preparing preview…")}</p>
            </div>
            <div className="mx-auto grid w-full max-w-lg grid-cols-3 gap-3 sm:gap-7">
                {sections.map((label, index) => <button key={label} type="button" aria-label={`Preview ${label} in Day 1 pack`}
                    className="group relative grid min-w-0 content-start justify-items-center gap-2 text-xs font-medium hover:text-primary sm:text-sm"
                    onClick={() => openPack(index)}>
                    {index > 0 && <span aria-hidden className="absolute -left-3 top-1/4 text-secondary/70 sm:-left-5">+</span>}
                    <span aria-hidden className="block aspect-[1.82] w-full max-w-36 overflow-hidden rounded-sm border border-secondary/20 bg-white shadow-sm group-hover:border-primary">
                        <Paper thumbnail section={thumbnail(index)} />
                    </span>
                    {label}
                </button>)}
            </div>
            <button type="button" className={action + " min-w-48"} onClick={() => openPack(0)}>Open Day 1 pack <ChevronRightIcon className="size-4" /></button>
            {status.dayOneStatus && <div className="col-span-full"><DayOneStatus {...status} /></div>}
        </section>
        <Updates model={model} count={count} />
        <section>
            <h3 className="mb-3 text-lg font-semibold">Individual documents</h3>
            <div className="grid gap-3 sm:grid-cols-3">
                {cards.map(({ key, hint }, index) => <button type="button" key={key} aria-label={sections[2 - index]}
                    className="grid min-w-0 grid-cols-[32%_1fr] overflow-hidden rounded-card border border-secondary/20 bg-accent text-left hover:border-primary sm:grid-cols-1 sm:grid-rows-[auto_1fr]"
                    onClick={() => model.setActiveModal(key)}>
                    <span aria-hidden className="block h-28 overflow-hidden bg-primary/10 px-2 pt-3 sm:h-48 sm:px-5 sm:pt-5">
                        <span className="mx-auto block max-w-72 bg-white shadow"><Paper thumbnail section={thumbnail(2 - index)} /></span>
                    </span>
                    <span className="grid content-start gap-1 p-3 sm:p-4">
                        <span className="flex items-center justify-between gap-1 font-semibold sm:text-lg">{sections[2 - index]} <ChevronRightIcon className="size-4 shrink-0 text-primary" /></span>
                        <span className="text-sm text-secondary/80">{hint}</span>
                    </span>
                </button>)}
            </div>
        </section>
    </>;
}
