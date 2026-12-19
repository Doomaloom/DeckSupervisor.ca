import { useState } from "react";
import { TextInput } from "../../../general-components";
import type { SwimmingSessionInstructor } from "../../../lib/serverApi";

type Row = { id?: string; display_name: string; account_id?: string | null };

export default function InstructorForm({ instructors, busy, onEdit, onSave }: {
    instructors: SwimmingSessionInstructor[];
    busy: boolean;
    onEdit: (dirty: boolean) => void;
    onSave: (rows: Row[], draft?: boolean) => void;
}) {
    const [rows, setRows] = useState<Row[]>(() => instructors.length ? instructors : [{ display_name: "" }]);
    function edit(next: Row[]) {
        setRows(next);
        const initial = instructors.length ? instructors : [{ display_name: "" }];
        onEdit(next.length !== initial.length || next.some((row, i) => row.display_name !== initial[i].display_name));
    }
    const canSaveDraft = rows.some(row => row.display_name.trim()) &&
        rows.every(row => row.display_name.trim() || !row.id ||
            !instructors.find(original => original.id === row.id)?.display_name.trim());
    return (
        <form className="grid max-w-2xl gap-5" onSubmit={event => {
            event.preventDefault();
            onSave(rows);
        }}>
            <p>Enter the names for this session. Each imported slot keeps its classes. You can link accounts later in Manage Sessions.</p>
            <fieldset className="grid gap-3" disabled={busy}>
                {rows.map((row, index) => (
                    <div key={row.id ?? index} className="flex items-end gap-2">
                        <label className="grid min-w-0 flex-1 gap-1 text-sm font-medium">
                            Instructor {index + 1}{row.account_id ? " · Linked account" : ""}
                            <TextInput required pattern=".*\S.*" value={row.display_name}
                                className="min-h-11 min-w-0 text-base"
                                onChange={event => edit(rows.map((item, i) =>
                                    i === index ? { ...item, display_name: event.target.value } : item))}
                            />
                        </label>
                        {!row.id && rows.length > 1 && (
                            <button type="button" className="min-h-11 px-2 text-sm underline"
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
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                    <button className="min-h-11 rounded bg-primary px-5 py-2 font-semibold text-accent max-sm:w-full">
                        {busy ? "Saving…" : "Save and continue"}
                    </button>
                    <button type="button" disabled={!canSaveDraft}
                        className="min-h-11 font-semibold underline disabled:opacity-50 max-sm:w-full"
                        onClick={() => onSave(rows, true)}>
                        Save for later
                    </button>
                </div>
            </fieldset>
        </form>
    );
}
