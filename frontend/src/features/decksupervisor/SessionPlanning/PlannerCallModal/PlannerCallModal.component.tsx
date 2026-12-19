import type { PlannerCallStatus } from "../../../../types/planner";

import { dayNames } from "../utils/plannerPresentation";
import { PlannerCallModalProps, usePlannerCallModalLogic } from "./PlannerCallModal.logic";
function PlannerCallModal(props: PlannerCallModalProps) {
    const viewModel = usePlannerCallModalLogic(props);
    if (viewModel.view === "hidden") {
        return null;
    }
    const {
        activeCallParticipant,
        onClose,
        callScriptMode,
        onSetCallScriptMode,
        callerName,
        callerLocationName,
        isPlannedMove,
        selectedClass,
        moveDestination,
        callerPhoneNumber,
        allAlternatives,
        alternatives,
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
                            {activeCallParticipant.email
                                ? `• ${activeCallParticipant.email}`
                                : ""}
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
                    <div className="rounded-2xl border border-secondary/20 bg-bg p-5">
                        <div className="mb-4 flex flex-wrap gap-2">
                            <button
                                type="button"
                                className={`rounded-2xl px-4 py-2 text-sm font-semibold transition max-lg:min-h-11 ${callScriptMode === "live"
                                    ? "bg-primary text-accent"
                                    : "border border-secondary/20 bg-accent text-secondary"
                                    }`}
                                onClick={() => onSetCallScriptMode("live")}
                            >
                                Live Script
                            </button>
                            <button
                                type="button"
                                className={`rounded-2xl px-4 py-2 text-sm font-semibold transition max-lg:min-h-11 ${callScriptMode === "voicemail"
                                    ? "bg-primary text-accent"
                                    : "border border-secondary/20 bg-accent text-secondary"
                                    }`}
                                onClick={() => onSetCallScriptMode("voicemail")}
                            >
                                Voicemail Script
                            </button>
                        </div>
                        {callScriptMode === "live"
                            ? (
                                <div className="space-y-4 text-base leading-8 text-secondary">
                                    <p>
                                        Hello, am I speaking with the parent or
                                        guardian of{" "}
                                        {activeCallParticipant.name}?
                                    </p>
                                    <p>
                                        Hi, this is {callerName} calling from
                                        {" "}
                                        {callerLocationName} about{" "}
                                        {activeCallParticipant.name}
                                        {"'"}s swimming lessons.
                                    </p>
                                    {isPlannedMove
                                        ? (
                                            <>
                                                <p>
                                                    I{"'"}m calling to let you
                                                    know that{" "}
                                                    {selectedClass.serviceName},
                                                    currently scheduled for{" "}
                                                    {dayNames[
                                                        selectedClass.dayOfWeek
                                                    ] ??
                                                        selectedClass
                                                            .dayOfWeek}/{selectedClass
                                                                .eventTime}, is planned
                                                    to move to{" "}
                                                    {moveDestination}.
                                                </p>
                                                <p>
                                                    We wanted to let you know
                                                    about the updated class
                                                    arrangement and confirm
                                                    whether that move works for
                                                    your child.
                                                </p>
                                                <div className="rounded-2xl border border-primary/20 bg-primary/5 px-4 py-3 text-base font-semibold text-primary">
                                                    [Confirm the new time or
                                                    destination class.]
                                                </div>
                                                <div className="rounded-2xl border border-success/60 bg-success/10 px-4 py-3">
                                                    <p className="font-semibold text-success">
                                                        If They Accept The Move
                                                    </p>
                                                    <p className="mt-2 text-success">
                                                        Perfect, we{"'"}ll
                                                        update the registration
                                                        and you{"'"}ll receive
                                                        an email confirmation of
                                                        the change.
                                                    </p>
                                                </div>
                                                <div className="rounded-2xl border border-header/60 bg-header/10 px-4 py-3">
                                                    <p className="font-semibold text-header">
                                                        If The Move Does Not
                                                        Work
                                                    </p>
                                                    <p className="mt-2 text-header">
                                                        If that option does not
                                                        work, staff at the
                                                        centre can help with the
                                                        next steps for the
                                                        registration.
                                                    </p>
                                                </div>
                                            </>
                                        )
                                        : (
                                            <>
                                                <p>
                                                    I{"'"}m calling to let you
                                                    know that unfortunately{" "}
                                                    {selectedClass.serviceName},
                                                    scheduled for {dayNames[
                                                        selectedClass.dayOfWeek
                                                    ] ??
                                                        selectedClass
                                                            .dayOfWeek}/{selectedClass
                                                                .eventTime}, has been
                                                    cancelled due to low
                                                    registration or staffing
                                                    changes.
                                                </p>
                                                <p>
                                                    We do have some alternative
                                                    class options available at
                                                    our centre that may work for
                                                    your child. If you{"'"}d
                                                    like, I can go over those
                                                    options with you now.
                                                </p>
                                                <div className="rounded-2xl border border-primary/20 bg-primary/5 px-4 py-3 text-base font-semibold text-primary">
                                                    [Share alternatives.]
                                                </div>
                                                <div className="rounded-2xl border border-success/60 bg-success/10 px-4 py-3">
                                                    <p className="font-semibold text-success">
                                                        If They Accept An
                                                        Alternative
                                                    </p>
                                                    <p className="mt-2 text-success">
                                                        I{"'"}m glad we found a
                                                        suitable alternative,
                                                        you{"'"}ll receive an
                                                        email confirmation of
                                                        the changes.
                                                    </p>
                                                </div>
                                                <div className="rounded-2xl border border-header/60 bg-header/10 px-4 py-3">
                                                    <p className="font-semibold text-header">
                                                        If No Alternative Works
                                                    </p>
                                                    <p className="mt-2 text-header">
                                                        If none of those options
                                                        work, we will refund the
                                                        class and the amount
                                                        will be added back to
                                                        your account as account
                                                        credit.
                                                    </p>
                                                </div>
                                            </>
                                        )}
                                    <p>Do you have any questions?</p>
                                </div>
                            )
                            : (
                                <p className="whitespace-pre-line text-base leading-8 text-secondary">
                                    {isPlannedMove
                                        ? `Hello, this is ${callerName} calling from ${callerLocationName} regarding ${activeCallParticipant.name}'s swimming lessons.

I'm calling to let you know that ${selectedClass.serviceName}, currently scheduled for ${dayNames[selectedClass.dayOfWeek] ??
                                        selectedClass.dayOfWeek
                                        }/${selectedClass.eventTime}, is planned to move to ${moveDestination}.

Please give us a call back at ${callerPhoneNumber} at your earliest convenience so we can confirm whether that updated class works for your child.

Again, this is ${callerName} from ${callerLocationName}, and our number is ${callerPhoneNumber}. Thank you.`
                                        : `Hello, this is ${callerName} calling from ${callerLocationName} regarding ${activeCallParticipant.name}'s swimming lessons.

I'm calling to let you know that unfortunately ${selectedClass.serviceName}, scheduled for ${dayNames[selectedClass.dayOfWeek] ??
                                        selectedClass.dayOfWeek
                                        }/${selectedClass.eventTime}, has been cancelled.

We may have alternative class options available at our centre. Please give us a call back at ${callerPhoneNumber} at your earliest convenience so we can review the available options with you.

Again, this is ${callerName} from ${callerLocationName}, and our number is ${callerPhoneNumber}. Thank you.`}
                                </p>
                            )}
                    </div>

                    <div className="flex flex-col gap-4">
                        <div className="rounded-2xl border border-secondary/20 bg-bg p-4">
                            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-secondary/70">
                                Student Info
                            </p>
                            <div className="mt-3 space-y-2 text-sm text-secondary max-lg:wrap-anywhere">
                                <p>
                                    <span className="font-semibold">
                                        Program:
                                    </span>{" "}
                                    {selectedClass.serviceName}
                                </p>
                                <p>
                                    <span className="font-semibold">
                                        Current class:
                                    </span>{" "}
                                    {selectedClass.eventTime}
                                </p>
                                <p>
                                    <span className="font-semibold">
                                        Recreation centre:
                                    </span>{" "}
                                    {selectedClass.facility}
                                </p>
                                {isPlannedMove
                                    ? (
                                        <p>
                                            <span className="font-semibold">
                                                Planned move:
                                            </span>{" "}
                                            {moveDestination}
                                        </p>
                                    )
                                    : null}
                                <p>
                                    <span className="font-semibold">
                                        Phone:
                                    </span>{" "}
                                    {activeCallParticipant.phone ||
                                        "No phone on file"}
                                </p>
                                <p>
                                    <span className="font-semibold">
                                        Email:
                                    </span>{" "}
                                    {activeCallParticipant.email ||
                                        "No email on file"}
                                </p>
                            </div>
                        </div>

                        <div className="rounded-2xl border border-secondary/20 bg-bg p-4">
                            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-secondary/70">
                                {isPlannedMove
                                    ? "Planned Move"
                                    : "Alternative Options"}
                            </p>
                            {isPlannedMove
                                ? (
                                    <div className="mt-3 rounded-2xl border border-secondary/20 bg-accent px-4 py-3 text-sm text-secondary">
                                        {moveDestination ||
                                            "No planned move destination selected."}
                                    </div>
                                )
                                : (
                                    <div className="mt-3 flex max-h-72 flex-col gap-2 overflow-y-auto pr-1">
                                        {allAlternatives.length === 0
                                            ? (
                                                <p className="text-sm text-secondary/70">
                                                    No exact alternatives
                                                    available.
                                                </p>
                                            )
                                            : (
                                                <>
                                                    {alternatives
                                                        .availableAlternatives
                                                        .length > 0
                                                        ? (
                                                            <div className="flex flex-col gap-2">
                                                                <p className="text-xs font-semibold uppercase tracking-[0.12em] text-secondary/60">
                                                                    Available
                                                                    Alternatives
                                                                </p>
                                                                {alternatives
                                                                    .availableAlternatives
                                                                    .map(
                                                                        (
                                                                            option,
                                                                        ) => {
                                                                            const isSelected =
                                                                                activeCallRecord
                                                                                    .offeredAlternativeClassKey ===
                                                                                option
                                                                                    .classKey;
                                                                            const isAccepted =
                                                                                activeCallRecord
                                                                                    .acceptedAlternativeClassKey ===
                                                                                option
                                                                                    .classKey;
                                                                            return (
                                                                                <button
                                                                                    key={option
                                                                                        .classKey}
                                                                                    type="button"
                                                                                    className={`min-w-0 rounded-2xl border px-4 py-3 text-left text-sm transition ${isSelected
                                                                                        ? "border-primary bg-primary/10 text-primary"
                                                                                        : "border-secondary/20 bg-accent text-secondary hover:bg-secondary/5"
                                                                                        }`}
                                                                                    onClick={() =>
                                                                                        void onSetCallRecord(
                                                                                            activeCallParticipant
                                                                                                .id,
                                                                                            {
                                                                                                offeredAlternativeClassKey:
                                                                                                    isSelected
                                                                                                        ? ""
                                                                                                        : option
                                                                                                            .classKey,
                                                                                                acceptedAlternativeClassKey:
                                                                                                    isSelected
                                                                                                        ? ""
                                                                                                        : isAccepted
                                                                                                            ? option
                                                                                                                .classKey
                                                                                                            : "",
                                                                                            },
                                                                                        )}
                                                                                >
                                                                                    <div className="flex min-w-0 items-start justify-between gap-2">
                                                                                        <p className="min-w-0 break-words font-semibold">
                                                                                            {dayNames[
                                                                                                option
                                                                                                    .dayOfWeek
                                                                                            ] ??
                                                                                                option
                                                                                                    .dayOfWeek}
                                                                                            {" "}
                                                                                            •
                                                                                            {" "}
                                                                                            {option
                                                                                                .eventTime}
                                                                                        </p>
                                                                                        {isAccepted
                                                                                            ? (
                                                                                                <span className="rounded-full border border-success/60 bg-success/10 px-2 py-0.5 text-[0.65rem] font-semibold uppercase tracking-[0.08em] text-success">
                                                                                                    Accepted
                                                                                                </span>
                                                                                            )
                                                                                            : null}
                                                                                    </div>
                                                                                    <p className="mt-1 break-words text-xs text-current/80">
                                                                                        {option
                                                                                            .facility}
                                                                                        {" "}
                                                                                        •
                                                                                        {" "}
                                                                                        {option
                                                                                            .bookedCount}/{option
                                                                                                .maximumCapacity}
                                                                                        {" "}
                                                                                        booked
                                                                                    </p>
                                                                                </button>
                                                                            );
                                                                        },
                                                                    )}
                                                            </div>
                                                        )
                                                        : null}
                                                    {alternatives
                                                        .fullAlternatives
                                                        .length > 0
                                                        ? (
                                                            <div className="flex flex-col gap-2">
                                                                <p className="text-xs font-semibold uppercase tracking-[0.12em] text-secondary/60">
                                                                    Full
                                                                    Alternatives
                                                                </p>
                                                                {alternatives
                                                                    .fullAlternatives
                                                                    .map(
                                                                        (
                                                                            option,
                                                                        ) => {
                                                                            const isSelected =
                                                                                activeCallRecord
                                                                                    .offeredAlternativeClassKey ===
                                                                                option
                                                                                    .classKey;
                                                                            const isAccepted =
                                                                                activeCallRecord
                                                                                    .acceptedAlternativeClassKey ===
                                                                                option
                                                                                    .classKey;
                                                                            return (
                                                                                <button
                                                                                    key={option
                                                                                        .classKey}
                                                                                    type="button"
                                                                                    className={`min-w-0 rounded-2xl border px-4 py-3 text-left text-sm transition ${isSelected
                                                                                        ? "border-primary bg-primary/10 text-primary"
                                                                                        : "border-secondary/20 bg-accent text-secondary hover:bg-secondary/5"
                                                                                        }`}
                                                                                    onClick={() =>
                                                                                        void onSetCallRecord(
                                                                                            activeCallParticipant
                                                                                                .id,
                                                                                            {
                                                                                                offeredAlternativeClassKey:
                                                                                                    isSelected
                                                                                                        ? ""
                                                                                                        : option
                                                                                                            .classKey,
                                                                                                acceptedAlternativeClassKey:
                                                                                                    isSelected
                                                                                                        ? ""
                                                                                                        : isAccepted
                                                                                                            ? option
                                                                                                                .classKey
                                                                                                            : "",
                                                                                            },
                                                                                        )}
                                                                                >
                                                                                    <div className="flex min-w-0 items-start justify-between gap-2">
                                                                                        <p className="min-w-0 break-words font-semibold">
                                                                                            {dayNames[
                                                                                                option
                                                                                                    .dayOfWeek
                                                                                            ] ??
                                                                                                option
                                                                                                    .dayOfWeek}
                                                                                            {" "}
                                                                                            •
                                                                                            {" "}
                                                                                            {option
                                                                                                .eventTime}
                                                                                        </p>
                                                                                        {isAccepted
                                                                                            ? (
                                                                                                <span className="rounded-full border border-success/60 bg-success/10 px-2 py-0.5 text-[0.65rem] font-semibold uppercase tracking-[0.08em] text-success">
                                                                                                    Accepted
                                                                                                </span>
                                                                                            )
                                                                                            : null}
                                                                                    </div>
                                                                                    <p className="mt-1 break-words text-xs text-current/80">
                                                                                        {option
                                                                                            .facility}
                                                                                        {" "}
                                                                                        •
                                                                                        {" "}
                                                                                        {option
                                                                                            .bookedCount}/{option
                                                                                                .maximumCapacity}
                                                                                        {" "}
                                                                                        booked
                                                                                    </p>
                                                                                </button>
                                                                            );
                                                                        },
                                                                    )}
                                                            </div>
                                                        )
                                                        : null}
                                                </>
                                            )}
                                    </div>
                                )}
                        </div>

                        <div className="rounded-2xl border border-secondary/20 bg-bg p-4">
                            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-secondary/70">
                                Accommodation
                            </p>
                            <div className="mt-3 flex gap-2 max-lg:flex-wrap">
                                <button
                                    type="button"
                                    className={`rounded-2xl px-4 py-2 text-sm font-semibold transition max-lg:min-h-11 ${activeCallRecord.status === "voicemail"
                                        ? "bg-header/10 text-header"
                                        : "border border-secondary/20 bg-accent text-secondary"
                                        }`}
                                    onClick={() => void onSetCallRecord(
                                        activeCallParticipant.id,
                                        {
                                            status: "voicemail",
                                            offeredAlternativeClassKey: "",
                                            acceptedAlternativeClassKey: "",
                                        },
                                    )}
                                >
                                    Voicemail
                                </button>
                                <button
                                    type="button"
                                    className={`rounded-2xl px-4 py-2 text-sm font-semibold transition max-lg:min-h-11 ${activeCallRecord
                                        .acceptedAlternativeClassKey
                                        ? "bg-success/10 text-success"
                                        : "border border-secondary/20 bg-accent text-secondary"
                                        }`}
                                    onClick={() => {
                                        const acceptedKey = isPlannedMove
                                            ? selectedClass
                                                .plannedMoveTargetClassKey
                                            : activeCallRecord
                                                .offeredAlternativeClassKey;
                                        if (!isPlannedMove && !acceptedKey) {
                                            return;
                                        }
                                        void onSetCallRecord(
                                            activeCallParticipant.id,
                                            {
                                                offeredAlternativeClassKey:
                                                    acceptedKey,
                                                acceptedAlternativeClassKey:
                                                    acceptedKey,
                                                status:
                                                    "accepted_alternative" as PlannerCallStatus,
                                            },
                                        );
                                    }}
                                    disabled={!isPlannedMove &&
                                        !activeCallRecord
                                            .offeredAlternativeClassKey}
                                >
                                    {isPlannedMove
                                        ? "Accepted Move"
                                        : "Accepted"}
                                </button>
                                <button
                                    type="button"
                                    className={`rounded-2xl px-4 py-2 text-sm font-semibold transition max-lg:min-h-11 ${activeCallRecord.status ===
                                        "declined_alternatives"
                                        ? "bg-danger/10 text-danger"
                                        : "border border-secondary/20 bg-accent text-secondary"
                                        }`}
                                    onClick={() =>
                                        void onSetCallRecord(
                                            activeCallParticipant.id,
                                            {
                                                offeredAlternativeClassKey:
                                                    isPlannedMove
                                                        ? selectedClass
                                                            .plannedMoveTargetClassKey
                                                        : activeCallRecord
                                                            .offeredAlternativeClassKey,
                                                acceptedAlternativeClassKey: "",
                                                status: "declined_alternatives",
                                            },
                                        )}
                                >
                                    {isPlannedMove
                                        ? "Move Not Accepted"
                                        : "Not Accepted"}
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

