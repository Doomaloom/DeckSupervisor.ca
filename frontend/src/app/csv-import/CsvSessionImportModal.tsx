import { useEffect, useRef, useState } from "react";
import type { SwimmingCentre } from "../../lib/serverApi";
import { resolveCentre } from "../../shared/csv/importSelection";
import type { CsvSessionCandidate } from "../../types/app";
import { formatSessionDisplayName } from "../../shared/session/sessionLabels";

type CsvSessionImportModalProps = {
    open: boolean;
    loading: boolean;
    processing: boolean;
    error: string;
    fileName: string;
    candidates: CsvSessionCandidate[];
    onClose: () => void;
    centres?: SwimmingCentre[];
    onSelectCandidate: (candidate: CsvSessionCandidate, centreId?: string) => void;
    /** Replaces the title when the import goes straight into one session. */
    heading?: string;
};

function getCandidateLabel(candidate: CsvSessionCandidate) {
    const sessionLabel = formatSessionDisplayName({
        sessionDay: candidate.dayOfWeek,
        sessionSeason: candidate.sessionSeason,
        sessionYear: candidate.sessionYear,
        startDate: candidate.startDate,
        sessionStartTime24: candidate.sessionStartTime24,
        sessionEndTime24: candidate.sessionEndTime24,
        fallback: "",
    });
    const location = candidate.location.trim();
    return [sessionLabel, location].filter(Boolean).join(" | ");
}

function CsvSessionImportModal({
    open,
    loading,
    processing,
    error,
    fileName,
    candidates,
    onClose,
    onSelectCandidate,
    heading,
    centres,
}: CsvSessionImportModalProps) {
    const [selected, setSelected] = useState<Record<string, string>>({});
    const dialog = useRef<HTMLDialogElement>(null);
    useEffect(() => {
        const node = dialog.current;
        if (!open || !node) return;
        if (node.showModal) node.showModal();
        else node.open = true;
        return () => node.close?.();
    }, [open]);
    useEffect(() => {
        if (processing || error) dialog.current?.scrollTo?.(0, 0);
    }, [processing, error]);
    if (!open) return null;

    return (
        <dialog
            ref={dialog}
            aria-labelledby="csv-import-heading"
            onCancel={event => {
                event.preventDefault();
                if (!processing) onClose();
            }}
            id="csv-session-import-modal"
            data-component="csv-session-import-modal"
            className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-3xl overflow-y-auto overscroll-contain rounded-card border border-secondary/20 bg-accent text-secondary shadow-2xl backdrop:bg-black/40"
        >
            <div data-component="csv-session-import-modal-panel" className="space-y-4 p-4 [overflow-wrap:anywhere] sm:p-6">
                <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                        <h2 id="csv-import-heading" className="text-xl font-semibold">
                            {heading ?? "Choose a session from the uploaded CSV"}
                        </h2>
                        {fileName && <p className="mt-2 text-sm text-secondary/80">{fileName}</p>}
                    </div>
                    <button type="button" onClick={onClose} disabled={processing}
                        className="min-h-11 shrink-0 rounded border border-secondary/20 px-3 text-sm font-semibold hover:bg-bg">
                        Close
                    </button>
                </div>
                {loading && <p role="status">Inspecting CSV sessions…</p>}
                {processing && <p role="status">Importing the roster…</p>}
                {!loading && error && (
                    <div role="alert" className="rounded-card border border-danger/30 bg-danger/10 px-4 py-3 text-sm font-semibold text-danger">
                        {error}
                    </div>
                )}
                {!loading && candidates.map(candidate => {
                    const choose = centres && !candidate.matchedSession && !resolveCentre(candidate, centres);
                    const choice = selected[candidate.sessionKey];
                    return (
                        <div key={candidate.sessionKey} className="space-y-2 rounded-card border border-secondary/20 bg-bg p-4">
                            <h3 className="font-semibold">{getCandidateLabel(candidate)}</h3>
                            <p className="text-sm text-secondary/80">
                                {candidate.classCount} {candidate.classCount === 1 ? "class" : "classes"} ·{" "}
                                {candidate.studentCount} {candidate.studentCount === 1 ? "swimmer" : "swimmers"}
                            </p>
                            {candidate.rawLocations.length > 1 && (
                                <p className="text-sm text-secondary/70">Includes: {candidate.rawLocations.join(", ")}</p>
                            )}
                            {candidate.matchedSession && (
                                <p className="text-sm">Existing session · {candidate.matchedSession.label}</p>
                            )}
                            {choose && (
                                <label className="block text-sm font-semibold">
                                    Centre for {candidate.location || "this session"}
                                    <select className="mt-1 block min-h-11 w-full rounded border border-secondary/30 bg-accent px-2 text-base"
                                        disabled={processing} value={choice ?? ""}
                                        onChange={event => setSelected({ ...selected, [candidate.sessionKey]: event.target.value })}>
                                        <option value="">Choose a centre</option>
                                        {centres.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                                    </select>
                                </label>
                            )}
                            <button
                                type="button"
                                aria-label={(candidate.matchedSession ? "Load existing session " : "Create new session ") + getCandidateLabel(candidate)}
                                className="min-h-11 w-full rounded bg-primary px-4 py-2 font-semibold text-accent disabled:opacity-60 sm:w-auto"
                                onClick={() => onSelectCandidate(candidate, choice)}
                                disabled={processing || (choose && !choice)}
                            >
                                {candidate.matchedSession ? "Load existing session" : "Create new session"}
                            </button>
                        </div>
                    );
                })}
            </div>
        </dialog>
    );
}

export default CsvSessionImportModal;
