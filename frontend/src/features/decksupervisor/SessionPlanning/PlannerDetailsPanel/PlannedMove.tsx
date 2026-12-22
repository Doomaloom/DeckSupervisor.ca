import type { PlannerSelection } from "./PlannerDetailsPanel.component";
import { formatAlternativeLabel } from "./PlannerDetailsPanel.logic";

export default function PlannedMove({ model }: { model: PlannerSelection }) {
    const {
        selectedClass,
        setClassMove,
        draftMoveTime,
        setDraftMoveTime,
        allAlternatives,
        plannedMoveLabel,
    } = model;
    return (
        <div className="rounded-2xl border border-secondary/60 bg-secondary/10 p-4">
            <h4 className="text-sm font-semibold uppercase tracking-[0.14em] text-secondary">
                Planned Move Destination
            </h4>
            <div className="mt-3 flex flex-wrap gap-2">
                <button
                    type="button"
                    className={`rounded-2xl px-4 py-2 text-sm font-semibold transition max-lg:min-h-11 ${
                        selectedClass.plannedMoveType === "new_time"
                            ? "bg-primary text-onAction"
                            : "border border-secondary/60 bg-accent text-secondary"
                    }`}
                    onClick={() =>
                        void setClassMove(selectedClass.classKey, {
                            plannedMoveType: "new_time",
                            plannedMoveTime: draftMoveTime || selectedClass.plannedMoveTime,
                        })
                    }
                >
                    New Time
                </button>
                <button
                    type="button"
                    className={`rounded-2xl px-4 py-2 text-sm font-semibold transition max-lg:min-h-11 ${
                        selectedClass.plannedMoveType === "target_class"
                            ? "bg-primary text-onAction"
                            : "border border-secondary/60 bg-accent text-secondary"
                    }`}
                    onClick={() =>
                        void setClassMove(selectedClass.classKey, {
                            plannedMoveType: "target_class",
                            plannedMoveTargetClassKey: selectedClass.plannedMoveTargetClassKey,
                        })
                    }
                >
                    Target Class
                </button>
                <button
                    type="button"
                    className="rounded-2xl border border-secondary/60 bg-accent px-4 py-2 text-sm font-semibold text-secondary transition max-lg:min-h-11"
                    onClick={() =>
                        void setClassMove(selectedClass.classKey, {
                            plannedMoveType: "",
                            plannedMoveTime: "",
                            plannedMoveTargetClassKey: "",
                        })
                    }
                >
                    Clear
                </button>
            </div>

            {selectedClass.plannedMoveType === "new_time" ? (
                <div className="mt-4 flex flex-wrap items-end gap-3">
                    <label className="flex min-w-0 basis-[220px] grow flex-col gap-2 text-sm font-semibold text-secondary">
                        New class time
                        <input
                            className="rounded-xl border border-secondary/60 bg-accent px-3 py-2 text-sm text-secondary max-lg:text-base max-lg:min-h-11"
                            value={draftMoveTime || selectedClass.plannedMoveTime}
                            onChange={(event) => setDraftMoveTime(event.target.value)}
                            placeholder="Tuesday • 6:00 PM - 6:30 PM"
                        />
                    </label>
                    <button
                        type="button"
                        className="rounded-2xl bg-primary px-4 py-2 text-sm font-semibold text-onAction transition max-lg:min-h-11"
                        onClick={() =>
                            void setClassMove(selectedClass.classKey, {
                                plannedMoveType: "new_time",
                                plannedMoveTime: draftMoveTime || selectedClass.plannedMoveTime,
                            })
                        }
                    >
                        Save New Time
                    </button>
                </div>
            ) : null}

            {selectedClass.plannedMoveType === "target_class" ? (
                <label className="mt-4 flex flex-col gap-2 text-sm font-semibold text-secondary">
                    Move participants to
                    <select
                        className="rounded-xl border border-secondary/60 bg-accent px-3 py-2 text-sm text-secondary max-lg:text-base max-lg:min-h-11"
                        value={selectedClass.plannedMoveTargetClassKey}
                        onChange={(event) =>
                            void setClassMove(selectedClass.classKey, {
                                plannedMoveType: "target_class",
                                plannedMoveTargetClassKey: event.target.value,
                            })
                        }
                    >
                        <option value="">Select a target class</option>
                        {allAlternatives.map((option) => (
                            <option key={option.classKey} value={option.classKey}>
                                {formatAlternativeLabel(option)}
                            </option>
                        ))}
                    </select>
                </label>
            ) : null}

            <p className="mt-4 text-sm text-secondary/80">
                {plannedMoveLabel
                    ? `Current planned move: ${plannedMoveLabel}`
                    : "Set a new time or choose a target class for this planned move."}
            </p>
        </div>
    );
}
