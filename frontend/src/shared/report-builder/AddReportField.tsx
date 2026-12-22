import type { FormEvent } from "react";
import { ActionButton, Select, TextInput } from "../../general-components";
import type { ReportFieldType } from "./types";
import { normalizeFieldType } from "./utils";
import type { FieldDraft } from "./reportFieldDraft";

const BUILDER_FIELD_TYPES: Array<{ value: ReportFieldType; label: string }> = [
    { value: "text", label: "Short text" },
    { value: "long_text", label: "Long text (textarea)" },
    { value: "number", label: "Number" },
    { value: "yes_no", label: "Yes / No (checkbox)" },
    { value: "choice", label: "Single choice (select)" },
    { value: "multi_choice", label: "Multi-choice" },
    { value: "date", label: "Date" },
    { value: "table", label: "Table" },
];

type Props = {
    draft: FieldDraft;
    onChange: (draft: FieldDraft) => void;
    onSubmit: (event: FormEvent) => void;
};

export function AddReportField({ draft, onChange, onSubmit }: Props) {
    const type = normalizeFieldType(draft.type);
    const update = (patch: Partial<FieldDraft>) => onChange({ ...draft, ...patch });

    return (
        <form
            onSubmit={onSubmit}
            className="flex flex-col gap-3 rounded-2xl border border-dashed border-secondary/30 p-3"
        >
            <p className="text-xs font-semibold uppercase tracking-wide text-secondary">
                Add Field
            </p>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <label className="flex flex-col gap-1 text-xs font-semibold text-secondary">
                    Field Label
                    <TextInput
                        value={draft.label}
                        maxLength={200}
                        placeholder="e.g. Session highlights"
                        onChange={(e) => update({ label: e.target.value })}
                    />
                </label>
                <label className="flex flex-col gap-1 text-xs font-semibold text-secondary">
                    Field Type
                    <Select
                        value={draft.type}
                        onChange={(e) => {
                            const nextType = e.target.value as ReportFieldType;
                            update({
                                type: nextType,
                                maxLength: normalizeFieldType(nextType) === "long_text" ? "2000" : "200",
                            });
                        }}
                    >
                        {BUILDER_FIELD_TYPES.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                                {opt.label}
                            </option>
                        ))}
                    </Select>
                </label>
                <label className="flex flex-col gap-1 text-xs font-semibold text-secondary">
                    Help Text (optional)
                    <TextInput
                        value={draft.help}
                        maxLength={500}
                        onChange={(e) => update({ help: e.target.value })}
                    />
                </label>
            </div>

            <div className="flex flex-wrap items-end gap-3">
                {(type === "text" || type === "long_text") && (
                    <label className="flex flex-col gap-1 text-xs font-semibold text-secondary">
                        Max Length
                        <TextInput
                            type="number"
                            min={1}
                            max={type === "long_text" ? 2000 : 500}
                            value={draft.maxLength}
                            onChange={(e) => update({ maxLength: e.target.value })}
                        />
                    </label>
                )}

                {type === "number" && (
                    <>
                        <label className="flex flex-col gap-1 text-xs font-semibold text-secondary">
                            Min
                            <TextInput
                                type="number"
                                value={draft.min}
                                onChange={(e) => update({ min: e.target.value })}
                            />
                        </label>
                        <label className="flex flex-col gap-1 text-xs font-semibold text-secondary">
                            Max
                            <TextInput
                                type="number"
                                value={draft.max}
                                onChange={(e) => update({ max: e.target.value })}
                            />
                        </label>
                    </>
                )}

                {(type === "choice" || type === "multi_choice") && (
                    <label className="flex flex-1 flex-col gap-1 text-xs font-semibold text-secondary">
                        Choices (comma-separated, min 2)
                        <TextInput
                            value={draft.choices}
                            onChange={(e) => update({ choices: e.target.value })}
                        />
                    </label>
                )}

                {type === "table" && (
                    <>
                        <label className="flex flex-1 flex-col gap-1 text-xs font-semibold text-secondary">
                            Columns (comma-separated)
                            <TextInput
                                value={draft.columns}
                                onChange={(e) => update({ columns: e.target.value })}
                            />
                        </label>
                        <label className="flex flex-col gap-1 text-xs font-semibold text-secondary">
                            Max Rows
                            <TextInput
                                type="number"
                                min={1}
                                max={50}
                                value={draft.maxRows}
                                onChange={(e) => update({ maxRows: e.target.value })}
                            />
                        </label>
                    </>
                )}

                <label className="inline-flex items-center gap-2 text-xs font-semibold text-secondary">
                    <input
                        type="checkbox"
                        checked={draft.required}
                        onChange={(e) => update({ required: e.target.checked })}
                    />
                    Required
                </label>

                <ActionButton type="submit" size="sm" variant="secondary">
                    Add Field
                </ActionButton>
            </div>
        </form>
    );
}
