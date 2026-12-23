import { useLayoutEffect, useRef, useState } from "react";
import { showAppNotice } from "../../../../lib/browser/appNotice";
import { createId, normalizeGuestReports } from "../StaffNotes.entries";
import { useGuestEntries } from "../StaffNotes.logic";
import type { ReportItem, SessionReportData } from "../types";
import { createEmptyReportData, defaultReportTitle } from "../utils/reportData";
import { buildReportExportPayload } from "../utils/reportExport";
import { useReportInstructorOptions } from "./useReportInstructorOptions";

export function useGuestReports(sessionId: string, instructorNames: string[], sessionContext: string) {
    const [reports, save] = useGuestEntries<ReportItem>(sessionId, "report", stored =>
        normalizeGuestReports(stored, instructorNames, sessionContext),
    );
    const [activeReportId, setActiveReportId] = useState(reports[0]?.id ?? "");
    const [editingTitle, setEditingTitle] = useState<string | null>(null);
    const [reportStatus, setReportStatus] = useState("");
    const [isExportingReport, setIsExportingReport] = useState(false);
    const selectedReport = reports.find(item => item.id === activeReportId);
    const reportTitle = editingTitle ?? selectedReport?.title ?? "";
    const reportDraft = selectedReport?.reportData ?? createEmptyReportData(instructorNames);
    const reportInstructorOptions = useReportInstructorOptions(instructorNames, reportDraft);

    // Preparing a PDF can outlive this guest session. Only the mounted
    // editor may start a download or show a failure.
    const mounted = useRef(false);
    useLayoutEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);

    function onSelectReport(id: string) {
        setActiveReportId(id);
        setEditingTitle(null);
        setReportStatus("");
    }

    function onCreateReport() {
        if (!sessionId) return;
        const now = new Date().toISOString();
        const report = {
            id: createId(),
            createdAt: now,
            updatedAt: now,
            title: defaultReportTitle(),
            reportData: createEmptyReportData(instructorNames),
            authorName: "Guest",
            sessionContext: sessionContext || undefined,
        };
        save([report, ...reports]);
        onSelectReport(report.id);
        setReportStatus("Saved in memory");
    }

    function onDeleteReport() {
        if (!selectedReport || !window.confirm("Delete this report? This action cannot be undone.")) return;
        const next = reports.filter(item => item.id !== selectedReport.id);
        save(next);
        onSelectReport(next[0]?.id ?? "");
    }

    function saveDraft(title: string, reportData: SessionReportData) {
        if (!selectedReport) return;
        const now = new Date();
        const updated = {
            ...selectedReport,
            updatedAt: now.toISOString(),
            title: title.trim() || "Untitled report",
            reportData,
        };
        save([updated, ...reports.filter(item => item.id !== updated.id)]);
        setReportStatus(`Saved in memory at ${now.toLocaleTimeString()}`);
    }

    function onReportTitleChange(title: string) {
        // Preserve spaces in the input while typing. Store a usable title even when blank.
        setEditingTitle(title);
        saveDraft(title, reportDraft);
    }

    function updateReportDraft(update: (draft: SessionReportData) => SessionReportData) {
        saveDraft(reportTitle, update(reportDraft));
    }

    async function onExportReport() {
        if (!selectedReport || isExportingReport) return;
        const payload = buildReportExportPayload(selectedReport, reportDraft, reportTitle, sessionContext);
        setIsExportingReport(true);
        try {
            const { generateSessionReportPdf } = await import("../../../../shared/pdf");
            if (!mounted.current) return;
            const { blob, filename } = await generateSessionReportPdf(payload);
            if (!mounted.current) return;
            const link = document.createElement("a");
            const url = URL.createObjectURL(blob);
            try {
                link.href = url;
                link.download = filename;
                document.body.appendChild(link);
                link.click();
            } finally {
                link.remove();
                URL.revokeObjectURL(url);
            }
        } catch (error) {
            if (mounted.current) {
                showAppNotice(error instanceof Error ? error.message : "Failed to export report PDF.", "error");
            }
        } finally {
            if (mounted.current) setIsExportingReport(false);
        }
    }

    return {
        reports, activeReportId, onSelectReport, selectedReport, onCreateReport, onDeleteReport,
        onExportReport, isExportingReport, reportStatus, reportTitle, onReportTitleChange,
        reportDraft, updateReportDraft, reportInstructorOptions,
    };
}
