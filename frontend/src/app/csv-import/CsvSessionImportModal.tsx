import { useEffect, useRef } from "react";
import type { SwimmingCentre } from "../../lib/serverApi";
import { normalizeEventId } from "../../shared/csv/csvUtils";
import { resolveCentre } from "../../shared/csv/importSelection";
import SchematicUpload from "../../features/decksupervisor/Setup/SchematicUpload";
import type { SheetMatch } from "../../features/decksupervisor/Setup/schematicMatch";
import type { ClassRoster, CsvSessionCandidate } from "../../types/app";
import { formatSessionDisplayName } from "../../shared/session/sessionLabels";

export type ImportChoice = CsvSessionCandidate & { offerNewFacility?: boolean };

type CsvSessionImportModalProps = {
    open: boolean;
    loading: boolean;
    processing: boolean;
    error: string;
    fileName: string;
    candidates: ImportChoice[];
    onClose: () => void;
    onRetry?: () => void;
    centres?: SwimmingCentre[];
    schematicRosters?: Record<string, ClassRoster[]>;
    onSelectCandidate: (candidate: CsvSessionCandidate, schematic?: SheetMatch) => void;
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

function otherSessionHint(candidates: ImportChoice[], current: ImportChoice, codes: ReadonlySet<string>) {
    let best: ImportChoice | undefined;
    let count = 0;
    for (const candidate of candidates) {
        if (candidate.sessionKey === current.sessionKey) continue;
        const matches = new Set(candidate.courseCodes.map(normalizeEventId).filter(code => codes.has(code)));
        if (matches.size > count) {
            best = candidate;
            count = matches.size;
        }
    }
    if (!best) return undefined;
    return {
        summary: `The file contains ${count} of ${best.classCount} class codes for ${getCandidateLabel(best)}.`,
        existing: !!best.matchedSession,
    };
}

function CsvSessionImportModal({
    open,
    loading,
    processing,
    error,
    fileName,
    candidates,
    onClose,
    onRetry,
    onSelectCandidate,
    schematicRosters,
    heading,
    centres,
}: CsvSessionImportModalProps) {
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
                {!loading && !processing && onRetry && (
                    <button type="button" onClick={onRetry}
                        className="min-h-11 rounded border border-secondary/20 px-3 text-sm font-semibold hover:bg-bg">
                        Try again
                    </button>
                )}
                {!loading && candidates.map(candidate => {
                    const unavailable = centres && !candidate.matchedSession && !candidate.location.trim();
                    const rosters = schematicRosters?.[candidate.sessionKey];
                    const upload = rosters?.length && !unavailable && (!candidate.matchedSession || candidate.offerNewFacility) ? (
                        <SchematicUpload rosters={rosters} disabled={processing}
                            getSessionHint={codes => otherSessionHint(candidates, candidate, codes)}
                            onImport={sheet => onSelectCandidate({ ...candidate, matchedSession: null }, sheet)} />
                    ) : null;
                    const action = candidate.matchedSession ? "Load existing session"
                        : upload ? "Create new session from scratch" : "Create new session";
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
                            {centres && !candidate.matchedSession && !unavailable && !resolveCentre(candidate, centres) && (
                                <p className="text-sm text-secondary/80">
                                    If this facility is new, importing will add it to the shared centre directory.
                                </p>
                            )}
                            {unavailable && (
                                <p className="text-sm text-danger">
                                    Export the roster with a Facility or Location value for this session.
                                </p>
                            )}
                            <div className="flex flex-wrap gap-2">
                                <button
                                    type="button"
                                    aria-label={action + " " + getCandidateLabel(candidate)}
                                    className="min-h-11 w-full rounded bg-primary px-4 py-2 font-semibold text-accent disabled:opacity-60 sm:w-auto"
                                    onClick={() => onSelectCandidate(candidate)}
                                    disabled={processing || unavailable}
                                >
                                    {action}
                                </button>
                                {!candidate.matchedSession && upload}
                            </div>
                            {candidate.offerNewFacility && (
                                <div className="space-y-2">
                                    <p className="text-sm">If {candidate.location} is a different facility, create a separate session and add it to the centre directory.</p>
                                    <div className="flex flex-wrap gap-2">
                                        <button type="button" disabled={processing}
                                            className="min-h-11 w-full rounded border border-primary px-4 py-2 font-semibold text-primary disabled:opacity-60 sm:w-auto"
                                            onClick={() => onSelectCandidate({ ...candidate, matchedSession: null })}>
                                            Create new session at {candidate.location}
                                        </button>
                                        {upload}
                                    </div>
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        </dialog>
    );
}

export default CsvSessionImportModal;
