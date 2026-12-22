import { ActionButton, Card, Field, TextInput } from "../../general-components";
import {
    type CoverageRequestItem,
    type SessionDuty,
    type SessionMeeting,
    type SessionShift,
} from "../../lib/serverApi";
import { type DutyOfferDraft, formatRoleLabel } from "./coverageSchedule";

export function DutyCard({
    duty,
    shift,
    shiftMeetings,
    dutyRequests,
    draft,
    busyKey,
    onDraftChange,
    onOffer,
    onRevoke,
    onStartReplacement,
}: {
    duty: SessionDuty;
    shift: SessionShift;
    shiftMeetings: SessionMeeting[];
    dutyRequests: CoverageRequestItem[];
    draft: DutyOfferDraft;
    busyKey: string;
    onDraftChange: (next: DutyOfferDraft) => void;
    onOffer: (dutyId: string) => void;
    onRevoke: (req: CoverageRequestItem) => void;
    onStartReplacement: (dutyId: string, requestId: string) => void;
}) {
    const eligibleMeetings =
        duty.role_code === "instructor"
            ? shiftMeetings.filter((m) =>
                  duty.session_instructor_id &&
                  m.session_instructor_id === duty.session_instructor_id
              )
            : [];
    const canOffer = duty.can_offer && !shift.cancelled_at && !duty.cancelled_at;

    const toggleMeeting = (meetingId: string) => {
        const exists = draft.meetingIds.includes(meetingId);
        onDraftChange({
            ...draft,
            meetingIds: exists
                ? draft.meetingIds.filter((id) => id !== meetingId)
                : [...draft.meetingIds, meetingId],
        });
    };

    return (
        <Card variant="subtle" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-secondary">
                        {formatRoleLabel(duty.role_code)} Duty
                    </span>
                    {duty.display_name && (
                        <span className="text-sm text-secondary/80">
                            ({duty.display_name})
                        </span>
                    )}
                    <span className="text-xs text-secondary/70">ID: {duty.id}</span>
                </div>
                {duty.cancelled_at && (
                    <span className="rounded-full border border-danger/30 bg-danger/10 px-2.5 py-0.5 text-xs font-semibold text-danger">
                        Cancelled
                    </span>
                )}
            </div>

            {dutyRequests.length > 0 && (
                <div className="flex flex-col gap-2">
                    <p className="text-xs font-semibold uppercase tracking-wide text-secondary/70">
                        Coverage requests
                    </p>
                    {dutyRequests.map((req) => {
                        const revocable =
                            duty.can_manage &&
                            (req.status === "pending" || req.status === "accepted");
                        const replaceable = duty.can_manage && canOffer && req.status === "accepted";
                        const isBusy = busyKey === req.id;
                        return (
                            <div
                                key={req.id}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-secondary/20 bg-accent px-3 py-2 text-xs text-secondary"
                            >
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-semibold">
                                        {req.status} (v{req.version})
                                    </span>
                                    <span>Substitute: {req.substitute_account_id}</span>
                                    {req.replaces_id && (
                                        <span>Replaces: {req.replaces_id}</span>
                                    )}
                                </div>
                                <div className="flex flex-wrap gap-2">
                                    {replaceable && (
                                        <ActionButton
                                            size="sm"
                                            variant="outline"
                                            disabled={isBusy}
                                            onClick={() =>
                                                onStartReplacement(duty.id, req.id)
                                            }
                                        >
                                            Offer replacement
                                        </ActionButton>
                                    )}
                                    {revocable && (
                                        <ActionButton
                                            size="sm"
                                            variant="danger"
                                            disabled={isBusy}
                                            onClick={() => onRevoke(req)}
                                        >
                                            Revoke / Intervene
                                        </ActionButton>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {canOffer && (
                <div className="flex flex-col gap-3 rounded-xl border border-secondary/15 bg-accent p-3">
                    {draft.replacesId && (
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-secondary">
                            <span>Offering replacement for request {draft.replacesId}</span>
                            <ActionButton
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                    onDraftChange({ ...draft, replacesId: "" })
                                }
                            >
                                Clear replacement
                            </ActionButton>
                        </div>
                    )}
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
                        <Field label="Substitute account ID">
                            <TextInput
                                aria-label={`Substitute account ID for ${duty.id}`}
                                placeholder="Substitute account UUID"
                                value={draft.substituteAccountId}
                                onChange={(e) =>
                                    onDraftChange({
                                        ...draft,
                                        substituteAccountId: e.target.value,
                                    })
                                }
                            />
                        </Field>
                        <ActionButton
                            size="sm"
                            variant="primary"
                            disabled={
                                busyKey === `offer:${duty.id}` ||
                                !draft.substituteAccountId.trim()
                            }
                            onClick={() => onOffer(duty.id)}
                        >
                            Offer coverage
                        </ActionButton>
                    </div>
                    {eligibleMeetings.length > 0 && (
                        <fieldset className="flex flex-col gap-1.5">
                            <legend className="text-xs font-semibold text-secondary/80">
                                Specific meetings (optional — leave unchecked to cover all)
                            </legend>
                            <div className="flex flex-wrap gap-3">
                                {eligibleMeetings.map((meeting) => {
                                    const checked = draft.meetingIds.includes(meeting.id);
                                    const labelText = [
                                        meeting.class_code || meeting.class_id,
                                        meeting.class_level,
                                        meeting.lesson_date,
                                        `${meeting.starts_at}–${meeting.ends_at}`,
                                    ]
                                        .filter(Boolean)
                                        .join(" · ");
                                    return (
                                        <label
                                            key={meeting.id}
                                            className="flex items-center gap-1.5 text-xs text-secondary"
                                        >
                                            <input
                                                type="checkbox"
                                                checked={checked}
                                                onChange={() => toggleMeeting(meeting.id)}
                                            />
                                            <span>{labelText}</span>
                                        </label>
                                    );
                                })}
                            </div>
                        </fieldset>
                    )}
                </div>
            )}
        </Card>
    );
}
