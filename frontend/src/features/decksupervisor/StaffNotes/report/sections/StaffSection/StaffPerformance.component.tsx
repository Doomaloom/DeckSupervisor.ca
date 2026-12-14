import type { useStaffSectionLogic } from "./StaffSection.logic";

type StaffPerformanceProps = {
    viewModel: ReturnType<typeof useStaffSectionLogic>;
};

function StaffPerformance({ viewModel }: StaffPerformanceProps) {
    const {
        reportDraft,
        updateReportDraft,
        isReportInputDisabled,
    } = viewModel;
    return (
        <div className="flex flex-col gap-3">
            <p className="text-sm font-semibold text-secondary">
                Performance (per instructor)
            </p>
            {reportDraft.staff.performance.length === 0
                ? (
                    <p className="text-sm text-secondary/70">
                        No instructors found for this session.
                    </p>
                )
                : (
                    reportDraft.staff.performance.map((
                        entry,
                        index,
                    ) => (
                        <label
                            key={`${entry.instructor}-performance-${index}`}
                            className="flex flex-col gap-2"
                        >
                            <span className="text-sm font-semibold text-secondary">
                                {entry.instructor}
                            </span>
                            <textarea
                                className="min-h-[90px] rounded-2xl border-2 border-secondary bg-accent px-3 py-2 text-sm text-secondary max-lg:min-w-0 max-lg:text-base"
                                value={entry.text}
                                onChange={(event) =>
                                    updateReportDraft((current) => ({
                                        ...current,
                                        staff: {
                                            ...current.staff,
                                            performance: current.staff
                                                .performance.map((
                                                    row,
                                                    rowIndex,
                                                ) => rowIndex === index
                                                        ? {
                                                            ...row,
                                                            text:
                                                                event.target
                                                                    .value,
                                                        }
                                                        : row
                                                ),
                                        },
                                    }))}
                                disabled={isReportInputDisabled}
                            />
                        </label>
                    ))
                )}
        </div>
    );
}

export default StaffPerformance;
