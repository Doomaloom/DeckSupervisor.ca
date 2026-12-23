import { createId } from "../StaffNotes.entries";
import { useGuestEntries } from "../StaffNotes.logic";
import type { NoteItem, NoteTabKey } from "../types";

type NoteTabProps = {
    sessionId: string;
    tab: NoteTabKey;
    showEmployee: boolean;
    instructorNames: string[];
    employeeName: string;
    setEmployeeName: (value: string) => void;
    noteText: string;
    setNoteText: (value: string) => void;
};

function NoteTab({
    sessionId, tab, showEmployee, instructorNames,
    employeeName, setEmployeeName, noteText, setNoteText,
}: NoteTabProps) {
    const isSessionReady = !!sessionId;
    const [notes, save] = useGuestEntries<NoteItem>(sessionId, tab);

    function onAddNote() {
        const text = noteText.trim();
        if (!sessionId || !text) return;
        save([{
            id: createId(),
            createdAt: new Date().toISOString(),
            text,
            employeeName: employeeName.trim() || undefined,
        }, ...notes]);
        setNoteText("");
        setEmployeeName("");
    }

    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-3">
                {showEmployee
                    ? (
                        <select
                            className="rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-sm text-secondary max-lg:min-w-0 max-lg:text-base"
                            value={employeeName}
                            onChange={(event) =>
                                setEmployeeName(event.target.value)}
                            disabled={!isSessionReady}
                        >
                            {instructorNames.length === 0
                                ? (
                                    <option value="">
                                        No instructors found
                                    </option>
                                )
                                : (
                                    <option value="">
                                        Select employee (optional)
                                    </option>
                                )}
                            {instructorNames.map((name) => (
                                <option key={name} value={name}>
                                    {name}
                                </option>
                            ))}
                        </select>
                    )
                    : null}
                <textarea
                    className="min-h-[120px] rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-sm text-secondary max-lg:min-w-0 max-lg:text-base"
                    value={noteText}
                    onChange={(event) =>
                        setNoteText(event.target.value)}
                    placeholder="Write a note"
                    disabled={!isSessionReady}
                />
                <div className="flex justify-end">
                    <button
                        type="button"
                        className="rounded-2xl bg-secondary px-5 py-2 text-sm font-semibold text-accent max-lg:min-h-11 transition hover:-translate-y-0.5 hover:bg-accent hover:text-secondary disabled:cursor-not-allowed disabled:opacity-60"
                        onClick={onAddNote}
                        disabled={!isSessionReady || !noteText.trim()}
                    >
                        Add Note
                    </button>
                </div>
            </div>

            <div className="flex flex-col gap-3">
                {notes.length === 0
                    ? (
                        <p className="text-sm text-secondary/70">
                            No notes yet.
                        </p>
                    )
                    : (
                        notes.map((item) => (
                            <div
                                key={item.id}
                                className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-secondary/20 bg-bg p-4"
                            >
                                <div className="flex-1">
                                    <p className="text-xs font-semibold text-secondary/60">
                                        {new Date(item.createdAt)
                                            .toLocaleString()}
                                    </p>
                                    {item.employeeName
                                        ? (
                                            <p className="mt-1 text-sm font-semibold text-secondary">
                                                {item.employeeName}
                                            </p>
                                        )
                                        : null}
                                    <p className="mt-2 whitespace-pre-wrap text-sm text-secondary max-lg:[overflow-wrap:anywhere]">
                                        {item.text}
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    className="text-xs font-semibold text-secondary/70 transition hover:text-secondary max-lg:inline-flex max-lg:min-h-11 max-lg:min-w-11 max-lg:items-center max-lg:justify-center"
                                    onClick={() => save(notes.filter(row => row.id !== item.id))}
                                    disabled={!isSessionReady}
                                >
                                    Delete
                                </button>
                            </div>
                        ))
                    )}
            </div>
        </div>
    );
}

export default NoteTab;
