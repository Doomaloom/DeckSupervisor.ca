import {
    createSessionNote,
    createSessionReport,
    deleteSessionNote,
    deleteSessionReport,
    type StaffEntryScope,
    updateSessionNote,
    updateSessionReport,
} from "../../../lib/serverApi";
import { invalidateNotes, loadSessionNotes } from "../../../state/api/staffing/notes";
import { invalidateReports, loadSessionReports } from "../../../state/api/reporting/reports";
import type { LoaderScope } from "../../../state/api/sessions/sessionsLoader";
import {
    createId,
    mapSessionNoteRow,
    mapSessionReportRow,
    mapSessionTodoRow,
    normalizeGuestReports,
} from "./StaffNotes.entries";
import type { NoteItem, ReportItem, SessionReportData, TabKey, TodoItem } from "./types";
import { normalizeReportData } from "./utils/reportData";
import { buildStorageKey, loadJson, saveJson } from "./utils/storage";

export type SavedReportOutcome = {
    title: string;
    updatedAt: string;
    status: string;
};

export type CreatedReportOutcome = {
    entry: ReportItem;
    status: string;
};

/**
 * Single storage/transport interface for StaffNotes (plan F5, resource 4):
 * guest mode keeps drafts in memory; signed-in mode reads through the
 * shared account-scoped loaders (`loadSessionNotes`, `loadSessionReports`) and
 * writes through `serverApi`, bumping the resource write epoch on success.
 */
export interface StaffEntriesTransport {
    readonly isGuest: boolean;
    loadNotes(tab: TabKey): Promise<{ notes: NoteItem[]; todos: TodoItem[] }>;
    loadReports(): Promise<ReportItem[]>;
    addNote(input: {
        tab: TabKey;
        text: string;
        employeeName?: string;
        current: NoteItem[];
    }): Promise<NoteItem | null>;
    deleteNote(id: string, tab: TabKey, current: NoteItem[]): Promise<void>;
    addTodo(input: { text: string; current: TodoItem[] }): Promise<TodoItem | null>;
    toggleTodo(target: TodoItem, current: TodoItem[]): Promise<boolean>;
    deleteTodo(id: string, current: TodoItem[]): Promise<void>;
    saveReport(input: {
        id: string;
        title: string;
        reportData: SessionReportData;
        currentReports: ReportItem[];
    }): Promise<SavedReportOutcome>;
    createReport(input: {
        title: string;
        reportData: SessionReportData;
        currentReports: ReportItem[];
    }): Promise<CreatedReportOutcome | null>;
    deleteReport(id: string, currentReports: ReportItem[]): Promise<void>;
}

const sortReportsByUpdatedDesc = (rows: ReportItem[]) =>
    [...rows].sort(
        (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
    );

export function createGuestStaffEntriesTransport(params: {
    sessionId: string;
    currentSessionContext: string;
    instructorNames: string[];
}): StaffEntriesTransport {
    const { sessionId, currentSessionContext, instructorNames } = params;

    return {
        isGuest: true,
        async loadNotes(tab) {
            const storageKey = buildStorageKey(sessionId, tab);
            if (tab === "todo") {
                return { notes: [], todos: loadJson<TodoItem[]>(storageKey, []) };
            }
            return { notes: loadJson<NoteItem[]>(storageKey, []), todos: [] };
        },
        async loadReports() {
            const stored = loadJson<ReportItem[]>(buildStorageKey(sessionId, "report"), []);
            return normalizeGuestReports(stored, instructorNames, currentSessionContext);
        },
        async addNote({ tab, text, employeeName, current }) {
            const entry: NoteItem = {
                id: createId(),
                createdAt: new Date().toISOString(),
                text,
                employeeName,
            };
            saveJson(buildStorageKey(sessionId, tab), [entry, ...current]);
            return entry;
        },
        async deleteNote(id, tab, current) {
            saveJson(
                buildStorageKey(sessionId, tab),
                current.filter((item) => item.id !== id),
            );
        },
        async addTodo({ text, current }) {
            const entry: TodoItem = {
                id: createId(),
                createdAt: new Date().toISOString(),
                text,
                done: false,
            };
            saveJson(buildStorageKey(sessionId, "todo"), [entry, ...current]);
            return entry;
        },
        async toggleTodo(target, current) {
            const nextDone = !target.done;
            const next = current.map((item) =>
                item.id === target.id ? { ...item, done: nextDone } : item
            );
            saveJson(buildStorageKey(sessionId, "todo"), next);
            return nextDone;
        },
        async deleteTodo(id, current) {
            saveJson(
                buildStorageKey(sessionId, "todo"),
                current.filter((item) => item.id !== id),
            );
        },
        async saveReport({ id, title, reportData, currentReports }) {
            const nowIso = new Date().toISOString();
            const nextReports = sortReportsByUpdatedDesc(
                currentReports.map((item) =>
                    item.id === id
                        ? { ...item, title, reportData, updatedAt: nowIso }
                        : item
                ),
            );
            saveJson(buildStorageKey(sessionId, "report"), nextReports);
            return {
                title,
                updatedAt: nowIso,
                status: `Saved in memory at ${new Date(nowIso).toLocaleTimeString()}`,
            };
        },
        async createReport({ title, reportData, currentReports }) {
            const nowIso = new Date().toISOString();
            const entry: ReportItem = {
                id: createId(),
                createdAt: nowIso,
                updatedAt: nowIso,
                title,
                reportData,
                authorName: "Guest",
                sessionContext: currentSessionContext || undefined,
            };
            saveJson(buildStorageKey(sessionId, "report"), [entry, ...currentReports]);
            return { entry, status: "Saved in memory" };
        },
        async deleteReport(id, currentReports) {
            saveJson(
                buildStorageKey(sessionId, "report"),
                currentReports.filter((item) => item.id !== id),
            );
        },
    };
}

export function createRemoteStaffEntriesTransport(params: {
    scopeOf: () => LoaderScope;
    entryScope: StaffEntryScope;
    sessionId: string | null;
    isFullTime: boolean;
    currentSessionContext: string;
    instructorNames: string[];
}): StaffEntriesTransport {
    const {
        scopeOf,
        entryScope,
        sessionId,
        isFullTime,
        currentSessionContext,
        instructorNames,
    } = params;

    return {
        isGuest: false,
        async loadNotes(tab) {
            const { notes: rows } = await loadSessionNotes(scopeOf(), entryScope);
            const filtered = rows.filter((row) => row.note_type === tab);
            if (tab === "todo") {
                return { notes: [], todos: filtered.map(mapSessionTodoRow) };
            }
            return {
                notes: filtered.map((row) =>
                    mapSessionNoteRow(row, isFullTime, currentSessionContext)
                ),
                todos: [],
            };
        },
        async loadReports() {
            const { reports: rows } = await loadSessionReports(scopeOf(), entryScope);
            return rows.map((row) =>
                mapSessionReportRow(
                    row,
                    isFullTime,
                    instructorNames,
                    currentSessionContext,
                )
            );
        },
        async addNote({ tab, text, employeeName }) {
            const { note: data } = await createSessionNote({
                session_id: sessionId!,
                note_type: tab,
                text,
                employee_name: employeeName ?? null,
            });
            invalidateNotes();
            if (!data) {
                return null;
            }
            return {
                id: data.id,
                createdAt: data.created_at,
                createdBy: data.created_by,
                text: data.text,
                employeeName: data.employee_name ?? undefined,
            };
        },
        async deleteNote(id) {
            await deleteSessionNote(id);
            invalidateNotes();
        },
        async addTodo({ text }) {
            const { note: data } = await createSessionNote({
                session_id: sessionId!,
                note_type: "todo",
                text,
                done: false,
            });
            invalidateNotes();
            if (!data) {
                return null;
            }
            return {
                id: data.id,
                createdAt: data.created_at,
                createdBy: data.created_by,
                text: data.text,
                done: data.done ?? false,
            };
        },
        async toggleTodo(target) {
            const { note } = await updateSessionNote(target.id, {
                done: !target.done,
            });
            invalidateNotes();
            return note.done;
        },
        async deleteTodo(id) {
            await deleteSessionNote(id);
            invalidateNotes();
        },
        async saveReport({ id, title, reportData }) {
            const nowIso = new Date().toISOString();
            const result = await updateSessionReport(id, {
                title,
                report_data: reportData,
            });
            invalidateReports();
            const data = result.report;
            const updatedAt = data?.updated_at ?? nowIso;
            const nextTitle = data?.title ?? title;
            return {
                title: nextTitle,
                updatedAt,
                status: `Saved at ${new Date(updatedAt).toLocaleTimeString()}`,
            };
        },
        async createReport({ title, reportData }) {
            const result = await createSessionReport({
                session_id: sessionId!,
                title,
                report_data: reportData,
            });
            invalidateReports();
            const data = result.report;
            const entry: ReportItem = {
                id: data.id,
                createdAt: data.created_at,
                updatedAt: data.updated_at ?? data.created_at,
                title: data.title ?? "Untitled report",
                reportData: normalizeReportData(data.report_data, instructorNames),
                createdBy: data.created_by,
                authorName: "You",
                sessionContext: currentSessionContext || undefined,
            };
            return { entry, status: "Saved" };
        },
        async deleteReport(id) {
            await deleteSessionReport(id);
            invalidateReports();
        },
    };
}
