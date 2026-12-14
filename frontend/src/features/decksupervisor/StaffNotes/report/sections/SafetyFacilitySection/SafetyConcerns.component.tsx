import { SAFETY_CONCERN_TYPES } from "../../../constants";
import { normalizeSafetyConcernType } from "../../../utils/reportData";
import type { ReportSectionProps } from "../../types";

function SafetyConcerns({
    reportDraft,
    updateReportDraft,
    canEditSelectedReport,
    isReportInputDisabled,
}: ReportSectionProps) {
    return (
        <div className="mt-3 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-semibold text-secondary">
                    Safety concerns (optional)
                </p>
                {canEditSelectedReport
                    ? (
                        <button
                            type="button"
                            className="rounded-2xl bg-secondary px-3 py-1.5 text-xs font-semibold text-accent max-lg:min-h-11 max-lg:min-w-11 transition hover:bg-accent hover:text-secondary"
                            onClick={() =>
                                updateReportDraft((current) => ({
                                    ...current,
                                    safetyFacility: {
                                        ...current.safetyFacility,
                                        safetyConcerns: [
                                            ...current.safetyFacility
                                                .safetyConcerns,
                                            {
                                                concernType: "supervision",
                                                description: "",
                                            },
                                        ],
                                    },
                                }))}
                            disabled={isReportInputDisabled}
                        >
                            Add Safety Concern
                        </button>
                    )
                    : null}
            </div>
            {reportDraft.safetyFacility.safetyConcerns.length === 0
                ? (
                    <p className="text-sm text-secondary/70">
                        No safety concerns added.
                    </p>
                )
                : (
                    reportDraft.safetyFacility.safetyConcerns.map((
                        entry,
                        index,
                    ) => (
                        <div
                            key={`safety-${index}`}
                            className="grid gap-3 rounded-2xl border border-secondary/20 bg-accent p-3 md:grid-cols-[200px_1fr_auto] max-md:grid-cols-1"
                        >
                            <select
                                className="rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-sm text-secondary max-lg:min-w-0 max-lg:text-base"
                                value={entry.concernType}
                                onChange={(event) =>
                                    updateReportDraft((current) => ({
                                        ...current,
                                        safetyFacility: {
                                            ...current.safetyFacility,
                                            safetyConcerns: current
                                                .safetyFacility
                                                .safetyConcerns
                                                .map((row, rowIndex) =>
                                                    rowIndex === index
                                                        ? {
                                                            ...row,
                                                            concernType:
                                                                normalizeSafetyConcernType(
                                                                    event
                                                                        .target
                                                                        .value,
                                                                ),
                                                        }
                                                        : row
                                                ),
                                        },
                                    }))}
                                disabled={isReportInputDisabled}
                            >
                                {SAFETY_CONCERN_TYPES.map((option) => (
                                    <option
                                        key={`safety-option-${option}`}
                                        value={option}
                                    >
                                        {option}
                                    </option>
                                ))}
                            </select>
                            <textarea
                                className="min-h-[80px] rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-sm text-secondary max-lg:min-w-0 max-lg:text-base"
                                placeholder="Brief description"
                                value={entry.description}
                                onChange={(event) =>
                                    updateReportDraft((current) => ({
                                        ...current,
                                        safetyFacility: {
                                            ...current.safetyFacility,
                                            safetyConcerns: current
                                                .safetyFacility
                                                .safetyConcerns
                                                .map((row, rowIndex) =>
                                                    rowIndex === index
                                                        ? {
                                                            ...row,
                                                            description:
                                                                event.target
                                                                    .value,
                                                        }
                                                        : row
                                                ),
                                        },
                                    }))}
                                disabled={isReportInputDisabled}
                            />
                            {canEditSelectedReport
                                ? (
                                    <button
                                        type="button"
                                        className="rounded-2xl bg-danger px-3 py-2 text-xs font-semibold text-accent max-lg:min-h-11 max-lg:min-w-11 transition hover:bg-dangerHover"
                                        onClick={() =>
                                            updateReportDraft((
                                                current,
                                            ) => ({
                                                ...current,
                                                safetyFacility: {
                                                    ...current
                                                        .safetyFacility,
                                                    safetyConcerns: current
                                                        .safetyFacility
                                                        .safetyConcerns
                                                        .filter(
                                                            (
                                                                _row,
                                                                rowIndex,
                                                            ) => rowIndex !==
                                                                index,
                                                        ),
                                                },
                                            }))}
                                        disabled={isReportInputDisabled}
                                    >
                                        Remove
                                    </button>
                                )
                                : null}
                        </div>
                    ))
                )}
        </div>
    );
}

export default SafetyConcerns;
