export type ReportFieldType =
    | "text"
    | "long_text"
    | "textarea"
    | "number"
    | "choice"
    | "select"
    | "multi_choice"
    | "yes_no"
    | "checkbox"
    | "date"
    | "table";

export type ReportFieldChoice = {
    id: string;
    label: string;
};

export type ReportTableColumnType = "text" | "number" | "choice" | "select";

export type ReportTableColumn = {
    id: string;
    type: ReportTableColumnType;
    label: string;
    help?: string;
    required?: boolean;
    max_length?: number;
    maxLength?: number;
    min?: number;
    max?: number;
    choices?: ReportFieldChoice[];
    options?: string[];
};

export type ReportField = {
    id: string;
    type: ReportFieldType;
    label: string;
    help?: string;
    required?: boolean;
    max_length?: number;
    maxLength?: number;
    min?: number;
    max?: number;
    choices?: ReportFieldChoice[];
    options?: string[];
    columns?: ReportTableColumn[];
    max_rows?: number;
};

export type ReportBuilderPlaceOption = {
    id: string;
    name: string;
};

export type ReportTemplateScope = {
    centre_id?: string | null;
    family_id?: string | null;
    centreId?: string | null;
    familyId?: string | null;
};

export type ReportTemplateVersion = {
    template_id?: string;
    version_no: number;
    title: string;
    fields: ReportField[];
    published_at?: string;
};

export type ReportTemplate = {
    id: string;
    program_id: string;
    centre_id?: string | null;
    family_id?: string | null;
    title: string;
    latest_version_no?: number;
    latestVersionNo?: number;
    author_account_id?: string | null;
    created_at?: string;
    scope?: ReportTemplateScope;
    draft?: ReportTemplateDraft;
    versions?: ReportTemplateVersion[];
    published_version?: ReportTemplateVersion | null;
};

export type ReportTemplateDraft = {
    template_id?: string;
    revision: number;
    fields: ReportField[];
    updated_at?: string;
};

export type ReportTableCellValue = string | number | undefined;
export type ReportTableRowValue = Record<string, ReportTableCellValue>;

export type ReportAnswerValue =
    | string
    | number
    | boolean
    | string[]
    | ReportTableRowValue[];

export type ReportAnswers = Record<string, ReportAnswerValue>;

export type ReportSubmission = {
    id: string;
    session_id: string;
    template_id: string;
    version_no: number;
    author_account_id: string;
    answers: ReportAnswers;
    revision: number;
    created_at: string;
    updated_at: string;
    title?: string;
    fields?: ReportField[];
    version?: ReportTemplateVersion | null;
    template_title?: string | null;
};

export type CreateReportTemplateInput = {
    program_id: string;
    centre_id?: string | null;
    family_id?: string | null;
    title: string;
};

export type CreateReportSubmissionInput = {
    session_id: string;
    template_id: string;
    expected_version_no: number;
    answers: ReportAnswers;
};

export type UpdateReportSubmissionInput = {
    answers: ReportAnswers;
    expected_revision: number;
};

export type ReportTemplateTransport = {
    listTemplates: (programId: string) => Promise<{ templates: ReportTemplate[] }>;
    createTemplate: (
        body: CreateReportTemplateInput,
    ) => Promise<{ template: ReportTemplate }>;
    getDraft: (templateId: string) => Promise<ReportTemplateDraft>;
    saveDraft: (
        templateId: string,
        expectedRevision: number,
        fields: ReportField[],
    ) => Promise<{ revision: number }>;
    publish: (
        templateId: string,
        expectedRevision: number,
    ) => Promise<{ version_no: number }>;
    getVersion?: (
        templateId: string,
        versionNo: number,
    ) => Promise<ReportTemplateVersion>;
};
