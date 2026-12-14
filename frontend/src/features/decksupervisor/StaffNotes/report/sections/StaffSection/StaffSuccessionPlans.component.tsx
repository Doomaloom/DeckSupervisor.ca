import type { useStaffSectionLogic } from "./StaffSection.logic";

type StaffSuccessionPlansProps = {
    viewModel: ReturnType<typeof useStaffSectionLogic>;
};

function StaffSuccessionPlans({ viewModel }: StaffSuccessionPlansProps) {
    const {
        updateReportDraft,
        isReportInputDisabled,
        successionInstructorOptions,
        successionPlanByInstructor,
        selectedSuccessionRows,
    } = viewModel;
    return (
        <div className="mt-4 flex flex-col gap-3">
            <p className="text-sm font-semibold text-secondary">
                Succession plans (certifications, supervisor path, etc.)
            </p>
            <div className="rounded-2xl border border-secondary/20 bg-accent p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-secondary/70">
                    Include Instructors
                </p>
                {successionInstructorOptions.length === 0
                    ? (
                        <p className="mt-2 text-sm text-secondary/70">
                            No instructors found for this session.
                        </p>
                    )
                    : (
                        <div className="mt-2 grid gap-2 md:grid-cols-2">
                            {successionInstructorOptions.map(
                                (instructor) => {
                                    const isSelected =
                                        successionPlanByInstructor.has(
                                            instructor,
                                        );
                                    return (
                                        <label
                                            key={`succession-select-${instructor}`}
                                            className="flex items-center gap-2 text-sm max-lg:min-h-11"
                                        >
                                            <input
                                                type="checkbox"
                                                className="max-lg:h-5 max-lg:w-5 max-lg:shrink-0"
                                                checked={isSelected}
                                                onChange={(event) =>
                                                    updateReportDraft((
                                                        current,
                                                    ) => ({
                                                        ...current,
                                                        staff: {
                                                            ...current
                                                                .staff,
                                                            successionPlans:
                                                                event.target
                                                                    .checked
                                                                    ? current
                                                                        .staff
                                                                        .successionPlans
                                                                        .some(
                                                                            (
                                                                                row,
                                                                            ) => row
                                                                                .instructor ===
                                                                                instructor,
                                                                        )
                                                                        ? current
                                                                            .staff
                                                                            .successionPlans
                                                                        : [
                                                                            ...current
                                                                                .staff
                                                                                .successionPlans,
                                                                            {
                                                                                instructor,
                                                                                text:
                                                                                    "",
                                                                            },
                                                                        ]
                                                                    : current
                                                                        .staff
                                                                        .successionPlans
                                                                        .filter(
                                                                            (
                                                                                row,
                                                                            ) => row
                                                                                .instructor !==
                                                                                instructor,
                                                                        ),
                                                        },
                                                    }))}
                                                disabled={isReportInputDisabled}
                                            />
                                            <span className="text-secondary">
                                                {instructor}
                                            </span>
                                        </label>
                                    );
                                },
                            )}
                        </div>
                    )}
            </div>

            {selectedSuccessionRows.length === 0
                ? (
                    <p className="text-sm text-secondary/70">
                        No instructors selected for succession plans.
                    </p>
                )
                : (
                    selectedSuccessionRows.map((entry) => (
                        <label
                            key={`succession-plan-${entry.instructor}`}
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
                                            successionPlans: current.staff
                                                .successionPlans.map(
                                                    (row) =>
                                                        row.instructor ===
                                                            entry
                                                                .instructor
                                                            ? {
                                                                ...row,
                                                                text: event
                                                                    .target
                                                                    .value,
                                                            }
                                                            : row,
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

export default StaffSuccessionPlans;
