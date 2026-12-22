import PlannerAlternativeSections from "../PlannerAlternativeSections";
import { dayNames } from "../utils/plannerPresentation";
import type { usePlannerCallModalLogic } from "./PlannerCallModal.logic";

type Props = { model: Extract<ReturnType<typeof usePlannerCallModalLogic>, { view: "ready" }> };

export default function CallAlternatives({ model }: Props) {
    const {
        activeCallParticipant,
        isPlannedMove,
        moveDestination,
        allAlternatives,
        alternatives,
        activeCallRecord,
        onSetCallRecord,
    } = model;
    return (
        <div className="rounded-2xl border border-secondary/20 bg-bg p-4">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-secondary/70">
                {isPlannedMove ? "Planned Move" : "Alternative Options"}
            </p>
            {isPlannedMove ? (
                <div className="mt-3 rounded-2xl border border-secondary/20 bg-accent px-4 py-3 text-sm text-secondary">
                    {moveDestination || "No planned move destination selected."}
                </div>
            ) : (
                <div className="mt-3 flex max-h-72 flex-col gap-2 overflow-y-auto pr-1">
                    {allAlternatives.length === 0 ? (
                        <p className="text-sm text-secondary/70">No exact alternatives available.</p>
                    ) : (
                        <PlannerAlternativeSections
                            alternatives={alternatives}
                            renderOption={(option) => {
                                const isSelected =
                                    activeCallRecord.offeredAlternativeClassKey === option.classKey;
                                const isAccepted =
                                    activeCallRecord.acceptedAlternativeClassKey === option.classKey;
                                return (
                                    <button
                                        key={option.classKey}
                                        type="button"
                                        className={`min-w-0 rounded-2xl border px-4 py-3 text-left text-sm transition ${
                                            isSelected
                                                ? "border-primary bg-primary/10 text-primary"
                                                : "border-secondary/20 bg-accent text-secondary hover:bg-secondary/5"
                                        }`}
                                        onClick={() =>
                                            void onSetCallRecord(activeCallParticipant.id, {
                                                offeredAlternativeClassKey: isSelected ? "" : option.classKey,
                                                acceptedAlternativeClassKey: isSelected
                                                    ? ""
                                                    : isAccepted
                                                      ? option.classKey
                                                      : "",
                                            })
                                        }
                                    >
                                        <div className="flex min-w-0 items-start justify-between gap-2">
                                            <p className="min-w-0 break-words font-semibold">
                                                {dayNames[option.dayOfWeek] ?? option.dayOfWeek} •{" "}
                                                {option.eventTime}
                                            </p>
                                            {isAccepted ? (
                                                <span className="rounded-full border border-success/60 bg-success/10 px-2 py-0.5 text-[0.65rem] font-semibold uppercase tracking-[0.08em] text-success">
                                                    Accepted
                                                </span>
                                            ) : null}
                                        </div>
                                        <p className="mt-1 break-words text-xs text-current/80">
                                            {option.facility} • {option.bookedCount}/{option.maximumCapacity}{" "}
                                            booked
                                        </p>
                                    </button>
                                );
                            }}
                        />
                    )}
                </div>
            )}
        </div>
    );
}
