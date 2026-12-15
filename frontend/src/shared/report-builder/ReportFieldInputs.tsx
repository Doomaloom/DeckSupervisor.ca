import { ActionButton, Select, Textarea, TextInput } from "../../general-components";
import type {
    ReportAnswers,
    ReportAnswerValue,
    ReportField,
    ReportTableRowValue,
} from "./types";
import {
    getFieldMaxLength,
    normalizeChoices,
    normalizeFieldType,
} from "./utils";

type ReportFieldInputsProps = {
    fields: ReportField[];
    answers: ReportAnswers;
    onChange?: (fieldId: string, value: ReportAnswerValue) => void;
    readOnly?: boolean;
    errors?: Record<string, string>;
    idPrefix?: string;
};

export function ReportFieldInputs({
    fields,
    answers,
    onChange,
    readOnly = false,
    errors = {},
    idPrefix = "report-field",
}: ReportFieldInputsProps) {
    const update = (fieldId: string, value: ReportAnswerValue) => {
        onChange?.(fieldId, value);
    };

    return (
        <div className="flex flex-col gap-4">
            {fields.map((field) => {
                const canonicalType = normalizeFieldType(field.type);
                const inputId = `${idPrefix}-${field.id}`;
                const error = errors[field.id];
                const rawValue = answers[field.id];

                if (canonicalType === "yes_no") {
                    const checked = Boolean(rawValue);
                    return (
                        <div key={field.id} className="flex flex-col gap-1">
                            <label
                                htmlFor={inputId}
                                className="inline-flex items-center gap-2 text-sm font-semibold text-secondary"
                            >
                                <input
                                    id={inputId}
                                    type="checkbox"
                                    className="h-4 w-4 rounded border-secondary/40"
                                    checked={checked}
                                    disabled={readOnly}
                                    onChange={(e) => update(field.id, e.target.checked)}
                                />
                                <span>
                                    {field.label}
                                    {field.required ? " *" : ""}
                                </span>
                            </label>
                            {field.help && (
                                <p className="text-xs text-secondary/70">{field.help}</p>
                            )}
                            {error && (
                                <p role="alert" className="text-xs font-semibold text-danger">
                                    {error}
                                </p>
                            )}
                        </div>
                    );
                }

                if (canonicalType === "multi_choice") {
                    const choices = normalizeChoices(field);
                    const selected = Array.isArray(rawValue) ? (rawValue as string[]) : [];
                    return (
                        <fieldset key={field.id} className="flex flex-col gap-2">
                            <legend className="text-sm font-semibold text-secondary">
                                {field.label}
                                {field.required ? " *" : ""}
                            </legend>
                            {field.help && (
                                <p className="text-xs text-secondary/70">{field.help}</p>
                            )}
                            <div className="flex flex-wrap gap-3">
                                {choices.map((choice) => {
                                    const checked = selected.includes(choice.id);
                                    return (
                                        <label
                                            key={choice.id}
                                            className="inline-flex items-center gap-2 text-sm text-secondary"
                                        >
                                            <input
                                                type="checkbox"
                                                className="h-4 w-4 rounded border-secondary/40"
                                                checked={checked}
                                                disabled={readOnly}
                                                onChange={(e) => {
                                                    const next = e.target.checked
                                                        ? [...selected, choice.id]
                                                        : selected.filter((id) => id !== choice.id);
                                                    update(field.id, next);
                                                }}
                                            />
                                            <span>{choice.label}</span>
                                        </label>
                                    );
                                })}
                            </div>
                            {error && (
                                <p role="alert" className="text-xs font-semibold text-danger">
                                    {error}
                                </p>
                            )}
                        </fieldset>
                    );
                }

                if (canonicalType === "table") {
                    const columns = field.columns ?? [];
                    const rows = Array.isArray(rawValue)
                        ? (rawValue as ReportTableRowValue[])
                        : [];
                    const maxRows = field.max_rows ?? 50;
                    return (
                        <div key={field.id} className="flex flex-col gap-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-sm font-semibold text-secondary">
                                    {field.label}
                                    {field.required ? " *" : ""}
                                </span>
                                {!readOnly && (
                                    <ActionButton
                                        size="sm"
                                        variant="outline"
                                        disabled={rows.length >= maxRows}
                                        onClick={() => update(field.id, [...rows, {}])}
                                    >
                                        Add Row
                                    </ActionButton>
                                )}
                            </div>
                            {field.help && (
                                <p className="text-xs text-secondary/70">{field.help}</p>
                            )}
                            {rows.length === 0 ? (
                                <p className="text-xs text-secondary/70">No rows recorded.</p>
                            ) : (
                                <div className="flex flex-col gap-2">
                                    {rows.map((row, rowIndex) => (
                                        <div
                                            key={rowIndex}
                                            className="grid grid-cols-1 gap-2 rounded-2xl border border-secondary/20 bg-bg p-3 md:grid-cols-[repeat(auto-fit,minmax(140px,1fr))]"
                                        >
                                            {columns.map((col) => {
                                                const colType = normalizeFieldType(col.type);
                                                const cellVal = row[col.id];
                                                const updateCell = (
                                                    nextVal: string | number | undefined,
                                                ) => {
                                                    const nextRows = rows.map((r, idx) =>
                                                        idx === rowIndex
                                                            ? { ...r, [col.id]: nextVal }
                                                            : r,
                                                    );
                                                    update(field.id, nextRows);
                                                };
                                                return (
                                                    <label
                                                        key={col.id}
                                                        className="flex flex-col gap-1 text-xs font-semibold text-secondary"
                                                    >
                                                        <span>{col.label}</span>
                                                        {colType === "choice" ? (
                                                            <Select
                                                                disabled={readOnly}
                                                                value={
                                                                    typeof cellVal === "string"
                                                                        ? cellVal
                                                                        : ""
                                                                }
                                                                onChange={(e) =>
                                                                    updateCell(e.target.value || undefined)
                                                                }
                                                            >
                                                                <option value="">Select…</option>
                                                                {normalizeChoices(col).map((ch) => (
                                                                    <option key={ch.id} value={ch.id}>
                                                                        {ch.label}
                                                                    </option>
                                                                ))}
                                                            </Select>
                                                        ) : colType === "number" ? (
                                                            <TextInput
                                                                type="number"
                                                                disabled={readOnly}
                                                                min={col.min}
                                                                max={col.max}
                                                                value={
                                                                    cellVal === undefined
                                                                        ? ""
                                                                        : String(cellVal)
                                                                }
                                                                onChange={(e) =>
                                                                    updateCell(
                                                                        e.target.value === ""
                                                                            ? undefined
                                                                            : Number(e.target.value),
                                                                    )
                                                                }
                                                            />
                                                        ) : (
                                                            <TextInput
                                                                disabled={readOnly}
                                                                maxLength={col.max_length ?? col.maxLength ?? 200}
                                                                value={
                                                                    typeof cellVal === "string"
                                                                        ? cellVal
                                                                        : ""
                                                                }
                                                                onChange={(e) =>
                                                                    updateCell(e.target.value)
                                                                }
                                                            />
                                                        )}
                                                    </label>
                                                );
                                            })}
                                            {!readOnly && (
                                                <div className="flex items-end">
                                                    <ActionButton
                                                        size="sm"
                                                        variant="ghost"
                                                        onClick={() =>
                                                            update(
                                                                field.id,
                                                                rows.filter((_, idx) => idx !== rowIndex),
                                                            )
                                                        }
                                                    >
                                                        Remove
                                                    </ActionButton>
                                                </div>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            )}
                            {error && (
                                <p role="alert" className="text-xs font-semibold text-danger">
                                    {error}
                                </p>
                            )}
                        </div>
                    );
                }

                return (
                    <div key={field.id} className="flex flex-col gap-1.5">
                        <label
                            htmlFor={inputId}
                            className="text-sm font-semibold text-secondary"
                        >
                            {field.label}
                            {field.required ? " *" : ""}
                        </label>
                        {field.help && (
                            <p className="text-xs text-secondary/70">{field.help}</p>
                        )}
                        {canonicalType === "long_text" ? (
                            <Textarea
                                id={inputId}
                                disabled={readOnly}
                                required={field.required}
                                maxLength={getFieldMaxLength(field)}
                                value={typeof rawValue === "string" ? rawValue : ""}
                                onChange={(e) => update(field.id, e.target.value)}
                            />
                        ) : canonicalType === "number" ? (
                            <TextInput
                                id={inputId}
                                type="number"
                                disabled={readOnly}
                                required={field.required}
                                min={field.min}
                                max={field.max}
                                value={
                                    typeof rawValue === "number"
                                        ? String(rawValue)
                                        : typeof rawValue === "string"
                                            ? rawValue
                                            : ""
                                }
                                onChange={(e) =>
                                    update(
                                        field.id,
                                        e.target.value === "" ? "" : Number(e.target.value),
                                    )
                                }
                            />
                        ) : canonicalType === "choice" ? (
                            <Select
                                id={inputId}
                                disabled={readOnly}
                                required={field.required}
                                value={typeof rawValue === "string" ? rawValue : ""}
                                onChange={(e) => update(field.id, e.target.value)}
                            >
                                <option value="">Select an option</option>
                                {normalizeChoices(field).map((choice) => (
                                    <option key={choice.id} value={choice.id}>
                                        {choice.label}
                                    </option>
                                ))}
                            </Select>
                        ) : canonicalType === "date" ? (
                            <TextInput
                                id={inputId}
                                type="date"
                                disabled={readOnly}
                                required={field.required}
                                value={typeof rawValue === "string" ? rawValue : ""}
                                onChange={(e) => update(field.id, e.target.value)}
                            />
                        ) : (
                            <TextInput
                                id={inputId}
                                type="text"
                                disabled={readOnly}
                                required={field.required}
                                maxLength={getFieldMaxLength(field)}
                                value={typeof rawValue === "string" ? rawValue : ""}
                                onChange={(e) => update(field.id, e.target.value)}
                            />
                        )}
                        {(canonicalType === "text" || canonicalType === "long_text") && (
                            <p className="text-xs text-secondary/60">
                                {typeof rawValue === "string" ? rawValue.length : 0}/
                                {getFieldMaxLength(field)}
                            </p>
                        )}
                        {error && (
                            <p role="alert" className="text-xs font-semibold text-danger">
                                {error}
                            </p>
                        )}
                    </div>
                );
            })}
        </div>
    );
}
