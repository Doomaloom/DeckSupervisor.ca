import type { useStaffSectionLogic } from "./StaffSection.logic";

type StaffInstructorCoversProps = {
    viewModel: ReturnType<typeof useStaffSectionLogic>;
};

function StaffInstructorCovers({ viewModel }: StaffInstructorCoversProps) {
    const {
        reportDraft,
        updateReportDraft,
        isReportInputDisabled,
        canEditSelectedReport,
        reportInstructorOptions,
    } = viewModel;
    return (
        <div className="mt-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-semibold text-secondary">
                    Instructor covers (optional)
                </p>
                {canEditSelectedReport
                    ? (
                        <button
                            type="button"
                            className="rounded-2xl bg-secondary px-3 py-1.5 text-xs font-semibold text-accent max-lg:min-h-11 max-lg:min-w-11 transition hover:bg-accent hover:text-secondary"
                            onClick={() =>
                                updateReportDraft((current) => ({
                                    ...current,
                                    staff: {
                                        ...current.staff,
                                        instructorCovers: [
                                            ...current.staff
                                                .instructorCovers,
                                            {
                                                instructor:
                                                    reportInstructorOptions[
                                                    0
                                                    ] ?? "",
                                                coveredBy: "",
                                                details: "",
                                            },
                                        ],
                                    },
                                }))}
                            disabled={isReportInputDisabled}
                        >
                            Add Cover
                        </button>
                    )
                    : null}
            </div>
            {reportDraft.staff.instructorCovers.length === 0
                ? (
                    <p className="text-sm text-secondary/70">
                        No instructor covers added.
                    </p>
                )
                : (
                    reportDraft.staff.instructorCovers.map((
                        entry,
                        index,
                    ) => (
                        <div
                            key={`cover-${index}`}
                            className="flex flex-col gap-3 rounded-2xl border border-secondary/20 bg-accent p-3"
                        >
                            <div className="flex flex-col gap-3 md:flex-row md:items-start">
                                <select
                                    className="rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-sm text-secondary max-lg:min-w-0 max-lg:text-base md:w-64"
                                    value={entry.instructor}
                                    onChange={(event) =>
                                        updateReportDraft((current) => ({
                                            ...current,
                                            staff: {
                                                ...current.staff,
                                                instructorCovers: current
                                                    .staff.instructorCovers
                                                    .map((
                                                        row,
                                                        rowIndex,
                                                    ) => rowIndex === index
                                                            ? {
                                                                ...row,
                                                                instructor:
                                                                    event.target
                                                                        .value,
                                                            }
                                                            : row
                                                    ),
                                            },
                                        }))}
                                    disabled={isReportInputDisabled ||
                                        reportInstructorOptions.length ===
                                        0}
                                >
                                    {reportInstructorOptions.length === 0
                                        ? (
                                            <option value="">
                                                No instructors available
                                            </option>
                                        )
                                        : null}
                                    {reportInstructorOptions.map((name) => (
                                        <option
                                            key={`cover-option-${name}`}
                                            value={name}
                                        >
                                            {name}
                                        </option>
                                    ))}
                                </select>
                                <input
                                    className="rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-sm text-secondary max-lg:min-w-0 max-lg:text-base md:flex-1"
                                    type="text"
                                    placeholder="Instructor covering shift"
                                    value={entry.coveredBy}
                                    onChange={(event) =>
                                        updateReportDraft((current) => ({
                                            ...current,
                                            staff: {
                                                ...current.staff,
                                                instructorCovers: current
                                                    .staff.instructorCovers
                                                    .map((
                                                        row,
                                                        rowIndex,
                                                    ) => rowIndex === index
                                                            ? {
                                                                ...row,
                                                                coveredBy:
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
                                            className="w-fit rounded-2xl bg-danger px-3 py-2 text-xs font-semibold text-accent max-lg:min-h-11 max-lg:min-w-11 transition hover:bg-dangerHover"
                                            onClick={() =>
                                                updateReportDraft((
                                                    current,
                                                ) => ({
                                                    ...current,
                                                    staff: {
                                                        ...current.staff,
                                                        instructorCovers:
                                                            current.staff
                                                                .instructorCovers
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
                            <textarea
                                className="min-h-[90px] rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-sm text-secondary max-lg:min-w-0 max-lg:text-base"
                                placeholder="Coverage details"
                                value={entry.details}
                                onChange={(event) =>
                                    updateReportDraft((current) => ({
                                        ...current,
                                        staff: {
                                            ...current.staff,
                                            instructorCovers: current.staff
                                                .instructorCovers.map((
                                                    row,
                                                    rowIndex,
                                                ) => rowIndex === index
                                                        ? {
                                                            ...row,
                                                            details:
                                                                event.target
                                                                    .value,
                                                        }
                                                        : row
                                                ),
                                        },
                                    }))}
                                disabled={isReportInputDisabled}
                            />
                        </div>
                    ))
                )}
        </div>
    );
}

export default StaffInstructorCovers;
