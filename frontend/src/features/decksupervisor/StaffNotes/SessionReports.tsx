import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActionButton, Card, EmptyState, Notice, Select } from "../../../general-components";
import { reportsApi, type SwimmingSession } from "../../../lib/serverApi";
import {
    getTemplateLatestVersionNo,
    ReportSubmissionForm,
    type ReportSubmission,
    type ReportTemplate,
    type ReportTemplateVersion,
} from "../../../shared/report-builder";
import { getSessionAccess } from "../../../shared/session/sessionAccess";
import { SWIMMING } from "../../../state/api/accounts/accountCapabilities";

type SessionReportsProps = {
    selectedSession: SwimmingSession;
    userId: string;
    templateChangeCount: number;
};

function getSubmissionVersion(submission: ReportSubmission): ReportTemplateVersion | null {
    // A submitted report keeps its original fields even if the template has
    // since changed. Older responses nest that snapshot under "version".
    if (submission.title && submission.fields) {
        return {
            template_id: submission.template_id,
            version_no: submission.version_no,
            title: submission.title,
            fields: submission.fields,
        };
    }
    return submission.version ?? null;
}

export function SessionReports({ selectedSession, userId, templateChangeCount }: SessionReportsProps) {
    const sessionId = selectedSession.id;
    const [templates, setTemplates] = useState<ReportTemplate[]>([]);
    const [submissions, setSubmissions] = useState<ReportSubmission[]>([]);
    const [loadingReports, setLoadingReports] = useState(true);
    const [reportsError, setReportsError] = useState("");
    const [selectedTemplateId, setSelectedTemplateId] = useState("");
    const [selectedSubmissionId, setSelectedSubmissionId] = useState("");
    const active = useRef(false);
    const requestNumber = useRef(0);

    useLayoutEffect(() => {
        active.current = true;
        return () => {
            active.current = false;
            ++requestNumber.current;
        };
    }, []);

    const loadSessionReportsData = useCallback(async () => {
        if (!active.current) return;
        const request = ++requestNumber.current;
        setLoadingReports(true);
        setReportsError("");
        try {
            const [subRes, tplRes] = await Promise.all([
                reportsApi.submissions(sessionId),
                reportsApi.templates(SWIMMING, { sessionId }),
            ]);
            if (requestNumber.current !== request || !getSessionAccess(selectedSession).canReadReports) return;
            const subs = subRes.submissions.filter((sub) => sub.session_id === sessionId);
            setSubmissions(subs);
            setSelectedSubmissionId((prev) =>
                subs.some((sub) => sub.id === prev) ? prev : (subs[0]?.id ?? ""),
            );

            const published = tplRes.templates.filter((template) => getTemplateLatestVersionNo(template) > 0);
            setTemplates(published);
            setSelectedTemplateId((prev) =>
                published.some((template) => template.id === prev) ? prev : (published[0]?.id ?? ""),
            );
        } catch (error) {
            if (requestNumber.current !== request) return;
            setSubmissions([]);
            setTemplates([]);
            setReportsError(error instanceof Error ? error.message : "Failed to load session reports.");
        } finally {
            if (requestNumber.current === request) setLoadingReports(false);
        }
    }, [sessionId, selectedSession]);

    useEffect(() => {
        void loadSessionReportsData();
    }, [loadSessionReportsData, templateChangeCount]);

    const permissions = getSessionAccess(selectedSession);
    const isSessionArchived = Boolean(selectedSession.archived_at);
    const isSessionManager = permissions.mode === "responsible" || permissions.mode === "oversight";
    const canSubmitReports = !isSessionArchived && permissions.canSubmitReports;
    const selectedTemplate = templates.find((template) => template.id === selectedTemplateId);
    const selectedTemplateVersion = selectedTemplate?.versions?.find(
        (version) => version.version_no === getTemplateLatestVersionNo(selectedTemplate),
    ) ?? null;
    const selectedSubmission = submissions.find((submission) => submission.id === selectedSubmissionId);
    // Expire the author's delete control even if this tab stays open overnight.
    const authorDeadline = selectedSubmission && !isSessionManager && canSubmitReports &&
        selectedSubmission.author_account_id === userId
        ? Date.parse(selectedSubmission.created_at) + 24 * 60 * 60 * 1000
        : NaN;
    const canDeleteAsAuthor = Date.now() < authorDeadline;
    const [, refreshDeadline] = useState(0);
    useEffect(() => {
        if (!canDeleteAsAuthor) return;
        const delay = authorDeadline - Date.now();
        const timer = window.setTimeout(() => refreshDeadline((tick) => tick + 1), delay);
        return () => window.clearTimeout(timer);
    }, [authorDeadline, canDeleteAsAuthor]);
    const selectedSubmissionVersion = selectedSubmission ? getSubmissionVersion(selectedSubmission) : null;

    return (
        <Card className="flex flex-col gap-4">
            <h3 className="text-lg font-semibold text-secondary">
                Session Reports
            </h3>

            {reportsError && (
                <Notice tone="danger" role="alert">
                    {reportsError}
                </Notice>
            )}

            {loadingReports ? (
                <p role="status" className="text-sm text-secondary/75">
                    Loading reports…
                </p>
            ) : (
                <>
                    {canSubmitReports && (
                        <div className="flex flex-col gap-3 rounded-2xl border border-secondary/20 bg-bg p-4">
                            <h4 className="text-sm font-semibold text-secondary">
                                New Report Submission
                            </h4>
                            {templates.length === 0 ? (
                                <p className="text-xs text-secondary/75">
                                    No published report templates are available for this session&apos;s centre.
                                </p>
                            ) : (
                                <>
                                    <label className="flex flex-col gap-1 text-xs font-semibold text-secondary">
                                        Report Template
                                        <Select
                                            aria-label="Report Template"
                                            value={selectedTemplateId}
                                            onChange={(e) =>
                                                setSelectedTemplateId(
                                                    e.target.value,
                                                )
                                            }
                                        >
                                            {templates.map((tpl) => (
                                                <option key={tpl.id} value={tpl.id}>
                                                    {tpl.title} (V
                                                    {getTemplateLatestVersionNo(tpl)})
                                                </option>
                                            ))}
                                        </Select>
                                    </label>

                                    {selectedTemplate && (
                                        <ReportSubmissionForm
                                            sessionId={selectedSession.id}
                                            templateId={selectedTemplate.id}
                                            version={selectedTemplateVersion}
                                            onSubmit={async (body) => {
                                                await reportsApi.submit(body);
                                                await loadSessionReportsData();
                                            }}
                                            onReloadConflict={loadSessionReportsData}
                                        />
                                    )}
                                </>
                            )}
                        </div>
                    )}

                    <div className="flex flex-col gap-3">
                        <h4 className="text-sm font-semibold text-secondary">
                            Submitted Reports ({submissions.length})
                        </h4>
                        {submissions.length === 0 ? (
                            <EmptyState>
                                No reports submitted for this session yet.
                            </EmptyState>
                        ) : (
                            <>
                                <div className="flex flex-wrap gap-2">
                                    {submissions.map((sub) => {
                                        const active =
                                            sub.id === selectedSubmissionId;
                                        return (
                                            <ActionButton
                                                key={sub.id}
                                                size="sm"
                                                variant={
                                                    active
                                                        ? "secondary"
                                                        : "outline"
                                                }
                                                onClick={() =>
                                                    setSelectedSubmissionId(sub.id)
                                                }
                                            >
                                                {getSubmissionVersion(sub)?.title ?? sub.template_title ?? "Report"}{" "}
                                                · V{sub.version_no} (Rev{" "}
                                                {sub.revision})
                                            </ActionButton>
                                        );
                                    })}
                                </div>

                                {selectedSubmission && (
                                    <ReportSubmissionForm
                                        sessionId={selectedSession.id}
                                        submission={selectedSubmission}
                                        version={selectedSubmissionVersion}
                                        readOnly={
                                            selectedSubmission.author_account_id !==
                                                userId ||
                                            !canSubmitReports
                                        }
                                        canDelete={isSessionManager || canDeleteAsAuthor}
                                        onUpdate={async (id, body) => {
                                            await reportsApi.updateSubmission(id, body);
                                            await loadSessionReportsData();
                                        }}
                                        onDelete={async (sub) => {
                                            await reportsApi.removeSubmission(sub.id, sub.revision);
                                            await loadSessionReportsData();
                                        }}
                                        onReloadConflict={loadSessionReportsData}
                                        onPrint={async () => {
                                            const result = await reportsApi.submissions(sessionId, selectedSubmission.id);
                                            const submission = result.submissions.find(
                                                (sub) => sub.id === selectedSubmission.id && sub.session_id === sessionId,
                                            );
                                            const version = submission && getSessionAccess(selectedSession).canReadReports
                                                ? getSubmissionVersion(submission)
                                                : null;
                                            if (!submission || !version) {
                                                throw new Error("The submitted report is unavailable.");
                                            }
                                            return { submission, version };
                                        }}
                                    />
                                )}
                            </>
                        )}
                    </div>
                </>
            )}
        </Card>
    );
}
