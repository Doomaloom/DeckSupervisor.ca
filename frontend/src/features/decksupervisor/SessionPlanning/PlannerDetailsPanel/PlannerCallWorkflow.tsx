import type { PlannerCallStatus } from "../../../../types/planner";
import { plannerCallStatusOptions } from "../planner";
import type { PlannerSelection } from "./PlannerDetailsPanel.component";
import PlannerNotesField from "./PlannerNotesField";
import ParticipantAlternative from "./ParticipantAlternative";

type Props = { model: PlannerSelection };

export default function PlannerCallWorkflow({ model }: Props) {
    if (!model.canManageCallRecords) {
        return (
            <div className="rounded-2xl border border-secondary/20 bg-bg p-4 text-sm text-secondary/75">
                Call-record and phone callback controls are restricted to supervisors and programmers.
            </div>
        );
    }
    // Waitlist calls are independent of the cancellation or move workflow.
    return (
        <>
            {model.waitingParticipants.length > 0 && <WaitlistContacts model={model} />}
            {model.selectedClass.planningStatus === "active" ? (
                <div className="rounded-2xl border border-secondary/20 bg-bg p-4 text-sm text-secondary/70">
                    Mark this class as planned move, pending cancellation, or cancelled to start the call
                    workflow.
                </div>
            ) : (
                <BookedContacts model={model} />
            )}
        </>
    );
}

function WaitlistContacts({ model }: Props) {
    const { dataset, waitingParticipants, setCallRecord } = model;
    return (
        <div className="rounded-2xl border border-secondary/20 bg-bg p-4">
            <h4 className="text-sm font-semibold uppercase tracking-[0.14em] text-secondary/70">
                Waitlist Contacts
            </h4>
            <div className="mt-3 flex max-h-56 flex-col gap-3 overflow-y-auto pr-1">
                {waitingParticipants.map((participant) => {
                    const callRecord = dataset.callRecords[participant.id];
                    return (
                        <div
                            key={participant.id}
                            className="rounded-2xl border border-secondary/20 bg-accent p-4"
                        >
                            <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="max-lg:min-w-0 max-lg:wrap-anywhere">
                                    <p className="font-semibold">{participant.name}</p>
                                    <p className="mt-1 text-sm text-secondary/70">
                                        {participant.phone || "No phone"}{" "}
                                        {participant.email ? `• ${participant.email}` : ""}
                                    </p>
                                    <p className="mt-1 text-xs uppercase tracking-[0.12em] text-secondary/60">
                                        Waitlist
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    className={`rounded-2xl px-4 py-2 text-sm font-semibold transition max-lg:min-h-11 ${
                                        callRecord?.status === "called"
                                            ? "bg-primary text-accent"
                                            : "border border-secondary/20 bg-bg text-secondary hover:bg-secondary/5"
                                    }`}
                                    onClick={() =>
                                        void setCallRecord(participant.id, {
                                            status:
                                                callRecord?.status === "called" ? "not_started" : "called",
                                        })
                                    }
                                >
                                    {callRecord?.status === "called" ? "Called" : "Mark Called"}
                                </button>
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

function BookedContacts({ model }: Props) {
    const { selectedClass, dataset, setCallRecord, bookedParticipants, startCall } = model;
    return (
        <div
            data-component="planner-call-workflow"
            className="flex flex-1 flex-col rounded-2xl border border-secondary/20 bg-bg p-4"
        >
            <h4 className="text-sm font-semibold uppercase tracking-[0.14em] text-secondary/70">
                {selectedClass.planningStatus === "planned_move"
                    ? "Move Call Workflow"
                    : "Cancellation Call Workflow"}
            </h4>
            <div className="mt-4 flex flex-col gap-4">
                {bookedParticipants.map((participant) => {
                    const callRecord = dataset.callRecords[participant.id];
                    return (
                        <div
                            key={participant.id}
                            className="rounded-2xl border border-secondary/20 bg-accent p-4"
                        >
                            <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="max-lg:min-w-0 max-lg:wrap-anywhere">
                                    <p className="font-semibold">{participant.name}</p>
                                    <p className="text-sm text-secondary/70">
                                        {participant.phone || "No phone"}{" "}
                                        {participant.email ? `• ${participant.email}` : ""}
                                    </p>
                                </div>
                                <select
                                    className="rounded-xl border border-secondary/30 bg-bg px-3 py-2 text-sm text-secondary max-lg:text-base max-lg:min-h-11"
                                    value={callRecord?.status ?? "not_started"}
                                    onChange={(event) =>
                                        void setCallRecord(participant.id, {
                                            status: event.target.value as PlannerCallStatus,
                                        })
                                    }
                                >
                                    {plannerCallStatusOptions.map((option) => (
                                        <option key={option.key} value={option.key}>
                                            {option.label}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            <ParticipantAlternative model={model} participantId={participant.id} />

                            <label className="mt-3 flex flex-col gap-2 text-sm font-semibold text-secondary">
                                Notes
                                <PlannerNotesField
                                    value={callRecord?.notes ?? ""}
                                    onCommit={(notes) => setCallRecord(participant.id, { notes })}
                                />
                            </label>
                            <div className="mt-4 flex justify-end">
                                <button
                                    type="button"
                                    className="rounded-2xl bg-primary px-4 py-2 text-sm font-semibold text-accent transition hover:-translate-y-0.5 max-lg:min-h-11"
                                    onClick={() => startCall(participant.id)}
                                >
                                    Call Parent / Guardian
                                </button>
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
