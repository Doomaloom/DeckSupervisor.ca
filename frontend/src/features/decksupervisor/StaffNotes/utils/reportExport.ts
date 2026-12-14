import type { ReportItem, SessionReportData } from "../types";

import { parseStrengthWeakness } from "./reportData";

type ExportStrengthWeaknessEntry = {
    instructor: string;
    strengths: string[];
    weaknesses: string[];
};

type ExportPayload = {
    title: string;
    sessionContext: string;
    authorName: string;
    createdAt: string;
    updatedAt: string;
    staff: {
        performance: { instructor: string; text: string }[];
        strengthWeakness: ExportStrengthWeaknessEntry[];
        successionPlans: { instructor: string; text: string }[];
        instructorCovers: {
            instructor: string;
            coveredBy: string;
            details: string;
        }[];
    };
    lessonStructure: SessionReportData["lessonStructure"];
    safetyFacility: SessionReportData["safetyFacility"];
    parentCustomerFeedback: SessionReportData["parentCustomerFeedback"];
    projectsInitiatives: SessionReportData["projectsInitiatives"];
};

export const buildReportExportPayload = (
    selectedReport: ReportItem,
    reportDraft: SessionReportData,
    reportTitle: string,
    currentSessionContext: string,
) => {
    const normalizedTitle = reportTitle.trim() || selectedReport.title ||
        "Session Report";
    const strengthWeakness = reportDraft.staff.strengthWeakness
        .map((entry) => {
            const parsed = parseStrengthWeakness(entry.text);
            return {
                instructor: entry.instructor.trim(),
                strengths: parsed.strengths.map((item) => item.trim())
                    .filter(
                        Boolean,
                    ),
                weaknesses: parsed.weaknesses.map((item) => item.trim())
                    .filter(
                        Boolean,
                    ),
            };
        })
        .filter((entry) =>
            entry.instructor || entry.strengths.length > 0 ||
            entry.weaknesses.length > 0
        );

    const payload: ExportPayload = {
        title: normalizedTitle,
        sessionContext: selectedReport.sessionContext ||
            currentSessionContext,
        authorName: selectedReport.authorName ?? "",
        createdAt: selectedReport.createdAt,
        updatedAt: selectedReport.updatedAt,
        staff: {
            performance: reportDraft.staff.performance
                .map((entry) => ({
                    instructor: entry.instructor.trim(),
                    text: entry.text,
                }))
                .filter((entry) => entry.instructor || entry.text.trim()),
            strengthWeakness,
            successionPlans: reportDraft.staff.successionPlans
                .map((entry) => ({
                    instructor: entry.instructor.trim(),
                    text: entry.text,
                }))
                .filter((entry) => entry.instructor || entry.text.trim()),
            instructorCovers: reportDraft.staff.instructorCovers
                .map((entry) => ({
                    instructor: entry.instructor.trim(),
                    coveredBy: entry.coveredBy.trim(),
                    details: entry.details,
                }))
                .filter((entry) =>
                    entry.instructor || entry.coveredBy ||
                    entry.details.trim()
                ),
        },
        lessonStructure: reportDraft.lessonStructure,
        safetyFacility: reportDraft.safetyFacility,
        parentCustomerFeedback: reportDraft.parentCustomerFeedback,
        projectsInitiatives: reportDraft.projectsInitiatives,
    };

    return payload;
};
