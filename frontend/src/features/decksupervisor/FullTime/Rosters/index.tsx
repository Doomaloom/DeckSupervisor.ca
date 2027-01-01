import { ChevronRightIcon } from "@heroicons/react/24/outline";
import { useEffect, useState } from "react";
import { customRostersApi, type CustomRosterGroup } from "../../../../lib/serverApi";
import type { ReviewClass, ReviewSession } from "../reviews";
import { ClassRosterDialog } from "./ClassRosterDialog";

const button = "grid min-h-12 w-full grid-cols-[1fr_auto_1rem] items-center gap-x-2 border-t border-line px-3 py-2 text-left hover:bg-hover sm:grid-cols-[1fr_1fr_6rem_8rem_1rem] sm:px-4";
const heading = "bg-bg px-3 py-1.5 text-sm font-semibold sm:px-4";
const teacher = (name: string) => <span className={"col-start-1 sm:col-start-auto " +
    (name === "Unassigned" ? "text-danger" : "")}>{name}</span>;

export default function Rosters({ row, rows, query }: { row: ReviewSession; rows: ReviewSession[]; query: string }) {
    const search = query.toLowerCase();
    const shifts = search ? rows.map(r => ({ ...r, classes: r.classes.filter(c =>
        [c.level, "#" + c.code, c.teacher].some(value => value.toLowerCase().includes(search))
    ) })).filter(r => r.classes.length) : [row];
    if (!shifts.length) return <p role="status">No classes match this search.</p>;
    const count = shifts.reduce((total, shift) => total + shift.classes.length, 0);
    return <div className="grid min-w-0 gap-4">
        {search && <p role="status">{count} {count === 1 ? "class" : "classes"} found</p>}
        {shifts.map(shift => <Shift key={shift.id} row={shift} searching={!!search} />)}
    </div>;
}

function Shift({ row, searching }: { row: ReviewSession; searching: boolean }) {
    const [selected, select] = useState<string>();
    const groups = new Map<string, ReviewClass[]>();
    for (const course of [...row.classes].sort((a, b) => a.start_time.localeCompare(b.start_time))) {
        const lessons = groups.get(course.time) ?? [];
        lessons.push(course);
        groups.set(course.time, lessons);
    }
    const course = row.classes.find(c => c.id === selected);
    return <section className="min-w-0 overflow-hidden rounded-card border border-line bg-accent [overflow-wrap:anywhere]">
        <header className="flex flex-wrap items-baseline gap-x-4 gap-y-1 p-3 sm:px-4">
            <h2 className="text-lg font-semibold">{row.pool} · {row.day}</h2>
            <span className="text-sm text-muted">{row.time} · Supervisor {row.name}</span>
        </header>
        {!groups.size && <p className="p-4">No classes scheduled.</p>}
        {Array.from(groups, ([time, lessons]) => <div key={time}>
            <h3 className={heading}>{time}</h3>
            {lessons.map(c => <button key={c.id} className={button} type="button" onClick={() => select(c.id)}>
                <strong className="text-secondary">{c.level}</strong>
                {teacher(c.teacher)}
                <span className="col-start-1 text-sm text-muted sm:col-start-auto">#{c.code}</span>
                <span className="col-start-2 row-start-1 text-right text-sm sm:col-start-auto sm:row-start-auto">{c.count === null ? "Count unknown" : c.count + " enrolled"}</span>
                <ChevronRightIcon aria-hidden className="col-start-3 row-start-1 size-4 text-secondary sm:col-start-auto sm:row-start-auto" />
            </button>)}
        </div>)}
        {!searching && <CustomGroups row={row} />}
        {course && <ClassRosterDialog row={row} course={course} close={() => select(undefined)} />}
    </section>;
}

function CustomGroups({ row }: { row: ReviewSession }) {
    const [result, setResult] = useState<{ row: ReviewSession; groups: CustomRosterGroup[] | null }>();
    const [selected, select] = useState<string>();
    // A refresh of the same session can revoke coverage or change responsibility.
    const groups = result?.row === row ? result.groups : undefined;
    const group = groups?.find(g => g.id === selected);
    useEffect(() => {
        const controller = new AbortController();
        select(undefined);
        void customRostersApi.review(row.id, controller.signal).then(({ groups }) => {
            if (!controller.signal.aborted) setResult({
                row, groups: groups.filter(g => g.session_id === row.id && (g.weekday == null || g.weekday === row.weekday)),
            });
        }).catch(() => { if (!controller.signal.aborted) setResult({ row, groups: null }); });
        return () => controller.abort();
    }, [row]);
    if (!row.responsible && groups?.length === 0) return null;
    return <>
        <h3 className={heading}>Custom rosters</h3>
        {!groups?.length && <p className="p-3 text-sm text-muted" role="status">{groups === undefined
            ? "Checking custom rosters…" : groups === null ? "Custom rosters unavailable." : "No custom rosters."}</p>}
        {groups?.map(g => <button key={g.id} type="button" className={button} onClick={() => select(g.id)}>
            <strong className="text-secondary">{g.label}</strong>
            {teacher(row.instructors.find(i => i.id === g.session_instructor_id)?.display_name || "Unassigned")}
            <span className="col-start-1 text-sm text-muted sm:col-start-auto">{row.classes.filter(c => g.class_ids.includes(c.id)).map(c => "#" + c.code).join(", ")}</span>
            <span className="col-start-2 row-start-1 text-right text-sm sm:col-start-auto sm:row-start-auto">{g.enrolment_ids.length} enrolled</span>
            <ChevronRightIcon aria-hidden className="col-start-3 row-start-1 size-4 text-secondary sm:col-start-auto sm:row-start-auto" />
        </button>)}
        {group && <ClassRosterDialog row={row} group={group} close={() => select(undefined)} />}
    </>;
}
