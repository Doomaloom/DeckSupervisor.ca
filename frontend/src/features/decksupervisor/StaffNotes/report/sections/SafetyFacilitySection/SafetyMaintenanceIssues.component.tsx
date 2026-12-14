import type { ReportSectionProps } from "../../types";

function SafetyMaintenanceIssues({
    reportDraft,
    updateReportDraft,
    canEditSelectedReport,
    isReportInputDisabled,
}: ReportSectionProps) {
    return (
        <div className="mt-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-semibold text-secondary">
                    Recurring equipment / maintenance issues (optional)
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
                                        maintenanceIssues: [
                                            ...current.safetyFacility
                                                .maintenanceIssues,
                                            { item: "", description: "" },
                                        ],
                                    },
                                }))}
                            disabled={isReportInputDisabled}
                        >
                            Add Issue
                        </button>
                    )
                    : null}
            </div>
            {reportDraft.safetyFacility.maintenanceIssues.length === 0
                ? (
                    <p className="text-sm text-secondary/70">
                        No maintenance issues added.
                    </p>
                )
                : (
                    reportDraft.safetyFacility.maintenanceIssues.map((
                        entry,
                        index,
                    ) => (
                        <div
                            key={`maintenance-${index}`}
                            className="grid gap-3 rounded-2xl border border-secondary/20 bg-accent p-3 md:grid-cols-[1fr_2fr_auto] max-md:grid-cols-1"
                        >
                            <input
                                className="rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-sm text-secondary max-lg:min-w-0 max-lg:text-base"
                                type="text"
                                placeholder="Equipment / maintenance issue"
                                value={entry.item}
                                onChange={(event) =>
                                    updateReportDraft((current) => ({
                                        ...current,
                                        safetyFacility: {
                                            ...current.safetyFacility,
                                            maintenanceIssues: current
                                                .safetyFacility
                                                .maintenanceIssues.map((
                                                    row,
                                                    rowIndex,
                                                ) => rowIndex === index
                                                        ? {
                                                            ...row,
                                                            item: event.target
                                                                .value,
                                                        }
                                                        : row
                                                ),
                                        },
                                    }))}
                                disabled={isReportInputDisabled}
                            />
                            <textarea
                                className="min-h-[80px] rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-sm text-secondary max-lg:min-w-0 max-lg:text-base"
                                placeholder="Brief description"
                                value={entry.description}
                                onChange={(event) =>
                                    updateReportDraft((current) => ({
                                        ...current,
                                        safetyFacility: {
                                            ...current.safetyFacility,
                                            maintenanceIssues: current
                                                .safetyFacility
                                                .maintenanceIssues.map((
                                                    row,
                                                    rowIndex,
                                                ) => rowIndex === index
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
                                                    maintenanceIssues:
                                                        current
                                                            .safetyFacility
                                                            .maintenanceIssues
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

export default SafetyMaintenanceIssues;
