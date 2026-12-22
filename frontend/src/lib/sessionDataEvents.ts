// A write to session data (create, save, delete, share, schematic save) tells whoever shares reads of that
// data that an answer still in flight may predate the write. Pure and dependency-free: `lib/api` calls
// `notifySessionDataWritten` after a successful write, `state/api/sessionsLoader` listens.
export type SessionDataWrite = "session" | "share" | "schematic";

type WriteDetail = { instructorSetupId: string };
type WriteListener = (kind: SessionDataWrite, detail?: WriteDetail) => void;
const listeners = new Set<WriteListener>();

export function onSessionDataWritten(listener: WriteListener): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function notifySessionDataWritten(kind: SessionDataWrite, detail?: WriteDetail): void {
    for (const listener of listeners) {
        try {
            listener(kind, detail);
        } catch {
            // contained: a failing listener must never fail the write that already succeeded
        }
    }
}
