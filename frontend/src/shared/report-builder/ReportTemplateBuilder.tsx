import { type FormEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
    ActionButton,
    Card,
    EmptyState,
    Notice,
    SegmentedTabs,
    Select,
    TextInput,
} from "../../general-components";
import { reportsApi } from "../../lib/serverApi";
import { AddReportField } from "./AddReportField";
import { DraftFieldList } from "./DraftFieldList";
import { buildReportField, initialFieldDraft } from "./reportFieldDraft";
import { ReportFieldInputs } from "./ReportFieldInputs";
import type {
    ReportAnswers,
    ReportBuilderPlaceOption,
    ReportField,
    ReportTemplate,
    ReportTemplateTransport,
    ReportTemplateVersion,
} from "./types";
import {
    buildInitialAnswers,
    getTemplateCentreId,
    getTemplateFamilyId,
    getTemplateLatestVersionNo,
    isReportConflictError,
    normalizeFieldType,
    toPersistedField,
} from "./utils";

export type ReportTemplateBuilderProps = {
    programId: string;
    programLabel?: string;
    centres: ReportBuilderPlaceOption[];
    families: ReportBuilderPlaceOption[];
    transport?: ReportTemplateTransport;
    onTemplatesChanged?: () => void;
};

type ScopeKind = "centre" | "family";
type BuilderMode = "edit" | "preview";

const defaultTransport: ReportTemplateTransport = {
    listTemplates: (programId) => reportsApi.templates(programId),
    createTemplate: (body) => reportsApi.createTemplate(body),
    getDraft: (id) => reportsApi.getDraft(id),
    saveDraft: (id, revision, fields) => reportsApi.saveDraft(id, revision, fields),
    publish: (id, revision) => reportsApi.publish(id, revision),
    getVersion: (id, version) => reportsApi.getVersion(id, version),
};

/**
 * Program-agnostic report template builder (Modules 14, X5).
 * Manages (programId, centreId xor familyId) templates, draft revisions, live previews, and immutable versions.
 */
export function ReportTemplateBuilder(props: ReportTemplateBuilderProps) {
    return <ProgramTemplateBuilder key={props.programId} {...props} />;
}

function ProgramTemplateBuilder({
    programId,
    programLabel,
    centres,
    families,
    transport,
    onTemplatesChanged,
}: ReportTemplateBuilderProps) {
    const api = useMemo(() => transport ?? defaultTransport, [transport]);

    const [templates, setTemplates] = useState<ReportTemplate[]>([]);
    const [loadingTemplates, setLoadingTemplates] = useState(true);
    const [loadError, setLoadError] = useState("");

    const [selectedTemplateId, setSelectedTemplateId] = useState("");
    const [draftRevision, setDraftRevision] = useState<number>(1);
    const [draftFields, setDraftFields] = useState<ReportField[]>([]);
    const [draftDirty, setDraftDirty] = useState(false);
    const draftGeneration = useRef(0);
    const editGeneration = useRef(0);
    const [loadingDraft, setLoadingDraft] = useState(false);
    const [draftLoadFailed, setDraftLoadFailed] = useState(false);
    const [draftConflict, setDraftConflict] = useState(false);

    const [mode, setMode] = useState<BuilderMode>("edit");
    const [previewAnswers, setPreviewAnswers] = useState<ReportAnswers>({});
    const [inspectedVersion, setInspectedVersion] = useState<ReportTemplateVersion | null>(null);

    const [statusMessage, setStatusMessage] = useState("");
    const [statusError, setStatusError] = useState("");
    const [busyAction, setBusyAction] = useState<"" | "create" | "save" | "publish">("");

    // Create-template form state
    const [newTitle, setNewTitle] = useState("");
    const [scopeKind, setScopeKind] = useState<ScopeKind>(() =>
        centres.length > 0 ? "centre" : "family",
    );
    const [selectedScopeId, setSelectedScopeId] = useState<string>(() =>
        centres[0]?.id ?? families[0]?.id ?? "",
    );

    // Keep unfinished fields when preview temporarily replaces the edit form.
    const [fieldDraft, setFieldDraft] = useState(initialFieldDraft);

    const centreNameMap = useMemo(
        () => new Map(centres.map((c) => [c.id, c.name])),
        [centres],
    );
    const familyNameMap = useMemo(
        () => new Map(families.map((f) => [f.id, f.name])),
        [families],
    );

    useEffect(() => {
        if (scopeKind === "centre") {
            if (centres.length === 0 && families.length > 0) {
                setScopeKind("family");
                setSelectedScopeId(families[0].id);
            } else if (!centres.some((c) => c.id === selectedScopeId)) {
                setSelectedScopeId(centres[0]?.id ?? "");
            }
        } else {
            if (families.length === 0 && centres.length > 0) {
                setScopeKind("centre");
                setSelectedScopeId(centres[0].id);
            } else if (!families.some((f) => f.id === selectedScopeId)) {
                setSelectedScopeId(families[0]?.id ?? "");
            }
        }
    }, [centres, families, scopeKind, selectedScopeId]);

    const loadTemplates = useCallback(
        async (signal?: { cancelled: boolean }) => {
            setLoadingTemplates(true);
            setLoadError("");
            try {
                const res = await api.listTemplates(programId);
                if (signal?.cancelled) return;
                const list = (res.templates ?? []).filter(
                    (t) => t.program_id === programId,
                );
                setTemplates(list);
                setSelectedTemplateId((prev) =>
                    prev && list.some((t) => t.id === prev) ? prev : (list[0]?.id ?? ""),
                );
            } catch (error) {
                if (signal?.cancelled) return;
                setTemplates([]);
                setLoadError(
                    error instanceof Error
                        ? error.message
                        : "Failed to load report templates.",
                );
            } finally {
                if (!signal?.cancelled) setLoadingTemplates(false);
            }
        },
        [api, programId],
    );

    useEffect(() => {
        const signal = { cancelled: false };
        setTemplates([]);
        setSelectedTemplateId("");
        setDraftFields([]);
        setDraftRevision(1);
        setDraftDirty(false);
        setDraftConflict(false);
        setInspectedVersion(null);
        setStatusError("");
        setStatusMessage("");
        void loadTemplates(signal);
        return () => {
            signal.cancelled = true;
        };
    }, [loadTemplates]);

    const loadDraft = useCallback(
        async (templateId: string) => {
            if (!templateId) return;
            const generation = ++draftGeneration.current;
            setBusyAction("");
            setLoadingDraft(true);
            setDraftLoadFailed(false);
            setDraftConflict(false);
            setStatusError("");
            try {
                const draft = await api.getDraft(templateId);
                if (generation !== draftGeneration.current) return;
                const fields = Array.isArray(draft.fields) ? draft.fields : [];
                setDraftRevision(draft.revision ?? 1);
                setDraftFields(fields);
                setDraftDirty(false);
                setPreviewAnswers(buildInitialAnswers(fields));
                setInspectedVersion(null);
            } catch (error) {
                if (generation !== draftGeneration.current) return;
                setDraftFields([]);
                setDraftLoadFailed(true);
                setStatusError(
                    error instanceof Error
                        ? error.message
                        : "Failed to load template draft.",
                );
            } finally {
                if (generation === draftGeneration.current) setLoadingDraft(false);
            }
        },
        [api],
    );

    useLayoutEffect(() => {
        if (!selectedTemplateId) return;
        void loadDraft(selectedTemplateId);
        return () => {
            ++draftGeneration.current;
        };
    }, [loadDraft, selectedTemplateId]);

    const selectedTemplate = useMemo(
        () => templates.find((t) => t.id === selectedTemplateId) ?? null,
        [templates, selectedTemplateId],
    );

    const hasAnyScope = centres.length > 0 || families.length > 0;

    const describeTemplateScope = (tpl: ReportTemplate): string => {
        const cId = getTemplateCentreId(tpl);
        if (cId) return `Centre: ${centreNameMap.get(cId) ?? cId}`;
        const fId = getTemplateFamilyId(tpl);
        if (fId) return `Family: ${familyNameMap.get(fId) ?? fId}`;
        return "Scoped";
    };

    const handleCreateTemplate = async (event: FormEvent) => {
        event.preventDefault();
        setStatusError("");
        setStatusMessage("");
        const title = newTitle.trim();
        if (!title) {
            setStatusError("Enter a template title.");
            return;
        }
        if (!selectedScopeId) {
            setStatusError("Select a centre or family scope.");
            return;
        }
        setBusyAction("create");
        try {
            const payload =
                scopeKind === "centre"
                    ? { program_id: programId, centre_id: selectedScopeId, title }
                    : { program_id: programId, family_id: selectedScopeId, title };
            const res = await api.createTemplate(payload);
            const created = res.template;
            setNewTitle("");
            setTemplates((prev) => [created, ...prev.filter((t) => t.id !== created.id)]);
            setSelectedTemplateId(created.id);
            setDraftRevision(1);
            setDraftFields([]);
            setDraftDirty(false);
            setStatusMessage(`Created template "${created.title}".`);
            onTemplatesChanged?.();
        } catch (error) {
            setStatusError(
                error instanceof Error ? error.message : "Failed to create template.",
            );
        } finally {
            setBusyAction("");
        }
    };

    const markEdited = () => {
        ++editGeneration.current;
        setDraftDirty(true);
        setStatusMessage("");
    };

    const handleAddField = (event: FormEvent) => {
        event.preventDefault();
        setStatusError("");
        const result = buildReportField(fieldDraft, draftFields);
        if ("error" in result) {
            setStatusError(result.error);
            return;
        }

        const updated = [...draftFields, result.field];
        setDraftFields(updated);
        markEdited();
        setPreviewAnswers(buildInitialAnswers(updated, previewAnswers));
        // Reuse the previous field's type and constraints for the next entry.
        setFieldDraft({ ...fieldDraft, label: "", help: "", required: false });
    };

    const updateFieldAt = (index: number, patch: Partial<ReportField>) => {
        setDraftFields((prev) =>
            prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)),
        );
        markEdited();
    };

    const moveField = (index: number, delta: -1 | 1) => {
        const target = index + delta;
        if (target < 0 || target >= draftFields.length) return;
        setDraftFields((prev) => {
            const copy = [...prev];
            const [item] = copy.splice(index, 1);
            copy.splice(target, 0, item);
            return copy;
        });
        markEdited();
    };

    const removeField = (index: number) => {
        setDraftFields((prev) => prev.filter((_, idx) => idx !== index));
        markEdited();
    };

    const handleSaveDraft = async () => {
        if (!selectedTemplate) return;
        const generation = draftGeneration.current;
        setStatusError("");
        setStatusMessage("");
        setDraftConflict(false);
        const edit = editGeneration.current;
        setBusyAction("save");
        try {
            const sanitized = draftFields.map(toPersistedField);
            const res = await api.saveDraft(
                selectedTemplate.id,
                draftRevision,
                sanitized,
            );
            if (generation !== draftGeneration.current) return;
            // The server accepted this revision. If more typing arrived during
            // the save, keep those newer edits dirty for the next revision.
            setDraftRevision(res.revision);
            if (edit !== editGeneration.current) return;
            setDraftFields(sanitized);
            setDraftDirty(false);
            setStatusMessage(`Draft saved (revision ${res.revision}).`);
        } catch (error) {
            if (generation !== draftGeneration.current) return;
            if (isReportConflictError(error)) {
                setDraftConflict(true);
                setStatusError(
                    "Draft changed elsewhere (stale revision). Reload the latest draft before saving.",
                );
            } else {
                setStatusError(
                    error instanceof Error ? error.message : "Failed to save draft.",
                );
            }
        } finally {
            if (generation === draftGeneration.current) setBusyAction("");
        }
    };

    const handlePublish = async () => {
        if (!selectedTemplate) return;
        const generation = draftGeneration.current;
        setStatusError("");
        setStatusMessage("");
        setDraftConflict(false);
        if (draftFields.length === 0) {
            setStatusError("Add at least one field before publishing a version.");
            return;
        }
        if (draftDirty) {
            setStatusError("Save your draft changes before publishing.");
            return;
        }
        setBusyAction("publish");
        try {
            const res = await api.publish(selectedTemplate.id, draftRevision);
            if (generation !== draftGeneration.current) return;
            const versionNo = res.version_no;
            setTemplates((prev) =>
                prev.map((t) =>
                    t.id === selectedTemplate.id
                        ? { ...t, latest_version_no: versionNo, latestVersionNo: versionNo }
                        : t,
                ),
            );
            setStatusMessage(`Published version V${versionNo}.`);
            onTemplatesChanged?.();
        } catch (error) {
            if (generation !== draftGeneration.current) return;
            if (isReportConflictError(error)) {
                setDraftConflict(true);
                setStatusError(
                    "Draft changed elsewhere before publishing (stale revision). Reload the draft.",
                );
            } else {
                setStatusError(
                    error instanceof Error ? error.message : "Failed to publish template.",
                );
            }
        } finally {
            if (generation === draftGeneration.current) setBusyAction("");
        }
    };

    const handleInspectVersion = async (versionNo: number) => {
        if (!selectedTemplate || !api.getVersion) return;
        const generation = draftGeneration.current;
        setStatusError("");
        try {
            const version = await api.getVersion(selectedTemplate.id, versionNo);
            if (generation === draftGeneration.current) setInspectedVersion(version);
        } catch (error) {
            if (generation !== draftGeneration.current) return;
            setStatusError(
                error instanceof Error ? error.message : "Failed to load published version.",
            );
        }
    };

    const latestVersionNo = selectedTemplate
        ? getTemplateLatestVersionNo(selectedTemplate)
        : 0;

    return (
        <Card className="flex flex-col gap-5" data-testid="report-template-builder">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                    <h3 className="text-lg font-semibold text-secondary">
                        {programLabel ? `${programLabel} Report Templates` : "Report Templates"}
                    </h3>
                    <p className="text-xs text-secondary/75">
                        Create scoped templates (centre or family), edit drafts, preview questions, and publish immutable versions.
                    </p>
                </div>
            </div>

            {loadError && (
                <Notice tone="danger" role="alert">
                    {loadError}
                </Notice>
            )}

            {statusError && (
                <Notice tone="danger" role="alert" className="flex flex-wrap items-center justify-between gap-2">
                    <span>{statusError}</span>
                    {(draftConflict || draftLoadFailed) && selectedTemplate && (
                        <ActionButton
                            size="sm"
                            variant="outline"
                            onClick={() => void loadDraft(selectedTemplate.id)}
                        >
                            Reload Draft
                        </ActionButton>
                    )}
                </Notice>
            )}

            {statusMessage && <Notice tone="success">{statusMessage}</Notice>}

            {!hasAnyScope ? (
                <EmptyState>
                    No centre or family management scope is available to build templates for this program.
                </EmptyState>
            ) : (
                <form
                    onSubmit={handleCreateTemplate}
                    className="grid grid-cols-1 gap-3 rounded-2xl border border-secondary/20 bg-bg p-4 md:grid-cols-[1fr_auto_1fr_auto]"
                >
                    <label className="flex flex-col gap-1 text-xs font-semibold text-secondary">
                        New Template Title
                        <TextInput
                            value={newTitle}
                            maxLength={200}
                            placeholder="e.g. Session Summary"
                            onChange={(e) => setNewTitle(e.target.value)}
                        />
                    </label>
                    <label className="flex flex-col gap-1 text-xs font-semibold text-secondary">
                        Scope Level
                        <Select
                            value={scopeKind}
                            onChange={(e) => {
                                const nextKind = e.target.value as ScopeKind;
                                setScopeKind(nextKind);
                                setSelectedScopeId(
                                    nextKind === "centre"
                                        ? (centres[0]?.id ?? "")
                                        : (families[0]?.id ?? ""),
                                );
                            }}
                        >
                            {centres.length > 0 && <option value="centre">Centre</option>}
                            {families.length > 0 && <option value="family">Family</option>}
                        </Select>
                    </label>
                    <label className="flex flex-col gap-1 text-xs font-semibold text-secondary">
                        {scopeKind === "centre" ? "Centre" : "Family"}
                        <Select
                            value={selectedScopeId}
                            onChange={(e) => setSelectedScopeId(e.target.value)}
                        >
                            {(scopeKind === "centre" ? centres : families).map((opt) => (
                                <option key={opt.id} value={opt.id}>
                                    {opt.name}
                                </option>
                            ))}
                        </Select>
                    </label>
                    <div className="flex items-end">
                        <ActionButton
                            type="submit"
                            variant="secondary"
                            disabled={busyAction !== ""}
                        >
                            {busyAction === "create" ? "Creating…" : "Create Template"}
                        </ActionButton>
                    </div>
                </form>
            )}

            {loadingTemplates ? (
                <p role="status" className="text-sm text-secondary/75">
                    Loading templates…
                </p>
            ) : templates.length === 0 ? (
                <EmptyState>No report templates created for this program yet.</EmptyState>
            ) : (
                <div className="flex flex-col gap-4">
                    <label className="flex flex-col gap-1 text-sm font-semibold text-secondary">
                        Select Template
                        <Select
                            value={selectedTemplateId}
                            disabled={busyAction === "create" || busyAction === "publish"}
                            onChange={(e) => {
                                setStatusMessage("");
                                setSelectedTemplateId(e.target.value);
                            }}
                        >
                            {templates.map((tpl) => {
                                const ver = getTemplateLatestVersionNo(tpl);
                                return (
                                    <option key={tpl.id} value={tpl.id}>
                                        {tpl.title} ({describeTemplateScope(tpl)} ·{" "}
                                        {ver > 0 ? `V${ver}` : "Draft only"})
                                    </option>
                                );
                            })}
                        </Select>
                    </label>

                    {selectedTemplate && (
                        <div className="flex flex-col gap-4 rounded-2xl border border-secondary/20 bg-bg p-4">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <div>
                                    <h4 className="text-base font-semibold text-secondary">
                                        {selectedTemplate.title}
                                    </h4>
                                    <p className="text-xs text-secondary/70">
                                        {describeTemplateScope(selectedTemplate)} · Draft revision{" "}
                                        {draftRevision}
                                        {draftDirty ? " (unsaved changes)" : ""} ·{" "}
                                        {latestVersionNo > 0
                                            ? `Published V${latestVersionNo}`
                                            : "Not published yet"}
                                    </p>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                    <SegmentedTabs
                                        size="sm"
                                        activeKey={mode}
                                        onChange={(next) => {
                                            setMode(next);
                                            if (next === "preview") {
                                                setPreviewAnswers(
                                                    buildInitialAnswers(draftFields, previewAnswers),
                                                );
                                            }
                                        }}
                                        items={[
                                            { key: "edit", label: "Edit Draft" },
                                            { key: "preview", label: "Preview Draft" },
                                        ]}
                                    />
                                    <ActionButton
                                        size="sm"
                                        variant="outline"
                                        disabled={busyAction !== "" || loadingDraft || draftLoadFailed}
                                        onClick={() => void handleSaveDraft()}
                                    >
                                        {busyAction === "save" ? "Saving…" : "Save Draft"}
                                    </ActionButton>
                                    <ActionButton
                                        size="sm"
                                        variant="primary"
                                        disabled={busyAction !== "" || loadingDraft || draftLoadFailed}
                                        onClick={() => void handlePublish()}
                                    >
                                        {busyAction === "publish" ? "Publishing…" : "Publish Version"}
                                    </ActionButton>
                                </div>
                            </div>

                            {loadingDraft ? (
                                <p role="status" className="text-sm text-secondary/75">
                                    Loading draft…
                                </p>
                            ) : draftLoadFailed ? null : mode === "preview" ? (
                                <div className="flex flex-col gap-3 rounded-2xl border border-secondary/15 bg-accent p-4">
                                    <p className="text-xs font-semibold uppercase tracking-wide text-secondary/70">
                                        Draft Preview ({draftFields.length} fields)
                                    </p>
                                    {draftFields.length === 0 ? (
                                        <p className="text-sm text-secondary/70">
                                            Add fields to preview this template.
                                        </p>
                                    ) : (
                                        <ReportFieldInputs
                                            fields={draftFields}
                                            answers={previewAnswers}
                                            onChange={(id, val) =>
                                                setPreviewAnswers((prev) => ({
                                                    ...prev,
                                                    [id]: val,
                                                }))
                                            }
                                            idPrefix={`preview-${selectedTemplate.id}`}
                                        />
                                    )}
                                </div>
                            ) : (
                                <div className="flex flex-col gap-4">
                                    <DraftFieldList
                                        draftFields={draftFields}
                                        updateFieldAt={updateFieldAt}
                                        moveField={moveField}
                                        removeField={removeField}
                                    />
                                    <AddReportField
                                        draft={fieldDraft}
                                        onChange={setFieldDraft}
                                        onSubmit={handleAddField}
                                    />
                                </div>
                            )}

                            {latestVersionNo > 0 && api.getVersion && (
                                <div className="flex flex-wrap items-center gap-2 border-t border-secondary/15 pt-3">
                                    <span className="text-xs font-semibold text-secondary/75">
                                        Published versions:
                                    </span>
                                    {Array.from({ length: latestVersionNo }, (_, i) => i + 1).map(
                                        (ver) => (
                                            <ActionButton
                                                key={ver}
                                                size="sm"
                                                variant={
                                                    inspectedVersion?.version_no === ver
                                                        ? "secondary"
                                                        : "outline"
                                                }
                                                onClick={() => void handleInspectVersion(ver)}
                                            >
                                                Inspect V{ver}
                                            </ActionButton>
                                        ),
                                    )}
                                </div>
                            )}

                            {inspectedVersion && (
                                <div className="flex flex-col gap-2 rounded-2xl border border-secondary/20 bg-accent p-3">
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="text-xs font-semibold uppercase tracking-wide text-secondary">
                                            Immutable Snapshot · V{inspectedVersion.version_no}
                                        </span>
                                        <ActionButton
                                            size="sm"
                                            variant="ghost"
                                            onClick={() => setInspectedVersion(null)}
                                        >
                                            Close
                                        </ActionButton>
                                    </div>
                                    <ul className="list-disc pl-5 text-xs text-secondary">
                                        {inspectedVersion.fields.map((f) => (
                                            <li key={f.id}>
                                                {f.label} ({normalizeFieldType(f.type)}
                                                {f.required ? ", required" : ""})
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            )}
        </Card>
    );
}
