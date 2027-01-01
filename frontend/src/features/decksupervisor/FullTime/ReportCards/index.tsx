import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronRightIcon } from "@heroicons/react/24/outline";
import { LevelBands } from "../../ReportCards/CountGrid";
import type { ReviewSession } from "../reviews";
import { instructors, summarize, type Source } from "./totals";

const button = "min-h-10 rounded border border-secondary px-3 text-sm font-semibold text-secondary hover:bg-hover";

function Total({ summary, provisional }: { summary: ReturnType<typeof summarize>; provisional: boolean }) {
    const { total, missing } = summary;
    return <span className="grid text-right tabular-nums">
        <strong>{total === null ? "Unavailable" : `${total} ${total === 1 ? "card" : "cards"}`}</strong>{" "}
        {total !== null && (missing || provisional) && <span className="text-sm text-muted">
            {[missing && "Partial", provisional && "Provisional"].filter(Boolean).join(" · ")}
        </span>}
    </span>;
}

function Session({ source: { row, courses } }: { source: Source }) {
    return <section className="grid gap-2 border-t border-line pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
                <h4 className="font-semibold">{row.pool} · {row.day} · {row.time}</h4>
                <p className="text-sm text-muted">{row.name} · {row.start_date} – {row.end_date}</p>
                {row.changed && <p className="text-sm font-semibold text-secondary">Roster changed since last refresh</p>}
                {!row.assignments && <p className="text-sm text-muted">Missing layout · Class assignments shown</p>}
            </div>
            <Total summary={summarize(courses)} provisional={!row.assignments} />
        </div>
        {courses.map(course => <div key={course.id} className="grid gap-2 py-1 text-sm">
            <div className="flex justify-between gap-2">
                <span>{course.level} · {course.time} · {course.code}</span>
                <strong>{course.count ?? "Unavailable"}</strong>{" "}
            </div>
            {!!course.count && <LevelBands levels={summarize([course]).levels} />}
        </div>)}
    </section>;
}

function report(sources: Source[]) {
    return {
        sources,
        summary: summarize(sources.flatMap(source => source.courses)),
        provisional: sources.some(source => !source.row.assignments),
    };
}

function Details({ name, data, close }: { name: string; data: ReturnType<typeof report>; close: () => void }) {
    const ref = useRef<HTMLDialogElement>(null);
    const [sessions, setSessions] = useState(false);
    useLayoutEffect(() => {
        const dialog = ref.current!;
        if (dialog.showModal) dialog.showModal();
        else dialog.open = true;
        return () => dialog.close?.();
    }, []);
    const { summary, provisional, sources } = data;
    return <dialog ref={ref} aria-label={name} onCancel={close}
        className="m-auto max-h-[85dvh] w-[min(36rem,94vw)] rounded-card bg-accent p-4 text-text shadow-xl backdrop:bg-black/45">
        <div className="grid gap-4 [overflow-wrap:anywhere]">
            <div className="flex items-center justify-between gap-3">
                <h3 className="text-xl font-semibold">{name}</h3>
                <button className={button} onClick={close}>Close</button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-baseline gap-2">Total <Total {...data} /></div>
                <button className={button} onClick={() => setSessions(!sessions)}>
                    {sessions ? "View by level" : "View source sessions"}
                </button>
            </div>
            {provisional && <p className="text-sm text-muted">A layout is missing. Instructor assignments are provisional.</p>}
            {summary.missing && <p className="text-sm text-muted">Classes without confirmed rosters are excluded.</p>}
            {sessions ? sources.map(source => <Session key={source.row.id} source={source} />)
                : summary.levels.length ? <div className="px-2"><LevelBands levels={summary.levels} /></div>
                : summary.total === 0 && <p>No cards in confirmed rosters.</p>}
        </div>
    </dialog>;
}

export default function ReportCards({ rows }: { rows: ReviewSession[] }) {
    const [selected, select] = useState<string>();
    const teachers = useMemo(() => instructors(rows).map(({ id, name, sources }) => ({
        id, name, data: report([...sources.values()]),
    })), [rows]);
    const active = teachers.find(t => t.id === selected);
    return <section className="grid gap-3">
        <div>
            <h2 className="text-lg font-semibold">Cards by instructor</h2>
            <p className="text-sm text-muted">Current confirmed bookings only. Roster changes replace previous counts.</p>
            {teachers.some(t => t.data.provisional) &&
                <p className="text-sm text-muted">Missing layouts make some instructor assignments provisional.</p>}
        </div>
        {teachers.length ? <div className="divide-y divide-line rounded-card border border-line bg-accent">
            {teachers.map(({ id, name, data }) => <button key={id} aria-haspopup="dialog" onClick={() => select(id)}
                className="grid min-h-12 w-full grid-cols-[minmax(0,1fr)_auto_18px] items-center gap-2 px-3 py-3 text-left hover:bg-hover sm:gap-3 sm:px-4">
                <span className="[overflow-wrap:anywhere]">{name}</span>{" "}
                <Total {...data} />
                <ChevronRightIcon aria-hidden="true" className="size-[18px]" />
            </button>)}
        </div> : <p>No classes in these sessions.</p>}
        {active && <Details name={active.name} data={active.data} close={() => select(undefined)} />}
    </section>;
}
