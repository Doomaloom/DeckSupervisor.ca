import { inputClass, touchInputClass, touchSelectClass } from "../../../../shared/components/formStyles";
import { fullTimeRequestReasonOptions } from "../fullTimePlanning";
import type { FullTimeRequestEntry, FullTimeRequestReason } from "../types";
import type { FullTimeRequestListPanelProps } from "./FullTimeRequestListPanel.logic";

type FieldsProps = {
    value: FullTimeRequestListPanelProps["draft"];
    onChange: FullTimeRequestListPanelProps["onDraftChange"];
};

// Drafts and saved requests use the same four editable contact fields.
export function RequestFields({ value, onChange }: FieldsProps) {
    return (
        <>
            {(
                [
                    ["firstName", "First name"],
                    ["lastName", "Last name"],
                    ["phone", "Phone number"],
                    ["instructor", "Requested instructor"],
                ] as const
            ).map(([field, placeholder]) => (
                <input
                    key={field}
                    className={touchInputClass}
                    type="text"
                    placeholder={placeholder}
                    value={value[field]}
                    onChange={(event) => onChange(field, event.target.value)}
                />
            ))}
        </>
    );
}

type EntryProps = Pick<
    FullTimeRequestListPanelProps,
    "onEntryChange" | "onReattemptEntry" | "onDeleteRequest"
> & {
    entry: FullTimeRequestEntry;
};

export function TrackedRequest({ entry, onEntryChange, onReattemptEntry, onDeleteRequest }: EntryProps) {
    return (
        <article className="rounded-2xl border border-secondary/20 bg-bg p-4">
            <div className="grid gap-3 md:grid-cols-4">
                <RequestFields
                    value={entry}
                    onChange={(field, value) => onEntryChange(entry.id, field, value)}
                />
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-2 text-sm font-semibold text-secondary">
                    <input
                        type="checkbox"
                        checked={entry.accommodated}
                        onChange={(event) => onEntryChange(entry.id, "accommodated", event.target.checked)}
                    />
                    Accommodated
                </label>

                {!entry.accommodated ? (
                    <select
                        className={touchSelectClass}
                        value={entry.reason}
                        onChange={(event) =>
                            onEntryChange(entry.id, "reason", event.target.value as FullTimeRequestReason)
                        }
                    >
                        <option value="">Select reason</option>
                        {fullTimeRequestReasonOptions.map((option) => (
                            <option key={option.value} value={option.value}>
                                {option.label}
                            </option>
                        ))}
                    </select>
                ) : null}

                <button
                    type="button"
                    className="rounded-2xl border border-secondary/30 bg-accent/60 px-3 py-2 text-xs font-semibold text-secondary transition hover:bg-accent max-lg:min-h-11"
                    onClick={() => onReattemptEntry(entry.id)}
                >
                    Reattempt Assignment
                </button>

                <button
                    type="button"
                    className="rounded-2xl border border-danger/30 bg-danger/10 px-3 py-2 text-xs font-semibold text-danger transition hover:bg-danger/20 max-lg:min-h-11"
                    onClick={() => onDeleteRequest(entry.id)}
                >
                    Delete
                </button>
            </div>

            {!entry.accommodated && entry.reason === "other" ? (
                <textarea
                    className={`${inputClass} mt-4 min-h-24 max-lg:text-base`}
                    placeholder="Add a note"
                    value={entry.reasonNote}
                    onChange={(event) => onEntryChange(entry.id, "reasonNote", event.target.value)}
                />
            ) : null}

            {entry.matchedCode ? (
                <div className="mt-4 rounded-2xl border border-secondary/15 bg-accent/60 px-4 py-3 text-sm text-secondary/80">
                    <p>
                        Matched by <span className="font-semibold">{entry.matchedBy || "auto-assign"}</span>{" "}
                        to{" "}
                        <span className="font-semibold">{entry.matchedServiceName || entry.matchedCode}</span>
                        {entry.matchedDay ? ` • ${entry.matchedDay}` : ""}
                        {entry.matchedTime ? ` • ${entry.matchedTime}` : ""}
                    </p>
                    <p className="mt-1">
                        Requests for this class/instructor:{" "}
                        <span className="font-semibold">{entry.matchedRequestCount}</span>
                    </p>
                    {entry.requiresManualReview ? (
                        <p className="mt-1 font-semibold text-danger">
                            Manual review:{" "}
                            {entry.manualReviewNote || "This match should be reviewed manually."}
                        </p>
                    ) : null}
                </div>
            ) : null}
        </article>
    );
}
