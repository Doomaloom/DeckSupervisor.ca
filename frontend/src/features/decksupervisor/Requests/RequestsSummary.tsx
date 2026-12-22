import type { useRequestsLogic } from "./Requests.logic";
import RequestsDaySummary from "./RequestsDaySummary/RequestsDaySummary.component";
import RequestsUnmatched from "./RequestsUnmatched/RequestsUnmatched.component";
import { formatDayLabel } from "./utils/assignmentKeys";

type Props = { model: ReturnType<typeof useRequestsLogic> };

export default function RequestsSummary({ model }: Props) {
    const { analysis, autoAssignmentCandidates, handleAutoAssignMissing, assignmentSaving, availableDays } =
        model;
    if (!analysis) {
        return (
            <div className="rounded-card border-2 border-secondary/20 bg-bg p-6 text-secondary">
                Upload both CSV files, then build the summary to review request counts by class.
            </div>
        );
    }
    const summary = { ...model, analysis };
    const counts = [
        ["Rows", analysis.totalRequests, "Request rows loaded from the requests CSV."],
        [
            "Day Entries",
            analysis.totalDayEntries,
            "Expanded request entries after splitting multi-day values.",
        ],
        ["Matched", analysis.matchedDayEntries, "Request/day entries that mapped to at least one class."],
        ["Unmatched", analysis.unmatched.length, "Rows needing cleanup or manual review."],
        [
            "Days",
            analysis.days.length,
            availableDays.length > 0 ? availableDays.map(formatDayLabel).join(", ") : "No matched days",
        ],
    ] as const;

    return (
        <>
            <section className="rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-md">
                <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-secondary/70">
                            Assignment Automation
                        </p>
                        <h3 className="mt-2 text-lg font-semibold">Auto-save missing assignments</h3>
                        <p className="mt-2 text-sm text-secondary/70">
                            Save every matched class to the assignments table using its top requested
                            instructor, while skipping rows that already exist.
                        </p>
                    </div>
                    <div className="flex items-center gap-3">
                        <p className="text-sm font-semibold text-secondary/70">
                            {autoAssignmentCandidates.length} missing assignment
                            {autoAssignmentCandidates.length === 1 ? "" : "s"}
                        </p>
                        <button
                            type="button"
                            className="rounded-2xl bg-primary px-4 py-2 text-sm font-semibold text-accent transition hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-60 max-lg:min-h-11"
                            onClick={() => void handleAutoAssignMissing()}
                            disabled={assignmentSaving || autoAssignmentCandidates.length === 0}
                        >
                            {assignmentSaving ? "Saving..." : "Auto Assign Missing"}
                        </button>
                    </div>
                </div>
            </section>

            <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
                {counts.map(([label, count, detail]) => (
                    <div
                        key={label}
                        className="rounded-card border-2 border-secondary/20 bg-accent p-5 text-secondary shadow-md"
                    >
                        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-secondary/70">
                            {label}
                        </p>
                        <p className="mt-3 text-3xl font-semibold">{count}</p>
                        <p className="mt-2 text-sm text-secondary/70">{detail}</p>
                    </div>
                ))}
            </section>

            <RequestsDaySummary model={summary} />

            <RequestsUnmatched model={summary} />
        </>
    );
}
