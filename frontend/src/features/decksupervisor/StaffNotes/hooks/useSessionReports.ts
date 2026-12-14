import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { showAppNotice } from "../../../../lib/browser/appNotice";
import type { StaffEntriesTransport } from "../staffEntriesTransport";
import type { ReportItem, SessionReportData, TabKey } from "../types";
import { createEmptyReportData, defaultReportTitle, normalizeReportData, } from "../utils/reportData";
import { buildReportExportPayload } from "../utils/reportExport";
import { useReportInstructorOptions } from "./useReportInstructorOptions";

type UseSessionReportsArgs = {
    activeTab: TabKey;
    sessionId: string | null;
    currentSessionContext: string;
    isSessionReady: boolean;
    isGuest: boolean;
    isFullTime: boolean;
    userId: string | null;
    accessMode: string | null | undefined;
    instructorNames: string[];
    generation: number;
    transport: StaffEntriesTransport | null;
};

export function useSessionReports({
    activeTab,
    sessionId,
    currentSessionContext,
    isSessionReady,
    isGuest,
    isFullTime,
    userId,
    accessMode,
    instructorNames,
    generation,
    transport,
}: UseSessionReportsArgs) {
    const generationRef = useRef(generation);
    generationRef.current = generation;
    const [reports, setReports] = useState<ReportItem[]>([]);
    const [activeReportId, setActiveReportId] = useState("");
    const [reportTitle, setReportTitle] = useState("");
    const [reportDraft, setReportDraft] = useState<SessionReportData>(() =>
        createEmptyReportData([])
    );
    const [reportStatus, setReportStatus] = useState("");
    const [isExportingReport, setIsExportingReport] = useState(false);
    const [reportRevision, setReportRevision] = useState(0);
    const [lastSavedReportRevision, setLastSavedReportRevision] = useState(0);
    const reportSaveTimerRef = useRef<number | null>(null);

    const hydrateReportSelection = useCallback(
        (item: ReportItem | null) => {
            if (!item) {
                setActiveReportId("");
                setReportTitle("");
                setReportDraft(createEmptyReportData(instructorNames));
                setReportRevision(0);
                setLastSavedReportRevision(0);
                setReportStatus("");
                return;
            }
            setActiveReportId(item.id);
            setReportTitle(item.title);
            setReportDraft(
                isFullTime
                    ? item.reportData
                    : normalizeReportData(item.reportData, instructorNames),
            );
            setReportRevision(0);
            setLastSavedReportRevision(0);
            setReportStatus("");
        },
        [instructorNames, isFullTime],
    );

    useEffect(
        () => () => {
            if (reportSaveTimerRef.current !== null) {
                window.clearTimeout(reportSaveTimerRef.current);
            }
        },
        [],
    );

    const selectedReport = useMemo(
        () => reports.find((item) => item.id === activeReportId) ?? null,
        [activeReportId, reports],
    );

    const canWriteDbReports = !isFullTime && Boolean(userId) &&
        (accessMode === "owner" || accessMode === "shared");
    const isEditable = isGuest || canWriteDbReports;
    const canCreateReports = isEditable && !isFullTime;
    const canEditSelectedReport = Boolean(selectedReport) &&
        (isGuest ||
            (canWriteDbReports &&
                (accessMode === "owner" ||
                    selectedReport?.createdBy === userId)));
    const isReportInputDisabled = !isSessionReady || !canEditSelectedReport;

    const updateReportDraft = useCallback(
        (updater: (current: SessionReportData) => SessionReportData) => {
            if (!selectedReport || !canEditSelectedReport) {
                return;
            }
            setReportDraft((current) => {
                const next = updater(current);
                if (next === current) {
                    return current;
                }
                setReportRevision((value) => value + 1);
                setReportStatus("Saving...");
                setReports((rows) =>
                    rows.map((
                        row,
                    ) => (row.id === selectedReport.id
                        ? { ...row, title: reportTitle, reportData: next }
                        : row)
                    )
                );
                return next;
            });
        },
        [canEditSelectedReport, reportTitle, selectedReport],
    );

    const persistReport = useCallback(
        async (revisionToSave: number) => {
            if (activeTab !== "report") {
                return true;
            }
            if (!sessionId || !selectedReport || !canEditSelectedReport || !transport) {
                return true;
            }
            if (revisionToSave <= lastSavedReportRevision) {
                return true;
            }

            const nextTitle = reportTitle.trim() || "Untitled report";
            const startedGeneration = generationRef.current;

            let outcome;
            try {
                outcome = await transport.saveReport({
                    id: selectedReport.id,
                    title: nextTitle,
                    reportData: reportDraft,
                    currentReports: reports,
                });
            } catch (error) {
                if (startedGeneration !== generationRef.current) {
                    return false;
                }
                setReportStatus(
                    `Autosave failed: ${error instanceof Error ? error.message : "Unknown error"
                    }`,
                );
                return false;
            }

            if (startedGeneration !== generationRef.current) {
                return false;
            }

            setReports((current) =>
                current
                    .map((item) =>
                        item.id === selectedReport.id
                            ? {
                                ...item,
                                title: outcome.title,
                                reportData: reportDraft,
                                updatedAt: outcome.updatedAt,
                            }
                            : item
                    )
                    .sort((a, b) =>
                        new Date(b.updatedAt).getTime() -
                        new Date(a.updatedAt).getTime()
                    )
            );
            setReportTitle(outcome.title);
            setLastSavedReportRevision((previous) =>
                Math.max(previous, revisionToSave)
            );
            setReportStatus(outcome.status);
            return true;
        },
        [
            activeTab,
            canEditSelectedReport,
            lastSavedReportRevision,
            reportDraft,
            reportTitle,
            reports,
            selectedReport,
            sessionId,
            transport,
        ],
    );

    const handleSelectReport = useCallback(
        (id: string) => {
            void (async () => {
                if (reportSaveTimerRef.current !== null) {
                    window.clearTimeout(reportSaveTimerRef.current);
                }
                if (!(await persistReport(reportRevision))) return;
                const next = reports.find((item) => item.id === id) ?? null;
                hydrateReportSelection(next);
            })();
        },
        [hydrateReportSelection, persistReport, reportRevision, reports],
    );

    const handleCreateReport = useCallback(async () => {
        if (!sessionId || !canCreateReports || !transport) {
            return;
        }

        if (reportSaveTimerRef.current !== null) {
            window.clearTimeout(reportSaveTimerRef.current);
        }
        if (!(await persistReport(reportRevision))) return;

        if (!isGuest && !userId) {
            return;
        }
        const title = defaultReportTitle();
        const nextReportData = createEmptyReportData(instructorNames);
        const startedGeneration = generationRef.current;

        let outcome;
        try {
            outcome = await transport.createReport({
                title,
                reportData: nextReportData,
                currentReports: reports,
            });
        } catch (error) {
            if (startedGeneration !== generationRef.current) {
                return;
            }
            showAppNotice(
                `Failed to create report: ${error instanceof Error ? error.message : "Unknown error"
                }`,
                "error",
            );
            return;
        }
        if (!outcome || startedGeneration !== generationRef.current) {
            return;
        }

        setReports((current) => [
            outcome.entry,
            ...current.filter((item) => item.id !== outcome.entry.id),
        ]);
        hydrateReportSelection(outcome.entry);
        setReportStatus(outcome.status);
    }, [
        canCreateReports,
        hydrateReportSelection,
        instructorNames,
        isGuest,
        persistReport,
        reportRevision,
        reports,
        sessionId,
        transport,
        userId,
    ]);

    const handleDeleteReport = useCallback(async () => {
        if (!sessionId || !selectedReport || !canEditSelectedReport || !transport) {
            return;
        }
        if (reportSaveTimerRef.current !== null) {
            window.clearTimeout(reportSaveTimerRef.current);
        }
        if (!(await persistReport(reportRevision))) return;
        if (!confirm("Delete this report? This action cannot be undone.")) {
            return;
        }

        const startedGeneration = generationRef.current;
        try {
            await transport.deleteReport(selectedReport.id, reports);
        } catch (error) {
            if (startedGeneration !== generationRef.current) {
                return;
            }
            showAppNotice(
                `Failed to delete report: ${error instanceof Error ? error.message : "Unknown error"
                }`,
                "error",
            );
            return;
        }
        if (startedGeneration !== generationRef.current) {
            return;
        }

        const next = reports.filter((item) => item.id !== selectedReport.id);
        setReports(next);
        hydrateReportSelection(next[0] ?? null);
    }, [
        canEditSelectedReport,
        hydrateReportSelection,
        persistReport,
        reportRevision,
        reports,
        selectedReport,
        sessionId,
        transport,
    ]);

    const handleExportReport = useCallback(async () => {
        if (!selectedReport) {
            return;
        }

        if (reportSaveTimerRef.current !== null) {
            window.clearTimeout(reportSaveTimerRef.current);
        }
        if (!(await persistReport(reportRevision))) return;

        const payload = buildReportExportPayload(
            selectedReport,
            reportDraft,
            reportTitle,
            currentSessionContext,
        );

        setIsExportingReport(true);
        try {
            const { generateSessionReportPdf } = await import("../../../../shared/pdf");
            const { blob: pdfBlob, filename } = await generateSessionReportPdf(
                payload,
            );

            const blobURL = window.URL.createObjectURL(pdfBlob);
            const link = document.createElement("a");
            link.href = blobURL;
            link.download = filename;
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(blobURL);
        } catch (error) {
            console.error(error);
            const message = error instanceof Error
                ? error.message
                : "Failed to export report PDF.";
            showAppNotice(message, "error");
        } finally {
            setIsExportingReport(false);
        }
    }, [
        currentSessionContext,
        persistReport,
        reportDraft,
        reportRevision,
        reportTitle,
        selectedReport,
    ]);

    useEffect(() => {
        if (activeTab !== "report") {
            return;
        }
        if (!sessionId || !selectedReport || !canEditSelectedReport) {
            return;
        }
        if (reportRevision === lastSavedReportRevision) {
            return;
        }

        if (reportSaveTimerRef.current !== null) {
            window.clearTimeout(reportSaveTimerRef.current);
        }

        const revisionToSave = reportRevision;
        const timeout = window.setTimeout(() => {
            void persistReport(revisionToSave);
        }, 1000);

        reportSaveTimerRef.current = timeout;
        return () => {
            window.clearTimeout(timeout);
        };
    }, [
        activeTab,
        canEditSelectedReport,
        lastSavedReportRevision,
        persistReport,
        reportRevision,
        selectedReport,
        sessionId,
    ]);

    const handleReportTitleChange = useCallback(
        (value: string) => {
            if (!canEditSelectedReport || !selectedReport) {
                return;
            }
            setReportTitle(value);
            setReportRevision((count) => count + 1);
            setReportStatus("Saving...");
            setReports((current) =>
                current.map((row) =>
                    row.id === selectedReport.id
                        ? { ...row, title: value, reportData: reportDraft }
                        : row
                )
            );
        },
        [canEditSelectedReport, reportDraft, selectedReport],
    );

    const setLoadedReports = useCallback(
        (nextReports: ReportItem[]) => {
            setReports(nextReports);
            hydrateReportSelection(nextReports[0] ?? null);
        },
        [hydrateReportSelection],
    );

    const clearReports = useCallback(() => {
        setReports([]);
        hydrateReportSelection(null);
    }, [hydrateReportSelection]);

    const reportInstructorOptions = useReportInstructorOptions(
        instructorNames,
        reportDraft,
    );

    return {
        reports,
        activeReportId,
        reportTitle,
        reportDraft,
        reportStatus,
        isExportingReport,
        selectedReport,
        canCreateReports,
        canEditSelectedReport,
        isReportInputDisabled,
        reportInstructorOptions,
        updateReportDraft,
        handleReportTitleChange,
        handleSelectReport,
        handleCreateReport,
        handleDeleteReport,
        handleExportReport,
        setLoadedReports,
        clearReports,
    };
}
