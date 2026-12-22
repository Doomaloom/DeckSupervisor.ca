import { type FormEvent } from "react";
import { ActionButton, Card, EmptyState, Field, Notice, Select, TextInput } from "../../general-components";
import { type CoverageRequestItem, type SessionShiftsResponse } from "../../lib/serverApi";
import { type SessionOption, type DutyOfferDraft, parseShiftDates } from "./coverageSchedule";
import { DutyCard } from "./DutyCard";

export function SessionShiftsSection({
    sessions,
    sessionsError,
    selectedSessionId,
    onSelectSession,
    sessionDetail,
    loadingDetail,
    detailError,
    datesInput,
    onDatesInputChange,
    onMaterialise,
    onCancelShift,
    dutyDrafts,
    onDutyDraftChange,
    onOfferCoverage,
    onRevokeRequest,
    onStartReplacement,
    busyKey,
}: {
    sessions: SessionOption[];
    sessionsError: string;
    selectedSessionId: string;
    onSelectSession: (sessionId: string) => void;
    sessionDetail: SessionShiftsResponse | undefined;
    loadingDetail: boolean;
    detailError: string;
    datesInput: string;
    onDatesInputChange: (val: string) => void;
    onMaterialise: (event: FormEvent) => void;
    onCancelShift: (shiftId: string) => void;
    dutyDrafts: Record<string, DutyOfferDraft>;
    onDutyDraftChange: (dutyId: string, next: DutyOfferDraft) => void;
    onOfferCoverage: (dutyId: string) => void;
    onRevokeRequest: (req: CoverageRequestItem) => void;
    onStartReplacement: (dutyId: string, requestId: string) => void;
    busyKey: string;
}) {
    const canManageSession = sessions.some((session) =>
        session.id === selectedSessionId && session.canManage
    );
    return (
        <section aria-labelledby="session-shifts-heading" className="flex flex-col gap-4">
            <h2 id="session-shifts-heading" className="text-xl font-semibold text-secondary">
                Session Shifts &amp; Offer Coverage
            </h2>

            {sessionsError && <Notice tone="danger" role="alert">{sessionsError}</Notice>}
            <Card className="flex flex-col gap-4">
                <Field label="Session">
                    <Select
                        aria-label="Session"
                        value={selectedSessionId}
                        onChange={(e) => onSelectSession(e.target.value)}
                    >
                        <option value="">Select a session</option>
                        {sessions.map((session) => (
                            <option key={session.id} value={session.id}>
                                {session.label}
                            </option>
                        ))}
                    </Select>
                </Field>

                {canManageSession && (
                    <form
                        onSubmit={onMaterialise}
                        className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end"
                    >
                        <Field label="Shift dates (YYYY-MM-DD, comma-separated)">
                            <TextInput
                                placeholder="2026-06-01, 2026-06-08"
                                value={datesInput}
                                onChange={(e) => onDatesInputChange(e.target.value)}
                            />
                        </Field>
                        <ActionButton
                            type="submit"
                            variant="primary"
                            disabled={
                                busyKey === "materialise" ||
                                parseShiftDates(datesInput).length === 0
                            }
                        >
                            Materialise shifts
                        </ActionButton>
                    </form>
                )}
            </Card>

            {!selectedSessionId && (
                <EmptyState>
                    Select a session to view shifts and arrange coverage.
                </EmptyState>
            )}

            {selectedSessionId && loadingDetail && (
                <p role="status">Loading session shifts…</p>
            )}

            {selectedSessionId && detailError && (
                <Notice tone="danger" role="alert">
                    {detailError}
                </Notice>
            )}

            {selectedSessionId &&
                !loadingDetail &&
                !detailError &&
                sessionDetail &&
                sessionDetail.shifts.length === 0 && (
                    <EmptyState>No shifts materialised for this session yet.</EmptyState>
                )}

            {selectedSessionId &&
                sessionDetail &&
                sessionDetail.shifts.map((shift) => {
                    const shiftMeetings = sessionDetail.meetings.filter(
                        (m) => m.shift_id === shift.id,
                    );
                    const shiftDuties = sessionDetail.duties.filter(
                        (d) => d.shift_id === shift.id,
                    );
                    return (
                        <Card key={shift.id} className="flex flex-col gap-4">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-col gap-0.5">
                                    <span className="text-base font-semibold text-secondary">
                                        Shift {shift.starts_at} – {shift.ends_at}
                                    </span>
                                    <span className="text-xs text-secondary/75">
                                        {shift.cancelled_at
                                            ? `Cancelled at ${shift.cancelled_at}`
                                            : "Scheduled"}{" "}
                                        · Meetings in this session ({shiftMeetings.length}) · Duties ({shiftDuties.length})
                                    </span>
                                </div>
                                {shift.can_cancel && !shift.cancelled_at &&
                                    shift.affected_sessions != null && shift.affected_requests != null && (
                                    <ActionButton
                                        size="sm"
                                        variant="danger"
                                        disabled={busyKey === `cancel-shift:${shift.id}`}
                                        onClick={() => {
                                            const message = [
                                                `Cancel the entire shift from ${shift.starts_at} to ${shift.ends_at}?`,
                                                `This affects ${shift.affected_sessions} session${shift.affected_sessions === 1 ? "" : "s"}.`,
                                                `This revokes ${shift.affected_requests} pending or accepted coverage request${shift.affected_requests === 1 ? "" : "s"}.`,
                                                "This cannot be undone.",
                                            ].join("\n");
                                            if (window.confirm(message)) onCancelShift(shift.id);
                                        }}
                                    >
                                        Cancel shift
                                    </ActionButton>
                                )}
                            </div>

                            {shiftDuties.length === 0 ? (
                                <EmptyState>No duties recorded on this shift.</EmptyState>
                            ) : (
                                <div className="flex flex-col gap-3">
                                    {shiftDuties.map((duty) => {
                                        const dutyRequests = sessionDetail.coverage_requests.filter(
                                            (r) => r.duty_id === duty.id,
                                        );
                                        const draft = dutyDrafts[duty.id] ?? {
                                            substituteAccountId: "",
                                            meetingIds: [],
                                            replacesId: "",
                                        };
                                        return (
                                            <DutyCard
                                                key={duty.id}
                                                duty={duty}
                                                shift={shift}
                                                shiftMeetings={shiftMeetings}
                                                dutyRequests={dutyRequests}
                                                draft={draft}
                                                busyKey={busyKey}
                                                onDraftChange={(next) =>
                                                    onDutyDraftChange(duty.id, next)
                                                }
                                                onOffer={onOfferCoverage}
                                                onRevoke={onRevokeRequest}
                                                onStartReplacement={onStartReplacement}
                                            />
                                        );
                                    })}
                                </div>
                            )}
                        </Card>
                    );
                })}
        </section>
    );
}
