import { useLayoutEffect, useRef, useState } from "react";
import { printUpdatesApi, type PrintUpdate } from "../../../../lib/serverApi";
import { openAttendancePrintWindow } from "../../../../workflows/swimming/print/attendance/openAttendancePrintWindow";
import { buildAttendancePrintItems } from "../../Rosters/utils";

export type Props = {
    sessionId: string | null;
    sessionTitle: string;
    isGuest: boolean;
    sheets: PrivateSheets;
    onClose: () => void;
};

export type PrivateSheets = ReadonlyMap<string, {
    revision: string;
    items: ReturnType<typeof buildAttendancePrintItems>;
}>;

export async function readQueue(sessionId: string, signal?: AbortSignal) {
    const { updates } = await printUpdatesApi.list(sessionId, signal);
    const seen = new Set<string>();
    return updates.map(({ class_id, code, revision, changed_at }) => {
        if (seen.has(class_id) || ![class_id, code, revision, changed_at].every(v => typeof v === "string" && v.length <= 256 && v.trim())) {
            throw new Error("Invalid print updates.");
        }
        seen.add(class_id);
        return { class_id, code, revision, changed_at };
    });
}

export function usePrintUpdatesModalLogic({ sessionId, sessionTitle, isGuest, onClose, sheets }: Props) {
    const [updates, setUpdates] = useState<PrintUpdate[]>([]);
    const [selected, setSelected] = useState<string[]>([]);
    const [printedRows, setPrintedRows] = useState<PrintUpdate[] | null>(null);
    const [loading, setLoading] = useState(Boolean(sessionId && !isGuest));
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [message, setMessage] = useState("");
    const current = useRef<AbortSignal | null>(null);
    const controlsDisabled = busy || !!printedRows;
    const ready = (row: PrintUpdate) => sheets.get(row.class_id)?.revision === row.revision;

    const replace = (rows: PrintUpdate[]) => {
        setUpdates(rows);
        setSelected(rows.map(r => r.class_id));
    };
    useLayoutEffect(() => {
        setLoading(Boolean(sessionId && !isGuest));
        setBusy(false);
        setPrintedRows(null);
        setMessage("");
        setError("");
        replace([]);
        if (!sessionId || isGuest) return;
        const controller = new AbortController();
        const { signal } = controller;
        current.current = signal;
        void readQueue(sessionId, signal).then(rows => {
            if (!signal.aborted) replace(rows);
        }).catch(cause => {
            if (!signal.aborted) setError(cause instanceof Error ? cause.message : "Unable to load print updates.");
        }).finally(() => { if (!signal.aborted) setLoading(false); });
        return () => controller.abort();
    }, [sessionId, isGuest]);

    const refresh = async () => {
        const signal = current.current;
        if (!sessionId || controlsDisabled || !signal || signal.aborted) return;
        setBusy(true);
        setMessage("");
        try {
            const next = await readQueue(sessionId, signal);
            if (!signal.aborted) replace(next);
        } catch (cause) {
            if (!signal.aborted) setError(cause instanceof Error ? cause.message : "Unable to refresh updates.");
        } finally { if (!signal.aborted) setBusy(false); }
    };

    const resolve = async (rows: PrintUpdate[], printed: boolean) => {
        const signal = current.current;
        if (!sessionId || !rows.length || busy || !signal || signal.aborted) return;
        setBusy(true);
        setError("");
        setMessage("");
        try {
            await printUpdatesApi.resolve(sessionId, rows.map(({ class_id, revision }) => ({ class_id, revision })));
            if (signal.aborted) return;
            setPrintedRows(null);
            replace([]);
            try {
                const next = await readQueue(sessionId, signal);
                if (signal.aborted) return;
                replace(next);
                const revisions = new Map(rows.map(r => [r.class_id, r.revision]));
                const remaining = next.filter(r => revisions.has(r.class_id));
                if (remaining.length) {
                    const changed = remaining.some(r => revisions.get(r.class_id) !== r.revision);
                    const detail = changed ? "Some classes changed again during this action and remain queued." : "Some classes remain queued.";
                    setMessage(`${detail} Check ${remaining.map(r => r.code).join(", ")}.`);
                } else {
                    setMessage(`${rows.length} ${rows.length === 1 ? "class" : "classes"} ${printed ? "printed" : "dismissed"}.`);
                }
            } catch {
                if (signal.aborted) return;
                setError("Could not verify which classes remain queued. Use Refresh to check for newer changes.");
            }
        } catch (cause) {
            if (!signal.aborted) setError(cause instanceof Error ? cause.message : "Unable to resolve updates.");
        } finally { if (!signal.aborted) setBusy(false); }
    };

    const print = async (rows: PrintUpdate[]) => {
        const signal = current.current;
        if (!sessionId || !signal || signal.aborted || controlsDisabled || !rows.length || !rows.every(ready)) return;
        setError("");
        setMessage("");
        const popup = openAttendancePrintWindow("Print Updates");
        if (!popup) {
            setError("The print popup was blocked. Allow popups for this site, then try again. These classes remain queued.");
            return;
        }
        setBusy(true);
        try {
            const [{ printAttendanceHtml }, latest] = await Promise.all([
                import("../../../../workflows/swimming/print/attendance/printAttendanceHtml"),
                readQueue(sessionId, signal),
            ]);
            if (signal.aborted) return popup.close();
            if (!rows.every(row => latest.some(r => r.class_id === row.class_id && r.revision === row.revision))) {
                replace(latest);
                throw new Error("The queue changed. Review the latest updates before printing.");
            }
            const rosters = rows.flatMap(row => sheets.get(row.class_id)!.items);
            const result = await printAttendanceHtml({ session: sessionTitle, title: "Print Updates", rosters }, popup);
            if (signal.aborted) return;
            if (result.status === "failed") throw result.error;
            if (result.status !== "printed") throw new Error("Printing did not start. These classes remain queued.");
            setPrintedRows(rows);
        } catch (cause) {
            popup.close();
            if (!signal.aborted) setError(cause instanceof Error ? cause.message : "Unable to print updates.");
        } finally { if (!signal.aborted) setBusy(false); }
    };

    return {
        sessionId, isGuest, onClose, updates, loading, busy, controlsDisabled, message, error, setError,
        printedRows, setPrintedRows, selected, setSelected, refresh, ready, print,
        selectedUpdates: updates.filter(row => selected.includes(row.class_id)),
        dismiss: (rows: PrintUpdate[]) => resolve(rows, false),
        markPrinted: () => printedRows && resolve(printedRows, true),
    };
}
