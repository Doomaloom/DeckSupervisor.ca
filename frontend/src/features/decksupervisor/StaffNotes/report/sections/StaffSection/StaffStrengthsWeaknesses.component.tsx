import { parseStrengthWeakness, sanitizeStrengthWeaknessItem } from "../../../utils/reportData";
import type { useStaffSectionLogic } from "./StaffSection.logic";

type StaffStrengthsWeaknessesProps = {
    viewModel: ReturnType<typeof useStaffSectionLogic>;
};

function StaffStrengthsWeaknesses({ viewModel }: StaffStrengthsWeaknessesProps) {
    const {
        reportDraft,
        isReportInputDisabled,
        canEditSelectedReport,
        updateStrengthWeakness,
    } = viewModel;
    return (
        <div className="flex flex-col gap-3">
            <p className="text-sm font-semibold text-secondary">
                Strengths / Weaknesses (per instructor)
            </p>
            <p className="text-xs text-secondary/70">
                Use bullets. The `|` character is not allowed.
            </p>
            {reportDraft.staff.strengthWeakness.length === 0
                ? (
                    <p className="text-sm text-secondary/70">
                        No instructors found for this session.
                    </p>
                )
                : (
                    reportDraft.staff.strengthWeakness.map(
                        (entry, index) => {
                            const parsed = parseStrengthWeakness(
                                entry.text,
                            );

                            return (
                                <div
                                    key={`${entry.instructor}-strength-${index}`}
                                    className="flex flex-col gap-2"
                                >
                                    <span className="text-sm font-semibold text-secondary">
                                        {entry.instructor}
                                    </span>
                                    <div className="grid gap-3 rounded-2xl border border-secondary/20 bg-accent p-3 md:grid-cols-2 max-md:grid-cols-1">
                                        <div className="flex flex-col gap-2">
                                            <div className="flex items-center justify-between gap-2">
                                                <p className="text-xs font-semibold uppercase tracking-wide text-secondary/70">
                                                    Strengths
                                                </p>
                                                {canEditSelectedReport
                                                    ? (
                                                        <button
                                                            type="button"
                                                            className="rounded-2xl bg-secondary px-2 py-1 text-[11px] font-semibold text-accent max-lg:min-h-11 max-lg:min-w-11 transition hover:bg-accent hover:text-secondary"
                                                            onClick={() =>
                                                                updateStrengthWeakness(
                                                                    index,
                                                                    (
                                                                        current,
                                                                    ) => ({
                                                                        strengths:
                                                                            [
                                                                                ...current
                                                                                    .strengths,
                                                                                "",
                                                                            ],
                                                                        weaknesses:
                                                                            current
                                                                                .weaknesses,
                                                                    }),
                                                                )}
                                                            disabled={isReportInputDisabled}
                                                        >
                                                            Add
                                                        </button>
                                                    )
                                                    : null}
                                            </div>

                                            {parsed.strengths.length ===
                                                0
                                                ? (
                                                    <p className="text-xs text-secondary/60">
                                                        No strengths
                                                        added.
                                                    </p>
                                                )
                                                : (
                                                    parsed.strengths
                                                        .map((
                                                            item,
                                                            itemIndex,
                                                        ) => (
                                                            <div
                                                                key={`${entry.instructor}-strength-item-${itemIndex}`}
                                                                className="flex items-center gap-2"
                                                            >
                                                                <span className="text-sm text-secondary/70">
                                                                    -
                                                                </span>
                                                                <input
                                                                    className="flex-1 rounded-xl border border-secondary/30 bg-bg px-2 py-1 text-sm text-secondary max-lg:min-w-0 max-lg:text-base"
                                                                    type="text"
                                                                    value={item}
                                                                    onChange={(
                                                                        event,
                                                                    ) => updateStrengthWeakness(
                                                                        index,
                                                                        (
                                                                            current,
                                                                        ) => ({
                                                                            strengths:
                                                                                current
                                                                                    .strengths
                                                                                    .map(
                                                                                        (
                                                                                            row,
                                                                                            rowIndex,
                                                                                        ) => rowIndex ===
                                                                                            itemIndex
                                                                                                ? sanitizeStrengthWeaknessItem(
                                                                                                    event
                                                                                                        .target
                                                                                                        .value,
                                                                                                )
                                                                                                : row,
                                                                                    ),
                                                                            weaknesses:
                                                                                current
                                                                                    .weaknesses,
                                                                        }),
                                                                    )}
                                                                    disabled={isReportInputDisabled}
                                                                />
                                                                {canEditSelectedReport
                                                                    ? (
                                                                        <button
                                                                            type="button"
                                                                            className="text-xs font-semibold text-secondary/70 transition hover:text-secondary max-lg:inline-flex max-lg:min-h-11 max-lg:min-w-11 max-lg:items-center max-lg:justify-center"
                                                                            onClick={() =>
                                                                                updateStrengthWeakness(
                                                                                    index,
                                                                                    (
                                                                                        current,
                                                                                    ) => ({
                                                                                        strengths:
                                                                                            current
                                                                                                .strengths
                                                                                                .filter(
                                                                                                    (
                                                                                                        _row,
                                                                                                        rowIndex,
                                                                                                    ) => rowIndex !==
                                                                                                        itemIndex,
                                                                                                ),
                                                                                        weaknesses:
                                                                                            current
                                                                                                .weaknesses,
                                                                                    }),
                                                                                )}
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

                                        <div className="flex flex-col gap-2">
                                            <div className="flex items-center justify-between gap-2">
                                                <p className="text-xs font-semibold uppercase tracking-wide text-secondary/70">
                                                    Weaknesses
                                                </p>
                                                {canEditSelectedReport
                                                    ? (
                                                        <button
                                                            type="button"
                                                            className="rounded-2xl bg-secondary px-2 py-1 text-[11px] font-semibold text-accent max-lg:min-h-11 max-lg:min-w-11 transition hover:bg-accent hover:text-secondary"
                                                            onClick={() =>
                                                                updateStrengthWeakness(
                                                                    index,
                                                                    (
                                                                        current,
                                                                    ) => ({
                                                                        strengths:
                                                                            current
                                                                                .strengths,
                                                                        weaknesses:
                                                                            [
                                                                                ...current
                                                                                    .weaknesses,
                                                                                "",
                                                                            ],
                                                                    }),
                                                                )}
                                                            disabled={isReportInputDisabled}
                                                        >
                                                            Add
                                                        </button>
                                                    )
                                                    : null}
                                            </div>

                                            {parsed.weaknesses
                                                .length === 0
                                                ? (
                                                    <p className="text-xs text-secondary/60">
                                                        No weaknesses
                                                        added.
                                                    </p>
                                                )
                                                : (
                                                    parsed.weaknesses
                                                        .map((
                                                            item,
                                                            itemIndex,
                                                        ) => (
                                                            <div
                                                                key={`${entry.instructor}-weakness-item-${itemIndex}`}
                                                                className="flex items-center gap-2"
                                                            >
                                                                <span className="text-sm text-secondary/70">
                                                                    -
                                                                </span>
                                                                <input
                                                                    className="flex-1 rounded-xl border border-secondary/30 bg-bg px-2 py-1 text-sm text-secondary max-lg:min-w-0 max-lg:text-base"
                                                                    type="text"
                                                                    value={item}
                                                                    onChange={(
                                                                        event,
                                                                    ) => updateStrengthWeakness(
                                                                        index,
                                                                        (
                                                                            current,
                                                                        ) => ({
                                                                            strengths:
                                                                                current
                                                                                    .strengths,
                                                                            weaknesses:
                                                                                current
                                                                                    .weaknesses
                                                                                    .map(
                                                                                        (
                                                                                            row,
                                                                                            rowIndex,
                                                                                        ) => rowIndex ===
                                                                                            itemIndex
                                                                                                ? sanitizeStrengthWeaknessItem(
                                                                                                    event
                                                                                                        .target
                                                                                                        .value,
                                                                                                )
                                                                                                : row,
                                                                                    ),
                                                                        }),
                                                                    )}
                                                                    disabled={isReportInputDisabled}
                                                                />
                                                                {canEditSelectedReport
                                                                    ? (
                                                                        <button
                                                                            type="button"
                                                                            className="text-xs font-semibold text-secondary/70 transition hover:text-secondary max-lg:inline-flex max-lg:min-h-11 max-lg:min-w-11 max-lg:items-center max-lg:justify-center"
                                                                            onClick={() =>
                                                                                updateStrengthWeakness(
                                                                                    index,
                                                                                    (
                                                                                        current,
                                                                                    ) => ({
                                                                                        strengths:
                                                                                            current
                                                                                                .strengths,
                                                                                        weaknesses:
                                                                                            current
                                                                                                .weaknesses
                                                                                                .filter(
                                                                                                    (
                                                                                                        _row,
                                                                                                        rowIndex,
                                                                                                    ) => rowIndex !==
                                                                                                        itemIndex,
                                                                                                ),
                                                                                    }),
                                                                                )}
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
                                    </div>
                                </div>
                            );
                        },
                    )
                )}
        </div>
    );
}

export default StaffStrengthsWeaknesses;
