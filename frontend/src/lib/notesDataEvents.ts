// A write to Resource 4 data (notes, reports, assignments, roster edits, report card totals) tells
// whoever shares reads of that data that an answer still in flight may predate the write.
// Pure and dependency-free: `lib/api` calls `notifyNotesDataWritten` after a successful write,
// `state/api/{notes,reports,rosterEditsAssignments,rosterEdits,totals}` listen.
export type NotesDataWrite =
    | "notes"
    | "reports"
    | "assignments"
    | "roster-edits"
    | "totals";

const listeners = new Set<(kind: NotesDataWrite) => void>();

export function onNotesDataWritten(
    listener: (kind: NotesDataWrite) => void,
): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function notifyNotesDataWritten(kind: NotesDataWrite): void {
    for (const listener of listeners) {
        try {
            listener(kind);
        } catch {
            // contained: a failing listener must never fail the write that already succeeded
        }
    }
}

export type ScopedRosterEditsReader = (sessionId: string) => Promise<{
    rosterEdits: Array<{ code: string; level: string }>;
    studentEdits: Array<{ code: string; student_name_hash: string; level: string }>;
}>;

let activeRosterEditsReader: ScopedRosterEditsReader | null = null;

export function getActiveRosterEditsReader(): ScopedRosterEditsReader | null {
    return activeRosterEditsReader;
}

export async function withActiveRosterEditsReader<T>(
    reader: ScopedRosterEditsReader,
    fn: () => Promise<T>,
): Promise<T> {
    const previous = activeRosterEditsReader;
    activeRosterEditsReader = reader;
    try {
        return await fn();
    } finally {
        activeRosterEditsReader = previous;
    }
}
