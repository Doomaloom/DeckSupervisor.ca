import { useEffect, useMemo, useRef, useState } from "react";

import { skipToken } from "@reduxjs/toolkit/query";

import { fetchRosterPrintUpdates, resolveRosterPrintUpdates } from "../../../../lib/serverApi";

import { loadUploadedPrintRosters } from "../../../../lib/api/rosters/rosterPrintUpdates";

import type { RosterPrintUpdate, UploadedPrintRoster } from "../../../../lib/api/rosters/rosterPrintUpdates";

import { openAttendancePrintWindow } from "../../../../workflows/swimming/print/attendance/openAttendancePrintWindow";

import { buildUpdatePrintItems } from "../services/updatePrintRosters";

import { printUpdateFailureText, printUpdateKey, printUpdatesApi, retainPrintUpdateFailureText, selectPrintUpdateArg } from "../../../../state/api/rosters/printUpdates";

import { useAppSelector } from "../../../../state/hooks";

import { selectIdentityAndSelectionReady, selectSessionSelection } from "../../../../state/selectors";

import { checkId } from "../../../../state/safeValues";

export type Props = {
    sessionId: string | null;
    sessionTitle: string;
    isGuest: boolean;
    onClose: () => void;
};

export const actionClass = "rounded-2xl bg-secondary px-4 py-2 text-sm font-semibold text-accent transition hover:bg-secondary/90 disabled:cursor-not-allowed disabled:opacity-50";

export const secondaryClass = "rounded-2xl border border-secondary/30 px-4 py-2 text-sm font-semibold text-secondary transition hover:bg-secondary/10 disabled:cursor-not-allowed disabled:opacity-50";
export function usePrintUpdatesModalLogic({ sessionId, sessionTitle, isGuest, onClose }: Props) {
    const [updates, setUpdates] = useState<RosterPrintUpdate[]>([]);
    const [snapshots, setSnapshots] = useState<Record<string, UploadedPrintRoster>>({});
    const [selected, setSelected] = useState<string[]>([]);
    const [loading, setLoading] = useState(Boolean(sessionId && !isGuest));
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [message, setMessage] = useState("");
    const [printedRows, setPrintedRows] = useState<RosterPrintUpdate[] | null>(null);
    const controlsDisabled = busy || printedRows !== null;

    // The read. A signed-in user with a representable session id reads through the RTK Query endpoint
    // (state/api/rosters/printUpdates.ts); an id the store cannot represent keeps the original read (the facade).
    // Both feed the same local state below. Reverting the pilot means deleting the first branch.
    // The original read also serves a view the store can never agree with: signed in, selections read, and the
    // store holds no usable session (none, or one it cannot represent). A store that names a DIFFERENT session
    // is a facade catching up (an account switch) and waits: a read there would be a wrong-identity request.
    const gate = useAppSelector(selectPrintUpdateArg);
    const storeReady = useAppSelector(selectIdentityAndSelectionReady);
    const storeSession = useAppSelector(selectSessionSelection);
    const signedIn = useAppSelector((state) => state.auth.status === "authenticated");
    const legacyRead = Boolean(
        sessionId && !isGuest && (
            checkId(sessionId).rejected ||
            (storeReady && signedIn && storeSession.kind !== "selected")
        ),
    );
    const sameSession = Boolean(gate && sessionId && gate.sessionId.toLowerCase() === sessionId.toLowerCase());
    const arg = !isGuest && sessionId && !legacyRead && gate && sameSession ? gate : null;
    const key = arg ? printUpdateKey(arg) : legacyRead ? `legacy:${sessionId}` : "";
    const subscription = printUpdatesApi.endpoints.printUpdateMetadata.useQuerySubscription(arg ?? skipToken);
    const selectEntry = useMemo(() => printUpdatesApi.endpoints.printUpdateMetadata.select(arg ?? skipToken), [arg]);
    const entry = useAppSelector(selectEntry);
    // Rows of an earlier key are never rendered for a new one: a key change empties the local copy first.
    const [shownKey, setShownKey] = useState(key);
    // The request that produced the entry when this view (or key) started, if it was already settled: its answer
    // is an earlier open's cache, never shown. A read still in flight at that moment is joined and counts.
    const settledRequest = (): string => (entry.status === "fulfilled" || entry.status === "rejected" ? entry.requestId : "");
    const [staleRequest, setStaleRequest] = useState(settledRequest);
    const [loadedKey, setLoadedKey] = useState("");
    if (shownKey !== key) {
        setShownKey(key);
        setStaleRequest(settledRequest());
        setLoadedKey("");
        setUpdates([]);
        setSelected([]);
        setSnapshots({});
        setError("");
        if (key) setLoading(true);
    }

    const latestKey = useRef(key);
    latestKey.current = key;

    const failureMessage = (failed: typeof arg, fallback: string) => {
        const text = failed ? printUpdateFailureText(failed) : undefined;
        return typeof text === "string" ? text : fallback;
    };

    useEffect(() => {
        if (!arg || !sessionId || loadedKey === key) return;
        // Only the answer to a read of this view counts (never a cached entry of an earlier open).
        if (entry.status !== "fulfilled" && entry.status !== "rejected") return;
        if (entry.requestId === staleRequest) return;
        if (entry.status === "fulfilled" && entry.data) {
            const rows = entry.data;
            setLoadedKey(key);
            setUpdates(rows);
            setSelected(rows.map((row) => row.code));
            setSnapshots(loadUploadedPrintRosters(sessionId));
            setLoading(false);
        } else if (entry.status === "rejected") {
            setLoadedKey(key);
            setError(entry.error?.code === "request_failed"
                ? failureMessage(arg, "Unable to load print updates.")
                : "Unable to load print updates.");
            setLoading(false);
        }
    }, [arg, entry, key, loadedKey, staleRequest, sessionId]);

    useEffect(() => {
        if (!arg) return;
        return retainPrintUpdateFailureText(arg);
    }, [arg]);

    useEffect(() => {
        if (!legacyRead || !sessionId) return;
        let active = true;
        fetchRosterPrintUpdates(sessionId).then(({ updates: rows }) => {
            if (!active) return;
            setUpdates(rows);
            setSelected(rows.map((row) => row.code));
            setSnapshots(loadUploadedPrintRosters(sessionId));
        }).catch((cause) => {
            if (active) setError(cause instanceof Error ? cause.message : "Unable to load print updates.");
        }).finally(() => {
            if (active) setLoading(false);
        });
        return () => { active = false; };
    }, [sessionId, legacyRead]);

    const refresh = async () => {
        if (!sessionId) return;
        let rows: RosterPrintUpdate[];
        if (legacyRead) {
            ({ updates: rows } = await fetchRosterPrintUpdates(sessionId));
        } else {
            if (!arg) return;
            try {
                rows = await subscription.refetch().unwrap();
            } catch (cause) {
                const code = (cause as { code?: string } | null)?.code;
                // The read was for a view that no longer exists (identity or session moved on): nothing to apply, nothing to say.
                if (code === "aborted" || code === "stale" || latestKey.current !== key) return;
                if (code === "request_failed") throw new Error(failureMessage(arg, "Unable to load print updates."));
                throw new Error("Unable to load print updates.");
            }
        }
        setUpdates(rows);
        setSelected((codes) => codes.filter((code) => rows.some((row) => row.code === code)));
        setSnapshots(loadUploadedPrintRosters(sessionId));
    };

    const ready = (row: RosterPrintUpdate) => snapshots[row.code]?.hash === row.roster_hash;
    const selectedUpdates = updates.filter((row) => selected.includes(row.code));

    const resolve = async (rows: RosterPrintUpdate[], printed: boolean) => {
        if (!sessionId) return;
        const { removed } = await resolveRosterPrintUpdates(sessionId, rows);
        setMessage(removed.length < rows.length
            ? "Some classes changed again during this action and remain queued."
            : `${removed.length} ${removed.length === 1 ? "class" : "classes"} ${printed ? "printed" : "dismissed"}.`);
        setUpdates((current) => current.filter((row) => !removed.includes(row.code)
            || !rows.some((resolved) => resolved.code === row.code && resolved.revision === row.revision)));
        setSelected((codes) => codes.filter((code) => !removed.includes(code)));
        try {
            await refresh();
        } catch {
            setError("The selected updates were resolved, but the queue could not be refreshed. Use Refresh to check for newer changes.");
        }
    };

    const dismiss = async (rows: RosterPrintUpdate[]) => {
        if (!sessionId || rows.length === 0 || controlsDisabled) return;
        setBusy(true);
        setError("");
        setMessage("");
        try {
            await resolve(rows, false);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Unable to dismiss updates.");
        } finally {
            setBusy(false);
        }
    };

    const print = async (rows: RosterPrintUpdate[]) => {
        if (!sessionId || rows.length === 0 || controlsDisabled) return;
        setError("");
        setMessage("");
        let rosters;
        try {
            rosters = buildUpdatePrintItems(sessionId, rows, snapshots);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Unable to prepare updates.");
            return;
        }
        // Open synchronously from the click so browsers allow the print popup.
        const printWindow = openAttendancePrintWindow("Print Updates");
        if (!printWindow) {
            setError("The print popup was blocked. Allow popups for this site, then try again. These classes remain queued.");
            return;
        }
        setBusy(true);
        try {
            const { printAttendanceHtml } = await import("../../../../workflows/swimming/print/attendance/printAttendanceHtml");
            const result = await printAttendanceHtml({ session: sessionTitle, title: "Print Updates", rosters }, printWindow);
            if (result.status === "failed") throw result.error;
            if (result.status !== "printed") throw new Error("Printing did not start. These classes remain queued.");
            setPrintedRows(rows);
        } catch (cause) {
            const detail = cause instanceof Error ? cause.message : "Unable to print updates.";
            setError(detail);
            printWindow.close();
        } finally {
            setBusy(false);
        }
    };

    const markPrinted = async () => {
        if (!printedRows || busy) return;
        setBusy(true);
        setError("");
        try {
            await resolve(printedRows, true);
            setPrintedRows(null);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Unable to mark classes as printed. They remain queued.");
        } finally {
            setBusy(false);
        }
    };

    return {
        view: "ready" as const,
        onClose,
        busy,
        error,
        message,
        printedRows,
        markPrinted,
        setPrintedRows,
        isGuest,
        sessionId,
        loading,
        updates,
        controlsDisabled,
        setError,
        refresh,
        selectedUpdates,
        setSelected,
        snapshots,
        selected,
        ready,
        print,
        dismiss,
    };

}
