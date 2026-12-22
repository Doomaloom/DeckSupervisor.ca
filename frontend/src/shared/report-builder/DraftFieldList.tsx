import { useState } from "react";
import { ActionButton, EmptyState, TextInput } from "../../general-components";
import type { ReportField, ReportFieldChoice } from "./types";
import { normalizeChoices, normalizeFieldType } from "./utils";
import { parseChoicesText } from "./reportFieldDraft";

function formatChoicesText(field: ReportField): string {
    return normalizeChoices(field)
        .map((choice) => choice.label)
        .join(", ");
}

function ChoiceEditor({ field, onChange }: {
    field: ReportField;
    onChange: (choices: ReportFieldChoice[]) => void;
}) {
    // Keep separators and unfinished labels while typing. The draft always has parsed choices.
    const [raw, setRaw] = useState<string>();
    return (
        <TextInput
            value={raw ?? formatChoicesText(field)}
            onChange={(event) => {
                setRaw(event.target.value);
                onChange(parseChoicesText(event.target.value));
            }}
            onBlur={() => setRaw(undefined)}
        />
    );
}

type Props = {
    draftFields: ReportField[];
    updateFieldAt: (index: number, patch: Partial<ReportField>) => void;
    moveField: (index: number, delta: -1 | 1) => void;
    removeField: (index: number) => void;
};

export function DraftFieldList({ draftFields, updateFieldAt, moveField, removeField }: Props) {
    if (draftFields.length === 0) {
        return <EmptyState>No fields in this draft yet. Add at least one field below before publishing.</EmptyState>;
    }

    return (
        <div className="flex flex-col gap-3">
            {draftFields.map((field, index) => {
                const canonical = normalizeFieldType(field.type);
                return (
                    <div
                        key={field.id}
                        className="flex flex-col gap-2 rounded-2xl border border-secondary/20 bg-accent p-3"
                    >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold uppercase tracking-wide text-secondary/70">
                                #{index + 1} · {field.id} · {canonical}
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                                <ActionButton
                                    size="sm"
                                    variant="outline"
                                    aria-label={`Move field ${field.label} up`}
                                    disabled={index === 0}
                                    onClick={() => moveField(index, -1)}
                                >
                                    Up
                                </ActionButton>
                                <ActionButton
                                    size="sm"
                                    variant="outline"
                                    aria-label={`Move field ${field.label} down`}
                                    disabled={index === draftFields.length - 1}
                                    onClick={() => moveField(index, 1)}
                                >
                                    Down
                                </ActionButton>
                                <ActionButton
                                    size="sm"
                                    variant="danger"
                                    aria-label={`Remove field ${field.label}`}
                                    onClick={() => removeField(index)}
                                >
                                    Remove
                                </ActionButton>
                            </div>
                        </div>
                        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                            <label className="flex flex-col gap-1 text-xs font-semibold text-secondary">
                                Label
                                <TextInput
                                    value={field.label}
                                    maxLength={200}
                                    onChange={(e) => updateFieldAt(index, { label: e.target.value })}
                                />
                            </label>
                            <label className="flex flex-col gap-1 text-xs font-semibold text-secondary">
                                Help text
                                <TextInput
                                    value={field.help ?? ""}
                                    maxLength={500}
                                    onChange={(e) => updateFieldAt(index, { help: e.target.value })}
                                />
                            </label>
                        </div>
                        <div className="flex flex-wrap items-center gap-4">
                            <label className="inline-flex items-center gap-2 text-xs font-semibold text-secondary">
                                <input
                                    type="checkbox"
                                    checked={Boolean(field.required)}
                                    onChange={(e) => updateFieldAt(index, { required: e.target.checked })}
                                />
                                Required
                            </label>
                            {(canonical === "choice" ||
                                canonical === "multi_choice") && (
                                <label className="flex flex-1 flex-col gap-1 text-xs font-semibold text-secondary">
                                    Choices (comma-separated)
                                    <ChoiceEditor
                                        field={field}
                                        onChange={(choices) => updateFieldAt(index, { choices })}
                                    />
                                </label>
                            )}
                        </div>
                    </div>
                );
            })}
        </div>
    );
}
