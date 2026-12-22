import type { ReportField, ReportFieldChoice, ReportFieldType, ReportTableColumn } from "./types";
import { makeUniqueFieldId, normalizeFieldType } from "./utils";

// Inputs keep empty or partially typed numbers as strings until the user
// adds the field. Only a validated ReportField goes into the template.
export function initialFieldDraft() {
    return {
        label: "",
        type: "text" as ReportFieldType,
        help: "",
        required: false,
        maxLength: "200",
        min: "",
        max: "",
        choices: "Good, Needs attention",
        columns: "Role, Count",
        maxRows: "5",
    };
}

export type FieldDraft = ReturnType<typeof initialFieldDraft>;

export function parseChoicesText(raw: string): ReportFieldChoice[] {
    const lines = raw
        .split(/\r?\n|,/)
        .map((line) => line.trim())
        .filter(Boolean);
    const usedIds = new Set<string>();
    return lines.map((label, index) => {
        const id = makeUniqueFieldId(label, usedIds, `opt_${index + 1}`);
        usedIds.add(id);
        return { id, label };
    });
}

export function buildReportField(
    draft: FieldDraft,
    fields: ReportField[],
): { field: ReportField } | { error: string } {
    const label = draft.label.trim();
    if (!label) {
        return { error: "Enter a field label." };
    }
    const existingIds = new Set(fields.map((field) => field.id));
    const id = makeUniqueFieldId(label, existingIds);
    const canonical = normalizeFieldType(draft.type);

    const nextField: ReportField = {
        id,
        type: canonical,
        label,
        ...(draft.help.trim() ? { help: draft.help.trim() } : {}),
        ...(draft.required ? { required: true } : {}),
    };

    if (canonical === "text" || canonical === "long_text") {
        const parsedMax = Number(draft.maxLength);
        const cap = canonical === "long_text" ? 2000 : 500;
        if (Number.isFinite(parsedMax) && parsedMax >= 1) {
            nextField.max_length = Math.min(Math.trunc(parsedMax), cap);
        }
    } else if (canonical === "number") {
        if (draft.min.trim() !== "" && Number.isFinite(Number(draft.min))) {
            nextField.min = Number(draft.min);
        }
        if (draft.max.trim() !== "" && Number.isFinite(Number(draft.max))) {
            nextField.max = Number(draft.max);
        }
        if (
            nextField.min !== undefined &&
            nextField.max !== undefined &&
            nextField.min > nextField.max
        ) {
            return { error: "Minimum value cannot exceed maximum value." };
        }
    } else if (canonical === "choice" || canonical === "multi_choice") {
        const choices = parseChoicesText(draft.choices);
        if (choices.length < 2) {
            return { error: "Choice fields require at least two options." };
        }
        nextField.choices = choices;
    } else if (canonical === "table") {
        const rawCols = draft.columns
            .split(/\r?\n|,/)
            .map((c) => c.trim())
            .filter(Boolean);
        if (rawCols.length === 0 || rawCols.length > 10) {
            return { error: "Tables require 1 to 10 columns." };
        }
        const colIds = new Set<string>();
        const columns: ReportTableColumn[] = rawCols.map((colLabel, idx) => {
            const colId = makeUniqueFieldId(colLabel, colIds, `col_${idx + 1}`);
            colIds.add(colId);
            return { id: colId, type: "text", label: colLabel };
        });
        nextField.columns = columns;
        const maxRows = Number(draft.maxRows);
        nextField.max_rows =
            Number.isFinite(maxRows) && maxRows >= 1 ? Math.min(Math.trunc(maxRows), 50) : 5;
    }

    return { field: nextField };
}
