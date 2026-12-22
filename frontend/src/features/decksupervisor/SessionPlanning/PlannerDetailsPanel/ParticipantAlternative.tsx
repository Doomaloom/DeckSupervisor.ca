import type { PlannerClass } from "../../../../types/planner";
import PlannerAlternativeSections from "../PlannerAlternativeSections";
import type { PlannerSelection } from "./PlannerDetailsPanel.component";
import { formatAlternativeLabel } from "./PlannerDetailsPanel.logic";

// A previously offered class can disappear from the list. Keep its empty
// display fields distinct from the case where no offer was ever recorded.
const unavailableClass: PlannerClass = {
    classKey: "",
    eventId: "",
    sessionKey: "",
    serviceName: "",
    dayOfWeek: "",
    eventTime: "",
    facility: "",
    sessionSeason: "",
    sessionYear: 0,
    minimumCapacity: 0,
    maximumCapacity: 0,
    bookedCount: 0,
    waitlistCount: 0,
    participantIds: [],
    waitingParticipantIds: [],
    laneIndex: 0,
    planningStatus: "active",
    plannedMoveType: "",
    plannedMoveTime: "",
    plannedMoveTargetClassKey: "",
    barcodeCancelledAt: "",
};

type Props = { model: PlannerSelection; participantId: string };

export default function ParticipantAlternative({ model, participantId }: Props) {
    const {
        dataset,
        allAlternatives,
        alternatives,
        setCallRecord,
        setOpenAlternativeParticipantId,
        openAlternativeParticipantId,
    } = model;
    const callRecord = dataset.callRecords[participantId];
    const offeredKey = callRecord?.offeredAlternativeClassKey;
    const offeredClass = offeredKey
        ? allAlternatives.find((option) => option.classKey === offeredKey)
        : undefined;
    return (
        <div className="mt-3 grid gap-3">
            <label className="flex flex-col gap-2 text-sm font-semibold text-secondary">
                Alternative Option
                <div className="relative">
                    <button
                        type="button"
                        className="flex w-full items-start justify-between gap-2 rounded-xl border border-secondary/30 bg-bg px-3 py-2 text-left text-sm text-secondary max-lg:min-h-11"
                        onClick={() =>
                            setOpenAlternativeParticipantId((current) =>
                                current === participantId ? "" : participantId,
                            )
                        }
                    >
                        <span className="min-w-0 break-words">
                            {offeredKey
                                ? formatAlternativeLabel(offeredClass ?? unavailableClass)
                                : "No alternative selected"}
                        </span>
                        <span className="shrink-0 text-secondary/60">
                            {openAlternativeParticipantId === participantId ? "▲" : "▼"}
                        </span>
                    </button>
                    {openAlternativeParticipantId === participantId ? (
                        <div className="absolute z-10 mt-2 w-full rounded-2xl border border-secondary/20 bg-accent p-2 shadow-lg">
                            <div className="flex max-h-56 flex-col gap-2 overflow-y-auto pr-1">
                                <button
                                    type="button"
                                    className="rounded-xl border border-secondary/20 bg-bg px-3 py-2 text-left text-sm text-secondary transition hover:bg-secondary/5 max-lg:min-h-11"
                                    onClick={() => {
                                        void setCallRecord(participantId, {
                                            offeredAlternativeClassKey: "",
                                            acceptedAlternativeClassKey: "",
                                        });
                                        setOpenAlternativeParticipantId("");
                                    }}
                                >
                                    No alternative selected
                                </button>

                                <PlannerAlternativeSections
                                    alternatives={alternatives}
                                    renderOption={(option) => (
                                        <button
                                            key={option.classKey}
                                            type="button"
                                            className="rounded-xl border border-secondary/20 bg-bg px-3 py-2 text-left text-sm text-secondary transition hover:bg-secondary/5 max-lg:min-h-11"
                                            onClick={() => {
                                                void setCallRecord(participantId, {
                                                    offeredAlternativeClassKey: option.classKey,
                                                    acceptedAlternativeClassKey:
                                                        option.classKey ===
                                                        callRecord?.acceptedAlternativeClassKey
                                                            ? option.classKey
                                                            : "",
                                                });
                                                setOpenAlternativeParticipantId("");
                                            }}
                                        >
                                            <span className="break-words">
                                                {formatAlternativeLabel(option)}
                                            </span>
                                        </button>
                                    )}
                                />
                            </div>
                        </div>
                    ) : null}
                </div>
            </label>
        </div>
    );
}
