import type { ReportItem } from "./types";
import { normalizeReportData } from "./utils/reportData";

export const createId = () =>
    typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

export const normalizeGuestReports = (
    stored: ReportItem[],
    instructorNames: string[],
    currentSessionContext: string,
) =>
    stored
        .map((item) => {
            const createdAt = item.createdAt ||
                new Date().toISOString();
            const updatedAt = item.updatedAt || createdAt;
            return {
                id: item.id,
                createdAt,
                updatedAt,
                title: item.title || "Untitled report",
                reportData: normalizeReportData(
                    item.reportData,
                    instructorNames,
                ),
                authorName: item.authorName ?? "Guest",
                sessionContext: item.sessionContext ||
                    currentSessionContext ||
                    undefined,
            };
        })
        .sort((a, b) =>
            new Date(b.updatedAt).getTime() -
            new Date(a.updatedAt).getTime()
        );
