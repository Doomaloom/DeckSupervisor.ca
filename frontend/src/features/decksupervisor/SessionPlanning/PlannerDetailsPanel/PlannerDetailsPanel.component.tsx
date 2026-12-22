import type { PlannerClass, PlannerDataset } from "../../../../types/planner";
import PlannerAlternativeSections from "../PlannerAlternativeSections";
import { dayNames } from "../utils/plannerPresentation";
import { type PlannerDetailsPanelProps, usePlannerDetailsPanelLogic } from "./PlannerDetailsPanel.logic";
import PlannedMove from "./PlannedMove";
import PlannerCallWorkflow from "./PlannerCallWorkflow";

export type PlannerSelection = Extract<ReturnType<typeof usePlannerDetailsPanelLogic>, { view: "ready" }> & {
    selectedClass: PlannerClass;
    dataset: PlannerDataset;
};

function PlannerDetailsPanel(props: PlannerDetailsPanelProps) {
    const viewModel = usePlannerDetailsPanelLogic(props);
    if (viewModel.view === "hidden") {
        return null;
    }

    const { selectedClass, dataset, setIsInfoPanelOpen } = viewModel;
    return (
        <div
            id="planner-details-panel"
            data-component="planner-details-panel"
            className="flex min-w-0 flex-col gap-4 rounded-card border-2 border-secondary/20 bg-accent p-4 text-secondary shadow-md md:p-6 xl:sticky xl:top-4 xl:max-h-[calc(100vh-2rem)] xl:overflow-y-auto"
        >
            {!selectedClass || !dataset ? (
                <>
                    <div className="flex items-start justify-between gap-3">
                        <div>
                            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-secondary/70">
                                Class Details
                            </p>
                            <h3 className="mt-2 text-xl font-semibold">No class selected</h3>
                        </div>
                        <button
                            type="button"
                            className="rounded-2xl border border-secondary/30 bg-bg px-3 py-2 text-sm font-semibold text-secondary transition hover:border-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary max-lg:min-h-11"
                            onClick={() => setIsInfoPanelOpen(false)}
                        >
                            Close
                        </button>
                    </div>
                    <div className="rounded-2xl border border-secondary/20 bg-bg p-5 text-sm text-secondary/70">
                        Select a class on the board to manage its cancellation workflow.
                    </div>
                </>
            ) : (
                <SelectedClassDetails model={{ ...viewModel, selectedClass, dataset }} />
            )}
        </div>
    );
}

function SelectedClassDetails({ model }: { model: PlannerSelection }) {
    const { selectedClass, setIsInfoPanelOpen, setClassStatus, allAlternatives, alternatives } = model;
    return (
        <>
            <div className="space-y-4 border-b border-secondary/20 pb-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                        <p className="text-xs font-semibold uppercase tracking-wide text-secondary/70">
                            Class details
                        </p>
                        <h3 className="mt-1 break-words text-xl font-semibold">
                            {selectedClass.serviceName}
                        </h3>
                        <p className="mt-1 text-sm text-secondary/75">
                            {selectedClass.eventId} · {selectedClass.eventTime}
                        </p>
                        <p className="text-sm text-secondary/75">
                            {dayNames[selectedClass.dayOfWeek] ?? selectedClass.dayOfWeek} ·{" "}
                            {selectedClass.facility}
                        </p>
                    </div>
                    <button
                        type="button"
                        className="rounded-2xl border border-secondary/30 bg-bg px-3 py-2 text-sm font-semibold text-secondary transition hover:border-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary max-lg:min-h-11"
                        onClick={() => setIsInfoPanelOpen(false)}
                    >
                        Close
                    </button>
                </div>
                <div role="group" aria-label="Planning status" className="grid grid-cols-2 gap-2">
                    {(
                        [
                            ["active", "Active", "border-success/60 bg-success/10 text-success"],
                            [
                                "planned_move",
                                "Planned Move",
                                "border-secondary/60 bg-secondary/10 text-secondary",
                            ],
                            [
                                "pending_cancellation",
                                "Pending Cancellation",
                                "border-header/60 bg-header/10 text-header",
                            ],
                            ["cancelled", "Cancelled", "border-danger/60 bg-danger/10 text-danger"],
                        ] as const
                    ).map(([status, label, colorClass]) => (
                        <button
                            key={status}
                            type="button"
                            aria-pressed={selectedClass.planningStatus === status}
                            className={`min-h-11 rounded-2xl border-2 px-2 py-2 text-sm font-semibold transition hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${colorClass} ${
                                selectedClass.planningStatus === status
                                    ? "ring-2 ring-secondary/30 ring-offset-2"
                                    : "opacity-75 hover:opacity-100"
                            }`}
                            onClick={() => void setClassStatus(selectedClass.classKey, status)}
                        >
                            {label}
                        </button>
                    ))}
                </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border border-secondary/20 bg-bg p-4">
                    <p className="text-xs uppercase tracking-[0.14em] text-secondary/70">Capacity</p>
                    <p className="mt-2 text-lg font-semibold">
                        {selectedClass.bookedCount} / {selectedClass.maximumCapacity}
                    </p>
                    <p className="text-sm text-secondary/70">
                        Minimum capacity {selectedClass.minimumCapacity}
                    </p>
                </div>
                <div className="rounded-2xl border border-secondary/20 bg-bg p-4">
                    <p className="text-xs uppercase tracking-[0.14em] text-secondary/70">Waitlist</p>
                    <p className="mt-2 text-lg font-semibold">{selectedClass.waitlistCount}</p>
                    <p className="text-sm text-secondary/70">Booked count trusts the CSV Booked field.</p>
                </div>
            </div>

            {selectedClass.planningStatus === "planned_move" && <PlannedMove model={model} />}
            <div className="rounded-2xl border border-secondary/20 bg-bg p-4">
                <h4 className="text-sm font-semibold uppercase tracking-[0.14em] text-secondary/70">
                    Alternative Classes
                </h4>
                <div className="mt-3 flex max-h-48 flex-col gap-2 overflow-y-auto pr-1">
                    {allAlternatives.length === 0 ? (
                        <p className="text-sm text-secondary/70">No exact ServiceName alternatives found.</p>
                    ) : (
                        <PlannerAlternativeSections
                            alternatives={alternatives}
                            renderOption={(option, full) => (
                                <div
                                    key={option.classKey}
                                    className={
                                        full
                                            ? "rounded-2xl border border-secondary/20 bg-accent p-3 opacity-80"
                                            : "rounded-2xl border border-secondary/20 bg-accent p-3"
                                    }
                                >
                                    <p className="font-semibold">
                                        {dayNames[option.dayOfWeek] ?? option.dayOfWeek} • {option.eventTime}
                                    </p>
                                    <p className="text-sm text-secondary/70">
                                        {option.facility} • {option.bookedCount}/{option.maximumCapacity}{" "}
                                        booked • waitlist {option.waitlistCount}
                                    </p>
                                </div>
                            )}
                        />
                    )}
                </div>
            </div>

            <PlannerCallWorkflow model={model} />
        </>
    );
}

export default PlannerDetailsPanel;
