import { useContext, useLayoutEffect, useState } from "react";
import InstructorName from "../InstructorName";
import { duplicateInstructorLink } from "../session-management/utils/instructorLinks";
import { StartingDraftContext, type StartingDraft, type InstructorRow as Row } from "./StartingDraft";
import { rosterLockError } from "../Schematic/utils/confirmedLocks";
import type { SwimmingClass, SwimmingSessionInstructor } from "../../../lib/serverApi";

type Props = {
    sessionId: string;
    sessionRevision: number;
    startingDraft?: StartingDraft;
    instructors: SwimmingSessionInstructor[];
    classes: SwimmingClass[];
    busy: boolean;
    onEdit: (dirty: boolean) => void;
    onSave: (rows: Row[], draft?: boolean) => void;
};

function changed(rows: Row[], instructors: SwimmingSessionInstructor[]) {
    const initial: Row[] = instructors.length ? instructors : [{ display_name: "" }];
    return rows.length !== initial.length || rows.some((row, i) =>
        !!row.link_account_id || row.id !== initial[i].id || row.display_name !== initial[i].display_name);
}

function matchesImportedSlots(draft: StartingDraft, instructors: SwimmingSessionInstructor[]) {
    const { slotIds } = draft;
    if (!slotIds || slotIds.length !== instructors.length || draft.names.length < slotIds.length) return false;
    // Names entered during import belong to the original blank slots in order.
    // A linked account or a name saved elsewhere takes precedence over the draft.
    return instructors.every((row, index) =>
        row.id === slotIds[index] && !row.account_id && !row.display_name.trim());
}

export default function InstructorForm(props: Props) {
    const { instructors, busy } = props;
    const handoff = useContext(StartingDraftContext);
    const [draft] = useState(props.startingDraft);
    const [stale] = useState(() => !!draft && (!draft.sessionRevision ||
        draft.sessionRevision !== props.sessionRevision || !matchesImportedSlots(draft, instructors)));
    const [rows, setRows] = useState<Row[]>(() => {
        if (draft && !stale) return draft.names.map((display_name, slot) => {
            const choice = draft.links?.[slot];
            return { ...instructors[slot], display_name, ...(choice && { link_account_id: choice.id, choice }) };
        });
        return instructors.length ? instructors : [{ display_name: "" }];
    });
    const namedOrLinked = instructors.filter(row => row.display_name.trim() || row.account_id);
    const needsName = (row: Row) => !!row.link_account_id || namedOrLinked.some(original => original.id === row.id);
    const removed = namedOrLinked.filter(original => !rows.some(row => row.id === original.id));
    const duplicate = duplicateInstructorLink(rows);
    const cleared = rows.some(row => needsName(row) && !row.display_name.trim());
    const lockError = rosterLockError(props.classes, instructors, rows);
    const canSave = !lockError && !duplicate && !cleared && rows.some(row => row.display_name.trim());
    useLayoutEffect(() => {
        // Consume before saving, including when React replays effects in Strict Mode.
        if (!draft || handoff?.current !== draft) return;
        handoff.current = null;
        if (stale || !canSave) return;
        props.onEdit(true);
        props.onSave(rows, draft.saveForLater);
    }, [canSave, draft, handoff, props, rows, stale]);
    function edit(next: Row[]) {
        setRows(next);
        props.onEdit(changed(next, instructors));
    }
    return (
        <form className="grid max-w-2xl gap-5" onSubmit={event => {
            event.preventDefault();
            if (canSave) props.onSave(rows);
        }}>
            {stale && <p role="alert">The schedule or instructor list changed during import. Review it and re-enter your names.</p>}
            <p>Enter at least one name. You can fill in the rest later or remove instructors without removing classes.</p>
            <fieldset className="grid gap-3" disabled={busy}>
                {rows.map((row, index) => (
                    <div key={row.id ?? "added-" + index} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1">
                        <InstructorName row={row} sessionId={props.sessionId} busy={busy} required={needsName(row)}
                            label={`Instructor ${index + 1}${row.account_id ? " · Linked account" : ""}`}
                            onChange={change => edit(rows.map((item, i) =>
                                i === index ? { ...item, ...change } : item))}
                        />
                        {rows.length > 1 && (
                            <button type="button" aria-label={`Remove instructor ${index + 1}`} className="min-h-11 px-2 text-sm underline"
                                onClick={() => edit(rows.filter((_, i) => i !== index))}>
                                Remove
                            </button>
                        )}
                    </div>
                ))}
                {rows.length < 100 && (
                    <button className="min-h-11 justify-self-start text-sm font-semibold underline" type="button"
                        onClick={() => edit([...rows, { display_name: "" }])}>
                        + Add another instructor
                    </button>
                )}
                {removed.length > 0 && (
                    <p role="status">Saving will remove {removed.map(row => row.display_name.trim() || "a linked instructor").join(", ")} from this session and end their duty coverage.</p>
                )}
                {lockError && <p role="alert">{lockError}</p>}
                {duplicate && <p role="alert">{duplicate}</p>}
                {cleared && <p role="alert">Enter a name for each saved or linked instructor, or remove their row.</p>}
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                    <button disabled={!canSave} className="min-h-11 rounded bg-primary px-5 py-2 font-semibold text-accent disabled:opacity-50 max-sm:w-full">
                        {busy ? "Saving…" : "Save and continue"}
                    </button>
                    <button type="button" disabled={!canSave}
                        className="min-h-11 font-semibold underline disabled:opacity-50 max-sm:w-full"
                        onClick={() => props.onSave(rows, true)}>
                        Save for later
                    </button>
                </div>
            </fieldset>
        </form>
    );
}
