import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CustomRosterGroup } from "../../../../lib/api/rosters/customRosters";
import { normalizeEventId } from "../../../../shared/csv/localRosterCsv";
import { loadClassRosterRecord, loadRostersFromWorkspace, rosterClassIds } from "../../../../shared/rosters/privateRoster";
import { useRosterIdentity } from "../../Rosters/hooks/useRosterIdentity";
import type { ReviewClass, ReviewSession } from "../reviews";
import { csvNames } from "./csvNames";

type Swimmer = { name: string; level: string; manual?: boolean };
type Selection = { row: ReviewSession; close: () => void } & (
    { course: ReviewClass; group?: never } | { group: CustomRosterGroup; course?: never }
);

export function ClassRosterDialog(props: Selection) {
    const { row, course, group, close } = props;
    const { accountId, locked, workspace } = useRosterIdentity();
    const dialog = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        const node = dialog.current!;
        node.showModal?.();
        return () => node.close?.();
    }, []);
    const teacher = course?.teacher ?? (row.instructors.find(i => i.id === group?.session_instructor_id)?.display_name || "Unassigned");
    const count = group ? group.enrolment_ids.length : course.count;
    return <dialog ref={dialog} open={typeof HTMLDialogElement.prototype.showModal !== "function" || undefined}
        onCancel={close} aria-label="Class roster"
        className="m-auto max-h-[90dvh] w-[min(34rem,94vw)] overflow-auto rounded-card border border-line bg-accent p-5 text-text shadow-xl backdrop:bg-black/40 [overflow-wrap:anywhere]">
        <div className="flex items-start justify-between gap-3">
            <h2 className="text-xl font-semibold">{group ? group.label : course.level + " #" + course.code}</h2>
            <button type="button" className="min-h-11 rounded border border-secondary px-3 font-semibold text-secondary hover:bg-hover" onClick={close}>Close</button>
        </div>
        <p className="text-sm text-muted">{row.pool} · {row.day} · {course?.time ?? row.time} · {row.term}</p>
        <p className="text-sm text-muted">Supervisor {row.name}</p>
        <p className="my-4 font-semibold">{teacher} · {count === null ? "Enrollment unavailable" : count + " enrolled"}</p>
        {locked || !accountId || workspace.accountId !== accountId || (group && !row.responsible)
            ? <p>Private roster unavailable.</p>
            : <Names {...props} key={[accountId, row.id, course?.id, group?.id].join(":")} />}
    </dialog>;
}

function Names({ row, course, group, close }: Selection) {
    const { workspace } = useRosterIdentity();
    const [names, setNames] = useState<Swimmer[] | null>();
    const [csv, setCsv] = useState<Swimmer[] | null>();
    const request = useRef(0);
    const dismiss = useRef(close);
    dismiss.current = close;
    useEffect(() => {
        let active = true;
        const clear = () => {
            active = false;
            request.current++;
            setNames(null);
            setCsv(undefined);
            dismiss.current();
        };
        const unsubscribe = workspace.onClear(clear);
        const roster = course
            ? loadClassRosterRecord(workspace, row.id, course.id).then(record => record?.payload ?? null)
            : loadRostersFromWorkspace({ workspace, sessionId: row.id });
        void roster.then(payload => {
            if (!active) return;
            const allowed = new Map(row.classes.map(c => [c.id, normalizeEventId(c.code)]));
            const members = new Set(group?.enrolment_ids);
            const students = payload?.students.filter(s => !s.waitlist && s.class_id && allowed.get(s.class_id) === normalizeEventId(s.code) &&
                (course ? s.class_id === course.id : group.class_ids.includes(s.class_id) &&
                    !!s.enrolment_id && members.has(s.enrolment_id)));
            if (!students || (course && !rosterClassIds(payload).has(course.id))) return setNames(null);
            setNames(students.map(({ name, level, manual }) => ({ name, level, manual })));
        }).catch(() => { if (active) setNames(null); });
        return () => { active = false; request.current++; unsubscribe(); };
    }, [workspace.workspace, row, course, group]);

    async function read(file: File, selected: ReviewClass) {
        const id = ++request.current;
        setCsv(undefined);
        try {
            const text = await file.text();
            if (id === request.current) setCsv(csvNames(text, row, selected));
        } catch {
            if (id === request.current) setCsv(null);
        }
    }
    const swimmers = csv ?? names;
    const expected = group ? group.enrolment_ids.length : course.count;
    return <>
        <h3 className="font-semibold">{csv ? "CSV preview" : "On this device"}</h3>
        {swimmers === undefined ? <p role="status">Checking roster…</p>
            : swimmers === null ? <p>Names unavailable on this device.</p>
            : <>
                {expected !== null && expected !== swimmers.length &&
                    <p role="status">This copy has {swimmers.length} names and differs from the saved total.</p>}
                {!swimmers.length && <p>No names in this copy.</p>}
                <ul className="divide-y divide-line">{swimmers.map((s, index) =>
                    <li className="flex flex-wrap justify-between gap-2 py-2" key={index}>
                        <strong>{s.name}</strong><span>{s.manual && "Family member · "}{s.level}</span>
                    </li>)}</ul>
            </>}
        {course && <div className="mt-4 border-t border-line pt-3 text-sm">
            <label className="block font-semibold">Preview names from a roster CSV
                <input type="file" accept=".csv,text/csv" className="mt-2 block w-full file:mr-2 file:rounded file:border file:border-secondary file:px-3 file:py-2"
                    onChange={e => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (file) void read(file, course);
                    }} />
            </label>
            <p className="mt-1 text-muted">Only this class is shown. The file stays on this device and closes with this preview.</p>
            {csv === null && <p role="alert">Could not verify one matching roster. Check the pool, dates, weekday, level, time and event code.</p>}
            {csv && <button type="button" className="mt-2 font-semibold text-secondary underline" onClick={() => setCsv(undefined)}>Close CSV preview</button>}
        </div>}
    </>;
}
