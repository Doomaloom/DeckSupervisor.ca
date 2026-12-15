import { request } from "../http/request";
import { notifyNotesDataWritten } from "../notesDataEvents";
import type {
    CreateReportSubmissionInput,
    CreateReportTemplateInput,
    ReportField,
    ReportSubmission,
    ReportTemplate,
    ReportTemplateDraft,
    ReportTemplateVersion,
    UpdateReportSubmissionInput,
} from "../../shared/report-builder/types";

export type ScopedNoteType =
    | "general"
    | "recognition"
    | "feedback"
    | "coaching"
    | "todo";

export type ScopedNoteAuthor = {
    first_name: string;
    last_name: string;
};

export type ScopedSessionNote = {
    id: string;
    session_id: string;
    author_account_id?: string;
    created_by?: string;
    note_type: ScopedNoteType;
    body?: string;
    text?: string;
    subject_staff_id?: string | null;
    done: boolean;
    created_at: string;
    updated_at?: string;
    author?: ScopedNoteAuthor | null;
};

export type CreateSessionNoteInput = {
    session_id: string;
    note_type: ScopedNoteType;
    body: string;
    subject_staff_id?: string | null;
};

export type UpdateSessionNoteInput = {
    body?: string;
    done?: boolean;
};

const notifyWrite = <T>(
    channel: "notes" | "reports",
    promise: Promise<T>,
): Promise<T> =>
    promise.then((response) => {
        notifyNotesDataWritten(channel);
        return response;
    });

export const notesApi = {
    list: (sessionId: string) =>
        request<{ notes: ScopedSessionNote[] }>(
            `/api/session-notes?${new URLSearchParams({ sessionId }).toString()}`,
        ),
    create: (body: CreateSessionNoteInput) =>
        notifyWrite(
            "notes",
            request<{ note: ScopedSessionNote }>("/api/session-notes", {
                method: "POST",
                body,
            }),
        ),
    update: (id: string, body: UpdateSessionNoteInput) =>
        notifyWrite(
            "notes",
            request<{ note: ScopedSessionNote }>(
                `/api/session-notes/${encodeURIComponent(id)}`,
                {
                    method: "PATCH",
                    body,
                },
            ),
        ),
    remove: (id: string) =>
        notifyWrite(
            "notes",
            request<void>(`/api/session-notes/${encodeURIComponent(id)}`, {
                method: "DELETE",
            }),
        ),
};

export const reportsApi = {
    templates: (
        programId?: string,
        scope?: { centreId?: string; familyId?: string },
    ) => {
        const params = new URLSearchParams();
        if (programId) params.set("programId", programId);
        if (scope?.centreId) params.set("centreId", scope.centreId);
        if (scope?.familyId) params.set("familyId", scope.familyId);
        const query = params.toString();
        return request<{ templates: ReportTemplate[] }>(
            query ? `/api/report-templates?${query}` : "/api/report-templates",
        );
    },
    createTemplate: (body: CreateReportTemplateInput) =>
        notifyWrite(
            "reports",
            request<{ template: ReportTemplate }>("/api/report-templates", {
                method: "POST",
                body,
            }),
        ),
    getDraft: (id: string) =>
        request<ReportTemplateDraft>(
            `/api/report-templates/${encodeURIComponent(id)}/draft`,
        ),
    saveDraft: (
        id: string,
        expectedRevision: number,
        fields: ReportField[],
    ) =>
        notifyWrite(
            "reports",
            request<{ revision: number }>(
                `/api/report-templates/${encodeURIComponent(id)}/draft`,
                {
                    method: "PUT",
                    body: { expected_revision: expectedRevision, fields },
                },
            ),
        ),
    publish: (id: string, expectedRevision: number) =>
        notifyWrite(
            "reports",
            request<{ version_no: number }>(
                `/api/report-templates/${encodeURIComponent(id)}/publish`,
                {
                    method: "POST",
                    body: { expected_revision: expectedRevision },
                },
            ),
        ),
    getVersion: (id: string, versionNo: number) =>
        request<ReportTemplateVersion>(
            `/api/report-templates/${encodeURIComponent(id)}/versions/${versionNo}`,
        ),
    submissions: (sessionId: string) =>
        request<{ submissions: ReportSubmission[] }>(
            `/api/report-submissions?${new URLSearchParams({ sessionId }).toString()}`,
        ),
    submit: (body: CreateReportSubmissionInput) =>
        notifyWrite(
            "reports",
            request<{ submission: ReportSubmission }>("/api/report-submissions", {
                method: "POST",
                body,
            }),
        ),
    updateSubmission: (id: string, body: UpdateReportSubmissionInput) =>
        notifyWrite(
            "reports",
            request<{ submission: ReportSubmission }>(
                `/api/report-submissions/${encodeURIComponent(id)}`,
                {
                    method: "PATCH",
                    body,
                },
            ),
        ),
    removeSubmission: (id: string, revision?: number) => {
        const suffix =
            revision !== undefined
                ? `?${new URLSearchParams({ revision: String(revision) }).toString()}`
                : "";
        return notifyWrite(
            "reports",
            request<void>(
                `/api/report-submissions/${encodeURIComponent(id)}${suffix}`,
                {
                    method: "DELETE",
                },
            ),
        );
    },
};
