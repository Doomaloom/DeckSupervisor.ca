import { useContext, useLayoutEffect, useState } from "react";
import InstructorName from "../InstructorName";
import { duplicateInstructorLink } from "../session-management/utils/instructorLinks";
import { StartingDraftContext, type StartingDraft, type InstructorRow as Row } from "./StartingDraft";
import type { SwimmingSessionInstructor } from "../../../lib/serverApi";

type Props = {
    sessionId: string;
    accountId: string;
    instructors: SwimmingSessionInstructor[];
    busy: boolean;
    onEdit: (dirty: boolean) => void;
    onSave: (rows: Row[], draft?: boolean, imported?: boolean) => void;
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
    const [draft] = useState(() => {
        const value = handoff?.current;
        if (value && props.sessionId === value.sessionId && props.accountId === value.accountId) return value;
    });
    const [stale] = useState(() => !!draft && !matchesImportedSlots(draft, instructors));
    const [rows, setRows] = useState<Row[]>(() => {
        if (draft && !stale) return draft.names.map((display_name, slot) => ({ ...instructors[slot], display_name }));
        return instructors.length ? instructors : [{ display_name: "" }];
    });
    useLayoutEffect(() => {
        // Consume before saving, including when React replays effects in Strict Mode.
        if (!draft || handoff?.current !== draft) return;
        handoff.current = null;
        if (stale) return;
        props.onEdit(true);
        props.onSave(rows.filter(row => row.id || row.display_name.trim()), draft.saveForLater, true);
    }, [draft, handoff, props, rows, stale]);
    function edit(next: Row[]) {
        setRows(next);
        props.onEdit(changed(next, instructors));
    }
    const removed = instructors.filter(original =>
        (original.display_name.trim() || original.account_id) && !rows.some(row => row.id === original.id));
    const duplicate = duplicateInstructorLink(rows);
    const canSaveDraft = rows.some(row => row.display_name.trim()) &&
        rows.every(row => row.display_name.trim() || !row.id ||
            !instructors.find(original => original.id === row.id)?.display_name.trim());
    return (
        <form className="grid max-w-2xl gap-5" onSubmit={event => {
            event.preventDefault();
            if (!duplicate) props.onSave(rows);
        }}>
            {stale && <p role="alert">The instructor list changed during import. Review it and re-enter your names.</p>}
            <p>Enter one name per instructor. You can add or remove instructors without removing classes.</p>
            <fieldset className="grid gap-3" disabled={busy}>
                {rows.map((row, index) => (
                    <div key={row.id ?? "added-" + index} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1">
                        <InstructorName row={row} sessionId={props.sessionId} busy={busy}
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
                {duplicate && <p role="alert">{duplicate}</p>}
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                    <button disabled={!!duplicate} className="min-h-11 rounded bg-primary px-5 py-2 font-semibold text-accent disabled:opacity-50 max-sm:w-full">
                        {busy ? "Saving…" : "Save and continue"}
                    </button>
                    <button type="button" disabled={!canSaveDraft || !!duplicate}
                        className="min-h-11 font-semibold underline disabled:opacity-50 max-sm:w-full"
                        onClick={() => props.onSave(rows, true)}>
                        Save for later
                    </button>
                </div>
            </fieldset>
        </form>
    );
}
