import type { PlannerCallStatus } from "../../../../types/planner";
import { type PlannerCallModalProps, usePlannerCallModalLogic } from "./PlannerCallModal.logic";
import CallScript from "./CallScript";
import CallAlternatives from "./CallAlternatives";

function PlannerCallModal(props: PlannerCallModalProps) {
    const viewModel = usePlannerCallModalLogic(props);
    if (viewModel.view === "hidden") {
        return null;
    }
    const {
        activeCallParticipant,
        onClose,
        isPlannedMove,
        selectedClass,
        moveDestination,
        activeCallRecord,
        onSetCallRecord,
        onFinishCall,
    } = viewModel;
    return (
        <div
            id="planner-call-modal"
            data-component="planner-call-modal"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
            <div
                data-component="planner-call-modal-panel"
                className="max-h-[92vh] w-full max-w-5xl overflow-y-auto rounded-card border-2 border-secondary/20 bg-accent p-4 text-secondary shadow-xl md:p-6 max-lg:max-h-[calc(100dvh-2rem)] [overflow-wrap:anywhere] overscroll-contain"
            >
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-secondary/20 pb-4">
                    <div className="max-lg:min-w-0 max-lg:wrap-anywhere">
                        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-secondary/70">
                            Call Script
                        </p>
                        <h3 className="mt-2 text-2xl font-semibold text-secondary">
                            {activeCallParticipant.name}
                        </h3>
                        <p className="mt-1 text-sm text-secondary/70">
                            {activeCallParticipant.phone || "No phone"}{" "}
                            {activeCallParticipant.email ? `• ${activeCallParticipant.email}` : ""}
                        </p>
                    </div>
                    <button
                        type="button"
                        className="rounded-2xl border border-secondary/30 bg-bg px-3 py-2 text-sm font-semibold text-secondary transition hover:border-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary max-lg:min-h-11"
                        onClick={onClose}
                    >
                        Close
                    </button>
                </div>

                <div className="mt-6 grid gap-5 lg:grid-cols-[minmax(0,1.45fr)_minmax(320px,0.85fr)] max-lg:grid-cols-1">
                    <CallScript model={viewModel} />

                    <div className="flex flex-col gap-4">
                        <div className="rounded-2xl border border-secondary/20 bg-bg p-4">
                            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-secondary/70">
                                Student Info
                            </p>
                            <div className="mt-3 space-y-2 text-sm text-secondary max-lg:wrap-anywhere">
                                <p>
                                    <span className="font-semibold">Program:</span>{" "}
                                    {selectedClass.serviceName}
                                </p>
                                <p>
                                    <span className="font-semibold">Current class:</span>{" "}
                                    {selectedClass.eventTime}
                                </p>
                                <p>
                                    <span className="font-semibold">Recreation centre:</span>{" "}
                                    {selectedClass.facility}
                                </p>
                                {isPlannedMove ? (
                                    <p>
                                        <span className="font-semibold">Planned move:</span> {moveDestination}
                                    </p>
                                ) : null}
                                <p>
                                    <span className="font-semibold">Phone:</span>{" "}
                                    {activeCallParticipant.phone || "No phone on file"}
                                </p>
                                <p>
                                    <span className="font-semibold">Email:</span>{" "}
                                    {activeCallParticipant.email || "No email on file"}
                                </p>
                            </div>
                        </div>

                        <CallAlternatives model={viewModel} />

                        <div className="rounded-2xl border border-secondary/20 bg-bg p-4">
                            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-secondary/70">
                                Accommodation
                            </p>
                            <div className="mt-3 flex gap-2 max-lg:flex-wrap">
                                <button
                                    type="button"
                                    className={`rounded-2xl px-4 py-2 text-sm font-semibold transition max-lg:min-h-11 ${
                                        activeCallRecord.status === "voicemail"
                                            ? "bg-header/10 text-header"
                                            : "border border-secondary/20 bg-accent text-secondary"
                                    }`}
                                    onClick={() =>
                                        void onSetCallRecord(activeCallParticipant.id, {
                                            status: "voicemail",
                                            offeredAlternativeClassKey: "",
                                            acceptedAlternativeClassKey: "",
                                        })
                                    }
                                >
                                    Voicemail
                                </button>
                                <button
                                    type="button"
                                    className={`rounded-2xl px-4 py-2 text-sm font-semibold transition max-lg:min-h-11 ${
                                        activeCallRecord.acceptedAlternativeClassKey
                                            ? "bg-success/10 text-success"
                                            : "border border-secondary/20 bg-accent text-secondary"
                                    }`}
                                    onClick={() => {
                                        const acceptedKey = isPlannedMove
                                            ? selectedClass.plannedMoveTargetClassKey
                                            : activeCallRecord.offeredAlternativeClassKey;
                                        if (!isPlannedMove && !acceptedKey) {
                                            return;
                                        }
                                        void onSetCallRecord(activeCallParticipant.id, {
                                            offeredAlternativeClassKey: acceptedKey,
                                            acceptedAlternativeClassKey: acceptedKey,
                                            status: "accepted_alternative" as PlannerCallStatus,
                                        });
                                    }}
                                    disabled={!isPlannedMove && !activeCallRecord.offeredAlternativeClassKey}
                                >
                                    {isPlannedMove ? "Accepted Move" : "Accepted"}
                                </button>
                                <button
                                    type="button"
                                    className={`rounded-2xl px-4 py-2 text-sm font-semibold transition max-lg:min-h-11 ${
                                        activeCallRecord.status === "declined_alternatives"
                                            ? "bg-danger/10 text-danger"
                                            : "border border-secondary/20 bg-accent text-secondary"
                                    }`}
                                    onClick={() =>
                                        void onSetCallRecord(activeCallParticipant.id, {
                                            offeredAlternativeClassKey: isPlannedMove
                                                ? selectedClass.plannedMoveTargetClassKey
                                                : activeCallRecord.offeredAlternativeClassKey,
                                            acceptedAlternativeClassKey: "",
                                            status: "declined_alternatives",
                                        })
                                    }
                                >
                                    {isPlannedMove ? "Move Not Accepted" : "Not Accepted"}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>

                <div className="mt-6 flex flex-wrap justify-end gap-3 max-lg:[@media(min-height:32rem)]:sticky max-lg:z-10 max-lg:border-t max-lg:border-secondary/20 max-lg:bg-accent max-lg:py-3 max-md:-bottom-4 md:max-lg:-bottom-6">
                    <button
                        type="button"
                        className="rounded-2xl border border-secondary/30 px-4 py-2 text-sm font-semibold text-secondary transition hover:-translate-y-0.5 hover:bg-bg max-lg:min-h-11"
                        onClick={onClose}
                    >
                        Cancel
                    </button>
                    <button
                        type="button"
                        className="rounded-2xl bg-primary px-5 py-2 text-sm font-semibold text-accent transition hover:-translate-y-0.5 max-lg:min-h-11"
                        onClick={() => void onFinishCall()}
                    >
                        Finish Call
                    </button>
                </div>
            </div>
        </div>
    );
}

export default PlannerCallModal;
