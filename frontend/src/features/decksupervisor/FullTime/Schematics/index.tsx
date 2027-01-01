import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { SLOT_HEIGHT_REM } from "../../../../shared/schedule/constants";
import SchematicBoard from "../../Schematic/SchematicBoard/SchematicBoard.component";
import { ClassRosterDialog } from "../Rosters/ClassRosterDialog";
import type { ReviewSession } from "../reviews";
import { reviewBoard } from "./board";

const noop = () => {};
const button = "min-h-11 rounded border border-secondary bg-accent px-3 text-sm font-semibold text-secondary hover:bg-hover";

function Classes({ row, select, close }: { row: ReviewSession; select: (id: string) => void; close: () => void }) {
    const dialog = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        const node = dialog.current!;
        node.showModal?.();
        return () => node.close?.();
    }, []);
    return <dialog ref={dialog} open={typeof HTMLDialogElement.prototype.showModal !== "function" || undefined}
        onCancel={close} aria-label="Session classes"
        className="m-auto max-h-[90dvh] w-[min(36rem,94vw)] overflow-auto rounded-card border border-line bg-accent p-5 text-text shadow-xl backdrop:bg-black/40 [overflow-wrap:anywhere]">
        <div className="flex items-center justify-between gap-3">
            <h2 className="text-xl font-semibold">Session classes</h2>
            <button className={button} onClick={close}>Close</button>
        </div>
        <p className="my-3 text-sm text-muted">{row.pool} · {row.day} {row.time} · {row.name}</p>
        {[...row.classes].sort((a, b) => a.start_time.localeCompare(b.start_time)).map(course =>
            <button key={course.id} onClick={() => select(course.id)}
                className="flex w-full flex-wrap items-center justify-between gap-2 border-t border-line py-3 text-left hover:bg-hover">
                <span><strong>{course.level} · {course.code}</strong>
                    <span className="block text-sm text-muted">{course.time} · {course.teacher}</span>
                </span>
                <span className="text-sm">{course.count === null ? "Enrollment unavailable" : course.count + " enrolled"}</span>
            </button>)}
    </dialog>;
}

export default function Schematics({ row }: { row: ReviewSession }) {
    return <SessionBoard key={row.id} row={row} />;
}

function SessionBoard({ row }: { row: ReviewSession }) {
    const board = useMemo(() => reviewBoard(row), [row]);
    const [list, showList] = useState(false);
    const [selected, select] = useState<string>();
    const course = row.classes.find(c => c.id === selected);
    const missing = row.assignments === null;
    const unassigned = row.classes.filter(c => !c.instructorId).length;
    return <section className="min-w-0 space-y-3 [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
                <h2 className="text-lg font-semibold md:text-xl">{row.pool} · {row.day} {row.time}</h2>
                <p className="text-sm text-muted">Supervisor · {row.name} · {missing ? "Missing schematic" : "Saved schematic"}</p>
                {(unassigned > 0 || board.overlaps.size > 0) && <p className="text-sm font-semibold">
                    {[unassigned && unassigned + " unassigned", board.overlaps.size && board.overlaps.size + " overlapping classes"].filter(Boolean).join(" · ")}
                </p>}
            </div>
            {row.classes.length > 0 && <button className={button} onClick={() => showList(true)}>View classes</button>}
        </div>
        {!row.classes.length ? <p>No classes in this session.</p> : <>
            {missing && <p className="text-sm text-muted">Showing roster assignments until a schematic is available.</p>}
            <div className="min-w-0 [&_header]:hidden">
                <SchematicBoard {...board} readOnly sessionLabel={row.time} instructorOptions={[]}
                    scheduleHeightRem={board.timeLabels.length * SLOT_HEIGHT_REM}
                    onCourseSelect={card => select(card.classId)}
                    onInstructorChange={noop} onCourseDragStart={noop} onColumnDrop={noop} onCourseDrop={noop} />
            </div>
        </>}
        {list && !course && <Classes row={row} select={select} close={() => showList(false)} />}
        {course && <ClassRosterDialog row={row} course={course} close={() => select(undefined)} />}
    </section>;
}
