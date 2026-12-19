import { useContext, useLayoutEffect, useRef, useState } from "react";
import { TextInput } from "../../../general-components";
import { StartingDraftContext, type StartingDraft, type InstructorRow as Row } from "./StartingDraft";
import type { SwimmingSessionInstructor } from "../../../lib/serverApi";

type Props = { starting: StartingDraft } | {
    starting?: undefined;
    sessionId: string;
    accountId: string;
    instructors: SwimmingSessionInstructor[];
    busy: boolean;
    onEdit: (dirty: boolean) => void;
    onSave: (rows: Row[], draft?: boolean) => void;
};

function changed(rows: Row[], instructors: SwimmingSessionInstructor[]) {
    const initial: Row[] = instructors.length ? instructors : [{ display_name: "" }];
    return rows.length !== initial.length || rows.some((row, i) =>
        row.id !== initial[i].id || row.display_name !== initial[i].display_name);
}

export default function InstructorForm(props: Props) {
    const { starting } = props;
    const instructors = starting ? [] : props.instructors;
    const busy = !starting && props.busy;
    const handoff = useContext(StartingDraftContext);
    const form = useRef<HTMLFormElement>(null);
    const [draft] = useState(() => {
        const value = handoff?.current;
        if (!starting && value && props.sessionId === value.sessionId && props.accountId === value.accountId) return value;
    });
    const [stale] = useState(() => !!draft && (instructors.length !== draft.slotIds?.length ||
        instructors.some((row, i) => row.id !== draft.slotIds?.[i] || row.account_id || row.display_name.trim())));
    const [rows, setRows] = useState<Row[]>(() => {
        if (starting) return starting.rows;
        if (draft && !stale) return draft.rows.map(({ slot, display_name }) =>
            slot === undefined ? { display_name } : { ...instructors[slot], display_name });
        return instructors.length ? instructors : [{ display_name: "" }];
    });
    useLayoutEffect(() => {
        if (!starting) return;
        starting.form = form.current;
        return () => { starting.form = null; };
    }, [starting]);
    useLayoutEffect(() => {
        if (starting || !handoff?.current) return;
        handoff.current = null;
        if (!draft || stale) return;
        props.onEdit(changed(rows, instructors));
        const active = document.activeElement;
        if (active instanceof HTMLInputElement && draft.form?.contains(active)) {
            const index = Array.from(draft.form.querySelectorAll("input")).indexOf(active);
            const input = form.current?.querySelectorAll("input")[index];
            input?.focus();
            input?.setSelectionRange(active.selectionStart, active.selectionEnd);
        }
    }, [draft, handoff, instructors, props, rows, stale, starting]);
    function edit(next: Row[]) {
        setRows(next);
        if (starting) {
            starting.rows = next;
            return;
        }
        props.onEdit(changed(next, instructors));
    }
    const removed = instructors.filter(original =>
        (original.display_name.trim() || original.account_id) && !rows.some(row => row.id === original.id));
    const canSaveDraft = rows.some(row => row.display_name.trim()) &&
        rows.every(row => row.display_name.trim() || !row.id ||
            !instructors.find(original => original.id === row.id)?.display_name.trim());
    return (
        <form ref={form} className="grid max-w-2xl gap-5" onSubmit={event => {
            event.preventDefault();
            if (!starting) props.onSave(rows);
        }}>
            {stale && <p role="alert">The instructor list changed during import. Review it and re-enter your names.</p>}
            <p>Enter one name per instructor. You can add or remove instructors without removing classes.</p>
            <fieldset className="grid gap-3" disabled={busy}>
                {rows.map((row, index) => (
                    <div key={row.id ?? row.slot ?? "added-" + index} className="flex items-end gap-2">
                        <label className="grid min-w-0 flex-1 gap-1 text-sm font-medium">
                            Instructor {index + 1}{row.account_id ? " · Linked account" : ""}
                            <TextInput required pattern=".*\S.*" value={row.display_name}
                                className="min-h-11 min-w-0 text-base"
                                onChange={event => edit(rows.map((item, i) =>
                                    i === index ? { ...item, display_name: event.target.value } : item))}
                            />
                        </label>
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
                {starting ? <p role="status">Importing the roster… You can enter names now.</p> : (
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                        <button className="min-h-11 rounded bg-primary px-5 py-2 font-semibold text-accent max-sm:w-full">
                            {busy ? "Saving…" : "Save and continue"}
                        </button>
                        <button type="button" disabled={!canSaveDraft}
                            className="min-h-11 font-semibold underline disabled:opacity-50 max-sm:w-full"
                            onClick={() => props.onSave(rows, true)}>
                            Save for later
                        </button>
                    </div>
                )}
            </fieldset>
        </form>
    );
}
