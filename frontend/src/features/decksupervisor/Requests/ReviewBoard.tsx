import { tabButtonClass } from "./Requests.logic";
import { useEffect, useRef, useState } from "react";
import { SCHEDULE_SLOT_HEIGHT, SLOT_HEIGHT_REM, SLOT_MINUTES } from "../../../shared/schedule/constants";
import TimeRail from "../../../shared/components/TimeRail/TimeRail.component";
import { buildTimeLabels } from "../../../shared/schedule/time";
import { WeekPicker } from "../FullTime/WeekPicker";
import { getCapacity, getCapacityClass } from "../Schematic/utils/capacity";
import { formatDayLabel } from "./utils/assignmentKeys";
import { requestKey } from "../../../shared/session/confirmedLocks";
import type { Comparison, ReviewClass } from "./review";

type Props = {
    classes: ReviewClass[];
    byClass: Map<ReviewClass, Comparison>;
    open: (c: ReviewClass) => void;
    focus?: ReviewClass;
    clearFocus: () => void;
    disabled: boolean;
    confirmBatch: (choices: Comparison["choices"]) => void;
};

function time(minutes: number) {
    return [Math.floor(minutes / 60), minutes % 60].map((n) => String(n).padStart(2, "0")).join(":");
}

function sessions(classes: ReviewClass[]) {
    const rows = new Map<string, ReviewClass[]>();
    for (const c of classes) {
        const key = JSON.stringify([c.roster.location, requestKey(c.term), c.day, c.start < 720]);
        const list = rows.get(key) ?? [];
        list.push(c);
        rows.set(key, list);
    }
    return [...rows].map(([id, items]) => {
        const first = items[0];
        const end = Math.max(...items.map((c) => c.end));
        return {
            id,
            pool: first.roster.location,
            day: formatDayLabel(first.day),
            period: first.start < 720 ? "AM" : "PM",
            time: time(first.start) + " – " + time(end),
            items,
            end,
        };
    });
}

const stages = ["Needs resolution", "Waiting confirmation", "Confirmed"];
function stage(t: Comparison) {
    if (t.ties.size) return 0;
    return [...t.choices.keys()].some((c) => !c.saved) ? 1 : 2;
}

export function ReviewBoard({ classes, byClass, open, focus, clearFocus, disabled, confirmBatch }: Props) {
    const batch = useRef<HTMLDialogElement>(null);
    const [checked, select] = useState(new Map<ReviewClass, string>());
    const [id, pick] = useState("");
    const target = useRef<HTMLButtonElement>(null);
    const rows = sessions(classes);
    const row =
        rows.find((r) => focus && r.items.includes(focus)) ?? rows.find((r) => r.id === id) ?? rows[0];
    useEffect(() => {
        if (focus) {
            target.current?.focus({ preventScroll: true });
            target.current?.scrollIntoView?.({ block: "nearest", inline: "center" });
        }
    }, [focus]);
    if (!row) return <p>No registered classes.</p>;
    const tasks = [...new Set(row.items.map((c) => byClass.get(c)).filter((t): t is Comparison => !!t))];
    const waiting = row.items.flatMap((c) => {
        const task = byClass.get(c);
        const name = task?.choices.get(c);
        return task && stage(task) === 1 && name && !c.saved ? [[c, name] as const] : [];
    });
    const start = Math.floor(row.items[0].start / 15) * 15;
    const labels = buildTimeLabels(time(start), time(row.end));
    const lanes: ReviewClass[][] = [];
    for (const c of row.items) {
        const lane = lanes.find((l) => l[l.length - 1].end <= c.start);
        if (lane) lane.push(c);
        else lanes.push([c]);
    }
    const rail = (
        <TimeRail
            labels={labels}
            headerHeightRem={3}
            slotHeightRem={SLOT_HEIGHT_REM}
            slotHeight={SCHEDULE_SLOT_HEIGHT}
            headerClassName="bg-primary"
            rowBorderClassName="border-secondary/20"
            className="w-16 shrink-0 bg-accent text-xs"
        />
    );
    return (
        <>
            <WeekPicker
                rows={rows}
                row={row}
                pick={(r) => {
                    pick(r.id);
                    clearFocus();
                }}
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">
                    {row.pool} · {row.day} {row.time} · {row.items[0].term}
                </h2>
                {!!waiting.length && (
                    <button
                        className={tabButtonClass(true)}
                        disabled={disabled}
                        onClick={() => {
                            select(new Map(waiting));
                            batch.current?.showModal();
                        }}
                    >
                        Review &amp; confirm ({waiting.length})
                    </button>
                )}
            </div>
            <dialog
                ref={batch}
                aria-label="Confirm assignments"
                className="request-dialog rounded-xl bg-accent p-4"
            >
                <h2 className="text-lg font-semibold">
                    Confirm assignments · {row.pool} · {row.day} {row.period}
                </h2>
                <p>Checked assignments will lock for the supervisor. Ties stay on your to-do list.</p>
                {waiting.map(([c, name]) => (
                    <label
                        className="flex min-h-12 items-center gap-3 border-b border-secondary/20"
                        key={c.key}
                    >
                        <input
                            type="checkbox"
                            checked={checked.has(c)}
                            onChange={(e) => {
                                const next = new Map(checked);
                                if (e.target.checked) next.set(c, name);
                                else next.delete(c);
                                select(next);
                            }}
                        />
                        {c.roster.time} · {name} · {c.roster.serviceName} ({c.roster.code})
                    </label>
                ))}
                <div className="mt-3 flex flex-wrap justify-end gap-2">
                    <button className={tabButtonClass(false)} onClick={() => batch.current?.close()}>
                        Cancel
                    </button>
                    <button
                        className={tabButtonClass(true)}
                        disabled={disabled || !checked.size}
                        onClick={() => {
                            batch.current?.close();
                            confirmBatch(checked);
                        }}
                    >
                        Confirm and lock {checked.size} assignment{checked.size === 1 ? "" : "s"}
                    </button>
                </div>
            </dialog>
            <p className="text-sm">
                Gold classes need resolution. Yellow names await confirmation. Green names are confirmed.
            </p>
            <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_15rem]">
                <section
                    aria-label="Session checklist"
                    className="lg:order-last self-start rounded-2xl border border-secondary/20 bg-accent p-3 text-sm max-lg:max-h-56 max-lg:overflow-auto"
                >
                    <h3 className="font-semibold">
                        To-do list · {tasks.filter((t) => stage(t) !== 2).length} left
                    </h3>
                    {stages.map((name, i) => {
                        const group = tasks.filter((t) => stage(t) === i);
                        const items = group.map((t) => {
                            const c = t.classes.find((c) => row.items.includes(c))!;
                            return (
                                <button
                                    key={c.key}
                                    className="mt-1 block w-full rounded-lg border border-secondary/20 p-2 text-left hover:bg-bg"
                                    onClick={() => open(c)}
                                >
                                    <strong>
                                        {c.roster.time} ·{" "}
                                        {t.choices.get(c) ?? [...t.conflicts][0] ?? c.roster.serviceName}
                                    </strong>
                                    <span className="block">
                                        {t.conflicts.size && i !== 2
                                            ? "Double-booked · " + t.classes.length + " classes"
                                            : c.roster.serviceName + " · " + c.roster.code}
                                    </span>
                                </button>
                            );
                        });
                        return i === 2 ? (
                            <details key={name} className="mt-3">
                                <summary className="cursor-pointer">
                                    {name} ({group.length})
                                </summary>
                                {items}
                            </details>
                        ) : (
                            <div key={name}>
                                <h4 className="mt-3 font-semibold">
                                    {name} ({group.length})
                                </h4>
                                {items}
                            </div>
                        );
                    })}
                </section>
                <div
                    className="min-w-0 self-start overflow-x-auto rounded-2xl border border-secondary/20 bg-accent"
                    aria-label="Class schematic"
                >
                    <div
                        className="flex border-b-8 border-primary"
                        style={{ minWidth: 8 + lanes.length * 12 + "rem" }}
                    >
                        <div className="sticky left-0 z-10">{rail}</div>
                        {lanes.map((lane, index) => (
                            <div key={index} className="min-w-0 flex-1">
                                <h3 className="flex h-12 items-center justify-center border-l border-accent/40 bg-primary font-semibold text-accent">
                                    Class {index + 1}
                                </h3>
                                <div
                                    className="relative border-l border-secondary/20"
                                    style={{ height: `calc(${labels.length} * ${SCHEDULE_SLOT_HEIGHT})` }}
                                >
                                    {labels.map((label) => (
                                        <div
                                            key={label}
                                            style={{ height: SCHEDULE_SLOT_HEIGHT }}
                                            className="border-b border-secondary/20"
                                        />
                                    ))}
                                    {lane.map((c) => {
                                        const task = byClass.get(c);
                                        const name = task?.choices.get(c);
                                        const conflict =
                                            task &&
                                            stage(task) !== 2 &&
                                            [...task.conflicts].find((n) => c.votes.has(n));
                                        const course = {
                                            level: c.roster.serviceName,
                                            code: c.roster.code,
                                            startTime: time(c.start),
                                            endTime: time(c.end),
                                            startMinutes: c.start,
                                            endMinutes: c.end,
                                            runningTime: c.end - c.start,
                                            studentCount: c.roster.studentCount ?? c.roster.students.length,
                                        };
                                        const capacity = getCapacity(course);
                                        return (
                                            <button
                                                key={c.key}
                                                ref={c === focus ? target : undefined}
                                                disabled={!task}
                                                onClick={() => open(c)}
                                                aria-label={
                                                    course.level +
                                                    " " +
                                                    course.code +
                                                    " " +
                                                    (conflict ? conflict + " double-booked " : "") +
                                                    (c.saved
                                                        ? "Confirmed "
                                                        : name
                                                          ? "Waiting confirmation "
                                                          : "") +
                                                    (name ?? "") +
                                                    " " +
                                                    c.roster.time
                                                }
                                                aria-haspopup={task ? "dialog" : undefined}
                                                aria-current={focus === c || undefined}
                                                className={
                                                    "review-course " +
                                                    (task?.ties.has(c) ? "bg-yellow-100 text-yellow-950" : "bg-accent")
                                                }
                                                style={{
                                                    top: `calc(${(c.start - start) / SLOT_MINUTES} * ${SCHEDULE_SLOT_HEIGHT})`,
                                                    height: `calc(${(c.end - c.start) / SLOT_MINUTES} * ${SCHEDULE_SLOT_HEIGHT})`,
                                                }}
                                            >
                                                <span className="w-full truncate px-1">
                                                    <strong>{course.level}</strong> · {course.code}
                                                </span>
                                                {conflict && (
                                                    <strong className="w-full truncate text-xs text-danger">
                                                        {conflict} double-booked
                                                    </strong>
                                                )}
                                                {task && (
                                                    <span
                                                        className={
                                                            "w-full truncate rounded px-1 text-xs font-semibold " +
                                                            (c.saved
                                                                ? "bg-emerald-700 text-white"
                                                                : name
                                                                  ? "bg-yellow-300 text-black"
                                                                  : task.ties.has(c) ? "bg-yellow-300 text-yellow-950" : "bg-bg")
                                                        }
                                                    >
                                                        {name
                                                            ? (c.saved ? "Confirmed · " : "★ ") +
                                                              name +
                                                              " (" +
                                                              (c.votes.get(name) ?? 0) +
                                                              ")"
                                                            : task.ties.has(c)
                                                              ? (conflict ? c.votes.get(conflict) + (c.votes.get(conflict) === 1 ? " request" : " requests") : "Tie · choose")
                                                              : "Open · review"}
                                                        {!c.saved && c.votes.size > 1 &&
                                                            " · " + (c.votes.size - 1) + " other" + (name ? "" : " instructor") + (c.votes.size > 2 ? "s" : "")}
                                                        <span aria-hidden="true"> ›</span>
                                                    </span>
                                                )}
                                                <span
                                                    className={
                                                        "mt-auto w-full border-t border-secondary/50 text-xs " +
                                                        getCapacityClass(course, capacity)
                                                    }
                                                >
                                                    {course.studentCount} of {capacity}
                                                </span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        ))}
                        <div className="sticky right-0 max-sm:hidden">{rail}</div>
                    </div>
                </div>
            </div>
        </>
    );
}
