import { type FormEvent, useEffect, useState } from "react";
import { ActionButton, Card, EmptyState, Notice, Select, Textarea } from "../../../general-components";
import {
    notesApi,
    type ScopedNoteType,
    type ScopedSessionNote,
    type SwimmingSession,
} from "../../../lib/serverApi";
import { getSessionAccess } from "../../../shared/session/sessionAccess";

type NoteFilter = "all" | ScopedNoteType;

const NOTE_TYPE_OPTIONS: Array<{ value: ScopedNoteType; label: string }> = [
    { value: "general", label: "General" },
    { value: "recognition", label: "Recognition" },
    { value: "feedback", label: "Feedback" },
    { value: "coaching", label: "Coaching" },
    { value: "todo", label: "Todo" },
];

const MAX_NOTE_LENGTH = 2000;

function getNoteBody(note: ScopedSessionNote): string {
    return note.body ?? note.text ?? "";
}

function getNoteAuthorId(note: ScopedSessionNote): string {
    return note.author_account_id ?? note.created_by ?? "";
}

function formatNoteAuthorName(note: ScopedSessionNote): string {
    if (!note.author) return "Staff member";
    const full = [note.author.first_name, note.author.last_name]
        .filter(Boolean)
        .join(" ")
        .trim();
    return full || "Staff member";
}

type SessionNotesProps = {
    selectedSession: SwimmingSession | null;
    userId: string;
    visible: boolean;
};

export function SessionNotes({ selectedSession, userId, visible }: SessionNotesProps) {
    const [notes, setNotes] = useState<ScopedSessionNote[]>([]);
    const [loadingNotes, setLoadingNotes] = useState(Boolean(selectedSession));
    const [notesError, setNotesError] = useState("");
    const [noteActionError, setNoteActionError] = useState("");
    const [noteFilter, setNoteFilter] = useState<NoteFilter>("all");
    const [newNoteType, setNewNoteType] = useState<ScopedNoteType>("general");
    const [newNoteBody, setNewNoteBody] = useState("");
    const [savingNote, setSavingNote] = useState(false);
    const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
    const [editingNoteBody, setEditingNoteBody] = useState("");

    const sessionId = selectedSession?.id;
    useEffect(() => {
        if (!sessionId) return;
        let active = true;
        setLoadingNotes(true);
        notesApi.list(sessionId).then(
            ({ notes }) => {
                if (active && selectedSession && getSessionAccess(selectedSession).mode) setNotes(notes);
            },
            (error: unknown) => {
                if (active) {
                    setNotes([]);
                    setNotesError(error instanceof Error ? error.message : "Failed to load session notes.");
                }
            },
        ).finally(() => {
            if (active) setLoadingNotes(false);
        });
        return () => {
            active = false;
        };
    }, [sessionId, selectedSession]);

    const permissions = selectedSession && getSessionAccess(selectedSession);
    const sessionAccess = permissions ? permissions.mode : "";
    const isSessionArchived = Boolean(selectedSession?.archived_at);
    const isSessionManager =
        sessionAccess === "responsible" || sessionAccess === "oversight";
    const canWriteNotes = !isSessionArchived && Boolean(permissions && permissions.canWriteNotes);
    const visibleNotes =
        noteFilter === "all"
            ? notes
            : notes.filter((n) => n.note_type === noteFilter);

    const handleCreateNote = async (event: FormEvent) => {
        event.preventDefault();
        // A temporary coverage window can end while the user types.
        if (!selectedSession || loadingNotes || !canWriteNotes || !getSessionAccess(selectedSession).canWriteNotes) return;
        setNoteActionError("");
        const trimmed = newNoteBody.trim();
        if (!trimmed) {
            setNoteActionError("Enter note text before saving.");
            return;
        }
        if (newNoteBody.length > MAX_NOTE_LENGTH) {
            setNoteActionError(`Notes must be at most ${MAX_NOTE_LENGTH} characters.`);
            return;
        }
        setSavingNote(true);
        try {
            const res = await notesApi.create({
                session_id: selectedSession.id,
                note_type: newNoteType,
                body: trimmed,
            });
            if (!getSessionAccess(selectedSession).canWriteNotes) return;
            setNotes((prev) => [res.note, ...prev.filter((note) => note.id !== res.note.id)]);
            setNewNoteBody("");
        } catch (error) {
            setNoteActionError(
                error instanceof Error ? error.message : "Failed to save note.",
            );
        } finally {
            setSavingNote(false);
        }
    };

    const handleToggleTodo = async (note: ScopedSessionNote) => {
        if (getNoteAuthorId(note) !== userId || !canWriteNotes || !selectedSession || !getSessionAccess(selectedSession).canWriteNotes) return;
        setNoteActionError("");
        try {
            const res = await notesApi.update(note.id, { done: !note.done });
            setNotes((prev) =>
                prev.map((item) =>
                    item.id === note.id ? res.note : item,
                ),
            );
        } catch (error) {
            setNoteActionError(
                error instanceof Error ? error.message : "Failed to update todo.",
            );
        }
    };

    const handleSaveEditedNote = async (noteId: string) => {
        if (!canWriteNotes || !selectedSession || !getSessionAccess(selectedSession).canWriteNotes) return;
        setNoteActionError("");
        const trimmed = editingNoteBody.trim();
        if (!trimmed) {
            setNoteActionError("Note text cannot be empty.");
            return;
        }
        if (editingNoteBody.length > MAX_NOTE_LENGTH) {
            setNoteActionError(`Notes must be at most ${MAX_NOTE_LENGTH} characters.`);
            return;
        }
        try {
            const res = await notesApi.update(noteId, { body: trimmed });
            setNotes((prev) =>
                prev.map((item) =>
                    item.id === noteId ? res.note : item,
                ),
            );
            setEditingNoteId(null);
            setEditingNoteBody("");
        } catch (error) {
            setNoteActionError(
                error instanceof Error ? error.message : "Failed to update note.",
            );
        }
    };

    const handleDeleteNote = async (noteId: string) => {
        setNoteActionError("");
        try {
            await notesApi.remove(noteId);
            setNotes((prev) => prev.filter((item) => item.id !== noteId));
        } catch (error) {
            setNoteActionError(
                error instanceof Error ? error.message : "Failed to delete note.",
            );
        }
    };

    if (!visible) return null;
    return (
        <Card className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-lg font-semibold text-secondary">
                    Session Notes
                </h3>
                <label className="flex items-center gap-2 text-xs font-semibold text-secondary">
                    <span>Filter</span>
                    <Select
                        aria-label="Filter notes"
                        value={noteFilter}
                        onChange={(e) =>
                            setNoteFilter(e.target.value as NoteFilter)
                        }
                    >
                        <option value="all">All types</option>
                        {NOTE_TYPE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                                {opt.label}
                            </option>
                        ))}
                    </Select>
                </label>
            </div>

            {notesError && (
                <Notice tone="danger" role="alert">
                    {notesError}
                </Notice>
            )}
            {noteActionError && (
                <Notice tone="danger" role="alert">
                    {noteActionError}
                </Notice>
            )}

            {selectedSession && isSessionArchived && (
                <Notice tone="warning">
                    This session is archived. Creating and editing notes are disabled.
                </Notice>
            )}

            {selectedSession && sessionAccess === "oversight" && !canWriteNotes && !isSessionArchived && (
                <Notice tone="info">
                    Overseeing programmers can review and remove notes, while session supervisors and instructors author notes.
                </Notice>
            )}

            {selectedSession && canWriteNotes && (
                <form
                    onSubmit={handleCreateNote}
                    className="flex flex-col gap-3 rounded-2xl border border-secondary/20 bg-bg p-4"
                >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <label className="flex items-center gap-2 text-xs font-semibold text-secondary">
                            <span>Note Type</span>
                            <Select
                                aria-label="Note Type"
                                value={newNoteType}
                                onChange={(e) =>
                                    setNewNoteType(e.target.value as ScopedNoteType)
                                }
                            >
                                {NOTE_TYPE_OPTIONS.map((opt) => (
                                    <option key={opt.value} value={opt.value}>
                                        {opt.label}
                                    </option>
                                ))}
                            </Select>
                        </label>
                        <span className="text-xs text-secondary/70">
                            {newNoteBody.length}/{MAX_NOTE_LENGTH}
                        </span>
                    </div>

                    <Textarea
                        aria-label="Note body"
                        maxLength={MAX_NOTE_LENGTH}
                        placeholder="Write a session note (do not include participant names, emails, or phone numbers)"
                        value={newNoteBody}
                        onChange={(e) => setNewNoteBody(e.target.value)}
                    />

                    <div className="flex justify-end">
                        <ActionButton
                            type="submit"
                            variant="secondary"
                            disabled={savingNote || loadingNotes}
                        >
                            {savingNote ? "Saving…" : "Add Note"}
                        </ActionButton>
                    </div>
                </form>
            )}

            {!selectedSession ? (
                <EmptyState>Select a session to view notes.</EmptyState>
            ) : loadingNotes ? (
                <p role="status" className="text-sm text-secondary/75">
                    Loading notes…
                </p>
            ) : visibleNotes.length === 0 ? (
                <EmptyState>No notes recorded for this view.</EmptyState>
            ) : (
                <div className="flex flex-col gap-3">
                    {visibleNotes.map((note) => {
                        const isOwn = getNoteAuthorId(note) === userId;
                        const canEdit =
                            isOwn &&
                            canWriteNotes;
                        const canDelete = canEdit || isSessionManager;
                        const isEditing = editingNoteId === note.id;
                        const body = getNoteBody(note);

                        return (
                            <div
                                key={note.id}
                                className="flex flex-col gap-2 rounded-2xl border border-secondary/20 bg-bg p-4"
                            >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-secondary/75">
                                        <span className="rounded-full border border-secondary/30 px-2 py-0.5 uppercase">
                                            {note.note_type}
                                        </span>
                                        <span>{formatNoteAuthorName(note)}</span>
                                        <span>
                                            {new Date(note.created_at).toLocaleString()}
                                        </span>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2">
                                        {note.note_type === "todo" && (
                                            <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-secondary">
                                                <input
                                                    type="checkbox"
                                                    aria-label={`Mark todo done: ${body.slice(0, 30)}`}
                                                    checked={Boolean(note.done)}
                                                    disabled={!canEdit}
                                                    onChange={() => void handleToggleTodo(note)}
                                                />
                                                Done
                                            </label>
                                        )}
                                        {canEdit && !isEditing && (
                                            <ActionButton
                                                size="sm"
                                                variant="outline"
                                                onClick={() => {
                                                    setEditingNoteId(note.id);
                                                    setEditingNoteBody(body);
                                                }}
                                            >
                                                Edit
                                            </ActionButton>
                                        )}
                                        {canDelete && (
                                            <ActionButton
                                                size="sm"
                                                variant="danger"
                                                onClick={() => void handleDeleteNote(note.id)}
                                            >
                                                Delete
                                            </ActionButton>
                                        )}
                                    </div>
                                </div>

                                {isEditing ? (
                                    <div className="flex flex-col gap-2">
                                        <Textarea
                                            aria-label="Edit note body"
                                            maxLength={MAX_NOTE_LENGTH}
                                            value={editingNoteBody}
                                            onChange={(e) =>
                                                setEditingNoteBody(e.target.value)
                                            }
                                        />
                                        <div className="flex items-center justify-between text-xs text-secondary/70">
                                            <span>
                                                {editingNoteBody.length}/{MAX_NOTE_LENGTH}
                                            </span>
                                            <div className="flex gap-2">
                                                <ActionButton
                                                    size="sm"
                                                    variant="ghost"
                                                    onClick={() => {
                                                        setEditingNoteId(null);
                                                        setEditingNoteBody("");
                                                    }}
                                                >
                                                    Cancel
                                                </ActionButton>
                                                <ActionButton
                                                    size="sm"
                                                    variant="secondary"
                                                    onClick={() =>
                                                        void handleSaveEditedNote(note.id)
                                                    }
                                                >
                                                    Save
                                                </ActionButton>
                                            </div>
                                        </div>
                                    </div>
                                ) : (
                                    <p
                                        className={`whitespace-pre-wrap text-sm text-secondary ${
                                            note.note_type === "todo" && note.done
                                                ? "line-through opacity-60"
                                                : ""
                                        }`}
                                    >
                                        {body}
                                    </p>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}
        </Card>
    );
}
