import { type FormEvent, useEffect, useState } from "react";
import { ActionButton, Card, Notice } from "../../general-components";
import { ReportFieldInputs } from "./ReportFieldInputs";
import { ReportPrintButton } from "./ReportPrintButton";
import type {
    CreateReportSubmissionInput,
    ReportAnswers,
    ReportAnswerValue,
    ReportSubmission,
    ReportTemplateVersion,
} from "./types";
import {
    buildInitialAnswers,
    isReportConflictError,
    validateAnswers,
} from "./utils";

export type ReportSubmissionFormProps = {
    sessionId: string;
    templateId?: string;
    version?: ReportTemplateVersion | null;
    submission?: ReportSubmission | null;
    readOnly?: boolean;
    canDelete?: boolean;
    onSubmit?: (body: CreateReportSubmissionInput) => Promise<unknown>;
    onUpdate?: (
        submissionId: string,
        body: { answers: ReportAnswers; expected_revision: number },
    ) => Promise<unknown>;
    onDelete?: (submission: ReportSubmission) => Promise<unknown>;
    onReloadConflict?: () => Promise<void> | void;
    onPrint?: () => Promise<{ submission: ReportSubmission; version: ReportTemplateVersion }>;
    submitLabel?: string;
};

/**
 * Program-agnostic report submission form (Modules 14, X5).
 * Always binds existing submissions to their stored version's fields rather than later template drafts.
 */
export function ReportSubmissionForm({
    sessionId,
    templateId,
    version,
    submission,
    readOnly = false,
    canDelete = false,
    onSubmit,
    onUpdate,
    onDelete,
    onReloadConflict,
    onPrint,
    submitLabel,
}: ReportSubmissionFormProps) {
    // Existing submissions MUST render against their bound version snapshot, never a newer version.
    const activeVersion = submission ? (submission.version ?? version ?? null) : (version ?? null);
    const fields = activeVersion?.fields ?? [];
    const targetTemplateId = submission?.template_id ?? templateId ?? activeVersion?.template_id ?? "";

    const [answers, setAnswers] = useState<ReportAnswers>(() =>
        buildInitialAnswers(fields, submission?.answers),
    );
    const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
    const [statusError, setStatusError] = useState("");
    const [statusSuccess, setStatusSuccess] = useState("");
    const [conflictDetected, setConflictDetected] = useState(false);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        setAnswers(buildInitialAnswers(fields, submission?.answers));
        setFieldErrors({});
        setStatusError("");
        setStatusSuccess("");
        setConflictDetected(false);
    }, [submission?.id, submission?.revision, activeVersion?.version_no, templateId, sessionId]);

    if (!activeVersion || fields.length === 0) {
        return (
            <Notice tone="info">
                No published report fields are loaded for this template version yet.
            </Notice>
        );
    }

    const handleFieldChange = (fieldId: string, value: ReportAnswerValue) => {
        setAnswers((prev) => ({ ...prev, [fieldId]: value }));
        setFieldErrors((prev) => {
            if (!prev[fieldId]) return prev;
            const next = { ...prev };
            delete next[fieldId];
            return next;
        });
    };

    const handleSubmit = async (event: FormEvent) => {
        event.preventDefault();
        if (readOnly) return;
        setStatusError("");
        setStatusSuccess("");
        setConflictDetected(false);

        const validation = validateAnswers(fields, answers);
        if (!validation.valid) {
            setFieldErrors(validation.errors);
            return;
        }

        setSaving(true);
        try {
            if (submission && onUpdate) {
                await onUpdate(submission.id, {
                    answers: validation.payload,
                    expected_revision: submission.revision,
                });
                setStatusSuccess("Report updated.");
            } else if (!submission && onSubmit && targetTemplateId) {
                await onSubmit({
                    session_id: sessionId,
                    template_id: targetTemplateId,
                    expected_version_no: activeVersion.version_no,
                    answers: validation.payload,
                });
                setAnswers(buildInitialAnswers(fields));
                setStatusSuccess("Report submitted.");
            }
        } catch (error) {
            if (isReportConflictError(error)) {
                setConflictDetected(true);
                setStatusError(
                    submission
                        ? "This report changed on the server (stale revision). Reload to view the latest revision before saving."
                        : "This template has a new published version. Reload the report before submitting.",
                );
            } else {
                setStatusError(
                    error instanceof Error ? error.message : "Failed to save report.",
                );
            }
        } finally {
            setSaving(false);
        }
    };

    const handleDelete = async () => {
        if (!submission || !onDelete) return;
        setStatusError("");
        setStatusSuccess("");
        setSaving(true);
        try {
            await onDelete(submission);
        } catch (error) {
            setStatusError(
                error instanceof Error ? error.message : "Failed to delete report.",
            );
        } finally {
            setSaving(false);
        }
    };

    const effectiveTitle =
        activeVersion.title || submission?.template_title || "Session Report";

    return (
        <Card variant="subtle" className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-secondary/15 pb-3">
                <div>
                    <h4 className="text-base font-semibold text-secondary">
                        {effectiveTitle}
                    </h4>
                    <p className="text-xs text-secondary/70">
                        Version V{activeVersion.version_no}
                        {submission ? ` · Revision ${submission.revision}` : ""}
                    </p>
                </div>
                {submission && (
                    <div className="flex flex-wrap gap-2">
                        {onPrint && (
                            <ReportPrintButton
                                sessionId={sessionId}
                                templateId={submission.template_id}
                                submissionId={submission.id}
                                versionNo={submission.version_no}
                                onPrint={onPrint}
                                disabled={saving}
                            />
                        )}
                        {canDelete && onDelete && (
                            <ActionButton
                                size="sm"
                                variant="danger"
                                disabled={saving}
                                onClick={() => void handleDelete()}
                            >
                                Delete Report
                            </ActionButton>
                        )}
                    </div>
                )}
            </div>

            {statusError && (
                <Notice tone="danger" role="alert" className="flex flex-wrap items-center justify-between gap-2">
                    <span>{statusError}</span>
                    {conflictDetected && onReloadConflict && (
                        <ActionButton
                            size="sm"
                            variant="outline"
                            onClick={() => void onReloadConflict()}
                        >
                            Reload Report
                        </ActionButton>
                    )}
                </Notice>
            )}

            {statusSuccess && <Notice tone="success">{statusSuccess}</Notice>}

            <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
                <ReportFieldInputs
                    fields={fields}
                    answers={answers}
                    onChange={handleFieldChange}
                    readOnly={readOnly || saving}
                    errors={fieldErrors}
                    idPrefix={submission ? `sub-${submission.id}` : `new-${targetTemplateId}`}
                />

                {!readOnly && (onSubmit || onUpdate) && (
                    <div className="flex justify-end gap-2">
                        <ActionButton type="submit" variant="secondary" disabled={saving}>
                            {saving
                                ? "Saving…"
                                : submitLabel ?? (submission ? "Save Changes" : "Submit Report")}
                        </ActionButton>
                    </div>
                )}
            </form>
        </Card>
    );
}
