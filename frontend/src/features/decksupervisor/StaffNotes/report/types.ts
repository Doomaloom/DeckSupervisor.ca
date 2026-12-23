import type { SessionReportData } from "../types";

type UpdateReportDraft = (
    updater: (current: SessionReportData) => SessionReportData,
) => void;

export type ReportSectionProps = {
    reportDraft: SessionReportData;
    updateReportDraft: UpdateReportDraft;
    canEditSelectedReport: boolean;
    isReportInputDisabled: boolean;
};
