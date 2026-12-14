import type { SessionNote, SessionReport, StaffEntry } from "../../../lib/serverApi";

import { formatSessionContext } from "./constants";

import type { NoteItem, ReportItem, TodoItem } from "./types";

import { normalizeReportData } from "./utils/reportData";

export const createId = () =>
    typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

export const getStaffEntryAuthorName = (row: StaffEntry) => {
    const author = row.author;
    return author
        ? `${author.first_name ?? ""} ${author.last_name ?? ""}`
            .trim() ||
        author.email || "Unknown author"
        : "Unknown author";
};

export const getStaffEntrySessionContext = (
    row: StaffEntry,
    currentSessionContext: string,
) =>
    row.session
        ? formatSessionContext(
            row.session.session_day,
            row.session.location,
            row.session.session_season,
            row.session.session_year,
            row.session.start_date,
        )
        : currentSessionContext;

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
                createdBy: item.createdBy,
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

export const mapSessionReportRow = (
    row: SessionReport,
    isFullTime: boolean,
    instructorNames: string[],
    currentSessionContext: string,
) => ({
    id: row.id,
    createdAt: row.created_at,
    updatedAt: row.updated_at ?? row.created_at,
    title: row.title || "Untitled report",
    reportData: normalizeReportData(
        row.report_data,
        isFullTime ? [] : instructorNames,
    ),
    createdBy: row.created_by,
    authorName: getStaffEntryAuthorName(row),
    sessionContext: getStaffEntrySessionContext(row, currentSessionContext) || undefined,
});

export const mapSessionTodoRow = (row: SessionNote): TodoItem => ({
    id: row.id,
    createdAt: row.created_at,
    createdBy: row.created_by,
    text: row.text,
    done: row.done ?? false,
});

export const mapSessionNoteRow = (
    row: SessionNote,
    isFullTime: boolean,
    currentSessionContext: string,
): NoteItem => ({
    id: row.id,
    createdAt: row.created_at,
    createdBy: row.created_by,
    text: row.text,
    employeeName: row.employee_name ?? undefined,
    authorName: isFullTime ? getStaffEntryAuthorName(row) : undefined,
    sessionContext: isFullTime
        ? getStaffEntrySessionContext(row, currentSessionContext) || undefined
        : undefined,
});
