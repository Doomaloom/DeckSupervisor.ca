import type {
    ReportAnswers,
    ReportAnswerValue,
    ReportField,
    ReportFieldChoice,
    ReportFieldType,
    ReportTableColumn,
    ReportTemplate,
} from "./types";

const FIELD_ID_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;

export type CanonicalFieldType =
    | "text"
    | "long_text"
    | "number"
    | "choice"
    | "multi_choice"
    | "yes_no"
    | "date"
    | "table";

/** Maps UI aliases (textarea, checkbox, select) to canonical schema types. */
export function normalizeFieldType(type: ReportFieldType): CanonicalFieldType {
    switch (type) {
        case "textarea":
            return "long_text";
        case "checkbox":
            return "yes_no";
        case "select":
            return "choice";
        default:
            return type;
    }
}

export function getFieldMaxLength(field: {
    type: ReportFieldType;
    max_length?: number;
    maxLength?: number;
}): number {
    const explicit = field.max_length ?? field.maxLength;
    if (typeof explicit === "number" && Number.isFinite(explicit) && explicit > 0) {
        return explicit;
    }
    return normalizeFieldType(field.type) === "long_text" ? 2000 : 200;
}

export function normalizeChoices(field: {
    choices?: ReportFieldChoice[];
    options?: string[];
}): ReportFieldChoice[] {
    if (Array.isArray(field.choices) && field.choices.length > 0) {
        return field.choices;
    }
    if (Array.isArray(field.options) && field.options.length > 0) {
        return field.options.map((label, index) => ({
            id: slugifyFieldId(label, `option_${index + 1}`),
            label,
        }));
    }
    return [];
}

export function slugifyFieldId(raw: string, fallback: string): string {
    const cleaned = raw
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
    let candidate = cleaned || fallback;
    if (!/^[a-z]/.test(candidate)) {
        candidate = `f_${candidate}`;
    }
    candidate = candidate.slice(0, 40);
    return FIELD_ID_PATTERN.test(candidate) ? candidate : fallback;
}

export function makeUniqueFieldId(
    desired: string,
    existingIds: Set<string>,
    fallbackPrefix = "field",
): string {
    const base = slugifyFieldId(desired, `${fallbackPrefix}_${existingIds.size + 1}`);
    if (!existingIds.has(base)) return base;
    let suffix = 2;
    while (suffix < 1000) {
        const suffixStr = `_${suffix}`;
        const candidate = `${base.slice(0, 40 - suffixStr.length)}${suffixStr}`;
        if (!existingIds.has(candidate)) return candidate;
        suffix += 1;
    }
    return `${fallbackPrefix}_${Date.now()}`.slice(0, 40);
}

/** Strips extraneous keys so saved drafts satisfy backend allow-list validation. */
export function toPersistedField(field: ReportField): ReportField {
    const canonicalType = normalizeFieldType(field.type);
    const out: ReportField = {
        id: slugifyFieldId(field.id, "field"),
        type: canonicalType,
        label: field.label.trim(),
    };
    const help = field.help?.trim();
    if (help) out.help = help;
    if (field.required) out.required = true;

    if (canonicalType === "text" || canonicalType === "long_text") {
        const limit = field.max_length ?? field.maxLength;
        if (typeof limit === "number" && Number.isFinite(limit) && limit >= 1) {
            out.max_length = Math.min(
                Math.trunc(limit),
                canonicalType === "long_text" ? 2000 : 500,
            );
        }
    } else if (canonicalType === "number") {
        if (typeof field.min === "number" && Number.isFinite(field.min)) {
            out.min = field.min;
        }
        if (typeof field.max === "number" && Number.isFinite(field.max)) {
            out.max = field.max;
        }
    } else if (canonicalType === "choice" || canonicalType === "multi_choice") {
        const usedIds = new Set<string>();
        out.choices = normalizeChoices(field).map((choice, index) => {
            const id = makeUniqueFieldId(choice.id || choice.label, usedIds, `opt_${index + 1}`);
            usedIds.add(id);
            return { id, label: choice.label.trim() };
        });
    } else if (canonicalType === "table") {
        const usedColIds = new Set<string>();
        out.max_rows =
            typeof field.max_rows === "number" &&
                Number.isFinite(field.max_rows) &&
                field.max_rows >= 1
                ? Math.min(Math.trunc(field.max_rows), 50)
                : 10;
        out.columns = (field.columns ?? []).map((col, index) => {
            const colId = makeUniqueFieldId(col.id || col.label, usedColIds, `col_${index + 1}`);
            usedColIds.add(colId);
            const colType = normalizeFieldType(col.type) as "text" | "number" | "choice";
            const cleaned: ReportTableColumn = {
                id: colId,
                type: colType === "choice" || colType === "number" ? colType : "text",
                label: col.label.trim(),
            };
            if (col.required) cleaned.required = true;
            if (cleaned.type === "text") {
                const colMax = col.max_length ?? col.maxLength;
                if (typeof colMax === "number" && Number.isFinite(colMax) && colMax >= 1) {
                    cleaned.max_length = Math.min(Math.trunc(colMax), 500);
                }
            } else if (cleaned.type === "number") {
                if (typeof col.min === "number" && Number.isFinite(col.min)) {
                    cleaned.min = col.min;
                }
                if (typeof col.max === "number" && Number.isFinite(col.max)) {
                    cleaned.max = col.max;
                }
            } else if (cleaned.type === "choice") {
                const usedChoices = new Set<string>();
                cleaned.choices = normalizeChoices(col).map((ch, idx) => {
                    const id = makeUniqueFieldId(ch.id || ch.label, usedChoices, `opt_${idx + 1}`);
                    usedChoices.add(id);
                    return { id, label: ch.label.trim() };
                });
            }
            return cleaned;
        });
    }
    return out;
}

export function getTemplateLatestVersionNo(template: ReportTemplate): number {
    return template.latest_version_no ?? template.latestVersionNo ?? 0;
}

export function getTemplateCentreId(template: ReportTemplate): string | null {
    return template.centre_id ?? template.scope?.centre_id ?? template.scope?.centreId ?? null;
}

export function getTemplateFamilyId(template: ReportTemplate): string | null {
    return template.family_id ?? template.scope?.family_id ?? template.scope?.familyId ?? null;
}

export function isReportConflictError(error: unknown): boolean {
    if (typeof error === "object" && error !== null) {
        const status = (error as { status?: unknown }).status;
        if (status === 409) return true;
    }
    const message = error instanceof Error ? error.message : String(error ?? "");
    return /\b409\b|stale|conflict|revision/i.test(message);
}

export function buildInitialAnswers(
    fields: ReportField[],
    existing?: ReportAnswers | null,
): ReportAnswers {
    const next: ReportAnswers = {};
    for (const field of fields) {
        const type = normalizeFieldType(field.type);
        const current = existing?.[field.id];
        if (current !== undefined) {
            next[field.id] = current;
            continue;
        }
        if (type === "yes_no") {
            next[field.id] = false;
        } else if (type === "multi_choice") {
            next[field.id] = [];
        } else if (type === "table") {
            next[field.id] = [];
        }
    }
    return next;
}

export function validateAnswers(
    fields: ReportField[],
    answers: ReportAnswers,
): { valid: boolean; errors: Record<string, string>; payload: ReportAnswers } {
    const errors: Record<string, string> = {};
    const payload: ReportAnswers = {};

    for (const field of fields) {
        const type = normalizeFieldType(field.type);
        const value: ReportAnswerValue | undefined = answers[field.id];

        if (type === "text" || type === "long_text") {
            const text = typeof value === "string" ? value : "";
            const limit = getFieldMaxLength(field);
            if (field.required && text.trim() === "") {
                errors[field.id] = `${field.label} is required.`;
            } else if (text.length > limit) {
                errors[field.id] = `${field.label} must be at most ${limit} characters.`;
            } else if (text !== "" || field.required) {
                payload[field.id] = text;
            }
        } else if (type === "number") {
            if (value === undefined || value === "") {
                if (field.required) errors[field.id] = `${field.label} is required.`;
            } else {
                const num = typeof value === "number" ? value : Number(value);
                if (!Number.isFinite(num)) {
                    errors[field.id] = `${field.label} must be a valid number.`;
                } else if (typeof field.min === "number" && num < field.min) {
                    errors[field.id] = `${field.label} must be at least ${field.min}.`;
                } else if (typeof field.max === "number" && num > field.max) {
                    errors[field.id] = `${field.label} must be at most ${field.max}.`;
                } else {
                    payload[field.id] = num;
                }
            }
        } else if (type === "yes_no") {
            payload[field.id] = Boolean(value);
        } else if (type === "choice") {
            const selected = typeof value === "string" ? value : "";
            if (field.required && !selected) {
                errors[field.id] = `${field.label} is required.`;
            } else if (selected) {
                payload[field.id] = selected;
            }
        } else if (type === "multi_choice") {
            const list = Array.isArray(value) ? (value as string[]) : [];
            if (field.required && list.length === 0) {
                errors[field.id] = `${field.label} requires at least one selection.`;
            } else if (list.length > 0 || field.required) {
                payload[field.id] = list;
            }
        } else if (type === "date") {
            const dateStr = typeof value === "string" ? value : "";
            if (field.required && !dateStr) {
                errors[field.id] = `${field.label} is required.`;
            } else if (dateStr && !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
                errors[field.id] = `${field.label} must be YYYY-MM-DD.`;
            } else if (dateStr) {
                payload[field.id] = dateStr;
            }
        } else if (type === "table") {
            const rows = Array.isArray(value)
                ? (value as Array<Record<string, string | number | undefined>>)
                : [];
            const maxRows = field.max_rows ?? 50;
            if (field.required && rows.length === 0) {
                errors[field.id] = `${field.label} requires at least one row.`;
            } else if (rows.length > maxRows) {
                errors[field.id] = `${field.label} allows at most ${maxRows} rows.`;
            } else {
                const cleanedRows = rows.map((row, index) => {
                    const cleanedRow: Record<string, string | number> = {};
                    for (const col of field.columns ?? []) {
                        const cell = row[col.id];
                        if (cell == null || (typeof cell === "string" && !cell.trim())) {
                            if (col.required) {
                                errors[field.id] ??= `${field.label}, row ${index + 1}: ${col.label} is required.`;
                            }
                            continue;
                        }
                        if (normalizeFieldType(col.type) === "number") {
                            const n = typeof cell === "number" ? cell : Number(cell);
                            if (Number.isFinite(n)) cleanedRow[col.id] = n;
                            else errors[field.id] ??= `${field.label}, row ${index + 1}: ${col.label} must be a valid number.`;
                        } else {
                            cleanedRow[col.id] = String(cell);
                        }
                    }
                    return cleanedRow;
                });
                if (cleanedRows.length > 0 || field.required) {
                    payload[field.id] = cleanedRows;
                }
            }
        }
    }

    return { valid: Object.keys(errors).length === 0, errors, payload };
}
