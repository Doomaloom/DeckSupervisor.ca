import { dayNames } from "../utils/plannerPresentation";
import type { usePlannerCallModalLogic } from "./PlannerCallModal.logic";

type Props = { model: Extract<ReturnType<typeof usePlannerCallModalLogic>, { view: "ready" }> };

export default function CallScript({ model }: Props) {
    const {
        activeCallParticipant,
        callScriptMode,
        onSetCallScriptMode,
        callerName,
        callerLocationName,
        isPlannedMove,
        selectedClass,
        moveDestination,
        callerPhoneNumber,
    } = model;
    return (
        <div className="rounded-2xl border border-secondary/20 bg-bg p-5">
            <div className="mb-4 flex flex-wrap gap-2">
                <button
                    type="button"
                    className={`rounded-2xl px-4 py-2 text-sm font-semibold transition max-lg:min-h-11 ${
                        callScriptMode === "live"
                            ? "bg-primary text-accent"
                            : "border border-secondary/20 bg-accent text-secondary"
                    }`}
                    onClick={() => onSetCallScriptMode("live")}
                >
                    Live Script
                </button>
                <button
                    type="button"
                    className={`rounded-2xl px-4 py-2 text-sm font-semibold transition max-lg:min-h-11 ${
                        callScriptMode === "voicemail"
                            ? "bg-primary text-accent"
                            : "border border-secondary/20 bg-accent text-secondary"
                    }`}
                    onClick={() => onSetCallScriptMode("voicemail")}
                >
                    Voicemail Script
                </button>
            </div>
            {callScriptMode === "live" ? (
                <div className="space-y-4 text-base leading-8 text-secondary">
                    <p>Hello, am I speaking with the parent or guardian of {activeCallParticipant.name}?</p>
                    <p>
                        Hi, this is {callerName} calling from {callerLocationName} about{" "}
                        {activeCallParticipant.name}
                        {"'"}s swimming lessons.
                    </p>
                    {isPlannedMove ? (
                        <>
                            <p>
                                I{"'"}m calling to let you know that {selectedClass.serviceName}, currently
                                scheduled for {dayNames[selectedClass.dayOfWeek] ?? selectedClass.dayOfWeek}/
                                {selectedClass.eventTime}, is planned to move to {moveDestination}.
                            </p>
                            <p>
                                We wanted to let you know about the updated class arrangement and confirm
                                whether that move works for your child.
                            </p>
                            <div className="rounded-2xl border border-primary/20 bg-primary/5 px-4 py-3 text-base font-semibold text-primary">
                                [Confirm the new time or destination class.]
                            </div>
                            <div className="rounded-2xl border border-success/60 bg-success/10 px-4 py-3">
                                <p className="font-semibold text-success">If They Accept The Move</p>
                                <p className="mt-2 text-success">
                                    Perfect, we{"'"}ll update the registration and you{"'"}ll receive an email
                                    confirmation of the change.
                                </p>
                            </div>
                            <div className="rounded-2xl border border-header/60 bg-header/10 px-4 py-3">
                                <p className="font-semibold text-header">If The Move Does Not Work</p>
                                <p className="mt-2 text-header">
                                    If that option does not work, staff at the centre can help with the next
                                    steps for the registration.
                                </p>
                            </div>
                        </>
                    ) : (
                        <>
                            <p>
                                I{"'"}m calling to let you know that unfortunately {selectedClass.serviceName}
                                , scheduled for {dayNames[selectedClass.dayOfWeek] ?? selectedClass.dayOfWeek}
                                /{selectedClass.eventTime}, has been cancelled due to low registration or
                                staffing changes.
                            </p>
                            <p>
                                We do have some alternative class options available at our centre that may
                                work for your child. If you{"'"}d like, I can go over those options with you
                                now.
                            </p>
                            <div className="rounded-2xl border border-primary/20 bg-primary/5 px-4 py-3 text-base font-semibold text-primary">
                                [Share alternatives.]
                            </div>
                            <div className="rounded-2xl border border-success/60 bg-success/10 px-4 py-3">
                                <p className="font-semibold text-success">If They Accept An Alternative</p>
                                <p className="mt-2 text-success">
                                    I{"'"}m glad we found a suitable alternative, you{"'"}ll receive an email
                                    confirmation of the changes.
                                </p>
                            </div>
                            <div className="rounded-2xl border border-header/60 bg-header/10 px-4 py-3">
                                <p className="font-semibold text-header">If No Alternative Works</p>
                                <p className="mt-2 text-header">
                                    If none of those options work, we will refund the class and the amount
                                    will be added back to your account as account credit.
                                </p>
                            </div>
                        </>
                    )}
                    <p>Do you have any questions?</p>
                </div>
            ) : (
                <p className="whitespace-pre-line text-base leading-8 text-secondary">
                    {isPlannedMove
                        ? `Hello, this is ${callerName} calling from ${callerLocationName} regarding ${activeCallParticipant.name}'s swimming lessons.

I'm calling to let you know that ${selectedClass.serviceName}, currently scheduled for ${
                              dayNames[selectedClass.dayOfWeek] ?? selectedClass.dayOfWeek
                          }/${selectedClass.eventTime}, is planned to move to ${moveDestination}.

Please give us a call back at ${callerPhoneNumber} at your earliest convenience so we can confirm whether that updated class works for your child.

Again, this is ${callerName} from ${callerLocationName}, and our number is ${callerPhoneNumber}. Thank you.`
                        : `Hello, this is ${callerName} calling from ${callerLocationName} regarding ${activeCallParticipant.name}'s swimming lessons.

I'm calling to let you know that unfortunately ${selectedClass.serviceName}, scheduled for ${
                              dayNames[selectedClass.dayOfWeek] ?? selectedClass.dayOfWeek
                          }/${selectedClass.eventTime}, has been cancelled.

We may have alternative class options available at our centre. Please give us a call back at ${callerPhoneNumber} at your earliest convenience so we can review the available options with you.

Again, this is ${callerName} from ${callerLocationName}, and our number is ${callerPhoneNumber}. Thank you.`}
                </p>
            )}
        </div>
    );
}
