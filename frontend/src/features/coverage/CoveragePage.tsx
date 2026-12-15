import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAuth } from "../../app/AuthContext";
import {
    ActionButton,
    Card,
    EmptyState,
    Field,
    Notice,
    PageShell,
    Select,
    TextInput,
} from "../../general-components";
import {
    coverageApi,
    type CoverageHistoryEntry,
    type CoverageRequestItem,
    type SessionDuty,
    type SessionMeeting,
    type SessionShift,
    type SessionShiftsResponse,
} from "../../lib/api/coverage";
import {
    type AccountCapabilities,
    sessionsApi,
    type SwimmingCentre,
    type SwimmingSession,
} from "../../lib/serverApi";
import { formatSessionTermLabel } from "../../shared/session/sessionLabels";
import {
    SWIMMING,
    type WorkflowCapabilities,
} from "../../state/api/accountCapabilities";

export type CoveragePageProps = {
    userId?: string;
    sessionId?: string;
};

type MineState = {
    offers: CoverageRequestItem[];
    active: CoverageRequestItem[];
    arranged: CoverageRequestItem[];
};

type DutyOfferDraft = {
    substituteAccountId: string;
    meetingIds: string[];
    replacesId: string;
};

type ActionBanner = {
    tone: "success" | "warning" | "danger" | "info";
    text: string;
    isConflict?: boolean;
};

function isConflictError(error: unknown): boolean {
    if (typeof error === "object" && error !== null) {
        const status = (error as { status?: unknown }).status;
        if (status === 409) return true;
    }
    const message = error instanceof Error ? error.message : String(error ?? "");
    return /\b409\b|stale|version|conflict/i.test(message);
}

function formatErrorMessage(error: unknown, fallback: string): string {
    if (error instanceof Error && error.message.trim()) {
        return error.message;
    }
    return fallback;
}

function formatRoleLabel(role?: string | null): string {
    if (role === "supervisor") return "Supervisor";
    if (role === "instructor") return "Instructor";
    return "Duty";
}

function computeAccessPreview(item: CoverageRequestItem): {
    start: string;
    end: string;
} {
    if (item.access_start && item.access_end) {
        return { start: item.access_start, end: item.access_end };
    }
    const startMs = Date.parse(item.shift_starts_at);
    const endMs = Date.parse(item.shift_ends_at);
    if (Number.isFinite(startMs) && Number.isFinite(endMs)) {
        const previewStartMs = Math.max(Date.now(), startMs - 30 * 60_000);
        const previewEndMs = endMs + 30 * 60_000;
        return {
            start: new Date(previewStartMs).toISOString(),
            end: new Date(previewEndMs).toISOString(),
        };
    }
    return {
        start: item.shift_starts_at,
        end: item.shift_ends_at,
    };
}

function getAccessWindowStatus(
    item: CoverageRequestItem,
    nowMs: number,
): { label: string; badgeClass: string } {
    const startRaw = item.access_start ?? item.shift_starts_at;
    const endRaw = item.access_end ?? item.shift_ends_at;
    const startMs = Date.parse(startRaw);
    const endMs = Date.parse(endRaw);
    if (Number.isFinite(startMs) && Number.isFinite(endMs)) {
        if (nowMs >= startMs && nowMs < endMs) {
            return {
                label: "In window",
                badgeClass: "border-primary/40 bg-primary/10 text-primary",
            };
        }
        if (nowMs < startMs) {
            return {
                label: `Opens at ${startRaw}`,
                badgeClass: "border-secondary/30 bg-bg text-secondary",
            };
        }
        return {
            label: "Window ended",
            badgeClass: "border-header/40 bg-bg text-header",
        };
    }
    return {
        label: `Opens at ${startRaw}`,
        badgeClass: "border-secondary/30 bg-bg text-secondary",
    };
}

function getCoveredWorkLink(item: CoverageRequestItem): {
    to: string;
    label: string;
} {
    if (item.role_code === "supervisor") {
        return {
            to: item.session_id
                ? `/manage-sessions?session=${encodeURIComponent(item.session_id)}`
                : "/manage-sessions",
            label: "Open covered supervisor work",
        };
    }
    return {
        to: "/instructor",
        label: "Open covered instructor work",
    };
}

function parseShiftDates(raw: string): string[] {
    return raw
        .split(/[\s,]+/)
        .map((part) => part.trim())
        .filter(Boolean);
}

function formatSessionOptionLabel(session: SwimmingSession): string {
    const term = formatSessionTermLabel(
        session.season,
        session.year,
        session.start_date,
    );
    const centre = session.centre_name || session.centre_id;
    return [centre, term, `${session.start_time}–${session.end_time}`]
        .filter(Boolean)
        .join(" · ");
}

function describeContext(item: CoverageRequestItem): string {
    const parts = [
        item.centre_name || item.centre_id,
        item.program_name || item.program_id,
        item.session_label || item.session_id,
    ].filter(Boolean);
    return parts.length > 0 ? parts.join(" · ") : `Duty ${item.duty_id}`;
}

function IncomingOffersSection({
    offers,
    loading,
    error,
    busyId,
    onRetry,
    onAccept,
    onDecline,
}: {
    offers: CoverageRequestItem[] | undefined;
    loading: boolean;
    error: string;
    busyId: string;
    onRetry: () => void;
    onAccept: (item: CoverageRequestItem) => void;
    onDecline: (item: CoverageRequestItem) => void;
}) {
    const pendingOffers = (offers ?? []).filter((o) => o.status === "pending");
    return (
        <section aria-labelledby="incoming-offers-heading" className="flex flex-col gap-3">
            <h2 id="incoming-offers-heading" className="text-xl font-semibold text-secondary">
                Incoming Offers
            </h2>
            {loading && <p role="status">Loading coverage offers…</p>}
            {error && (
                <Notice tone="danger" role="alert">
                    {error}{" "}
                    <ActionButton size="sm" variant="outline" onClick={onRetry}>
                        Retry
                    </ActionButton>
                </Notice>
            )}
            {!loading && !error && pendingOffers.length === 0 && (
                <EmptyState>No pending incoming coverage offers.</EmptyState>
            )}
            {pendingOffers.length > 0 && (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {pendingOffers.map((offer) => {
                        const preview = computeAccessPreview(offer);
                        const isBusy = busyId === offer.id;
                        return (
                            <Card key={offer.id} className="flex flex-col gap-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="rounded-full border border-secondary/30 bg-bg px-3 py-1 text-xs font-semibold text-secondary">
                                        {formatRoleLabel(offer.role_code)}
                                    </span>
                                    <span className="text-xs font-semibold text-secondary/75">
                                        v{offer.version}
                                    </span>
                                </div>
                                <p className="text-sm font-semibold text-secondary">
                                    {describeContext(offer)}
                                </p>
                                <div className="flex flex-col gap-1 text-xs text-secondary/80">
                                    <span>
                                        Shift: {offer.shift_starts_at} – {offer.shift_ends_at}
                                    </span>
                                    <span>
                                        Access window preview: {preview.start} – {preview.end}
                                    </span>
                                    <span>Expires: {offer.expires_at}</span>
                                    {offer.replaces_id && (
                                        <span>Replacement for request {offer.replaces_id}</span>
                                    )}
                                </div>
                                <div className="flex flex-wrap gap-2 pt-1">
                                    <ActionButton
                                        size="sm"
                                        variant="primary"
                                        disabled={isBusy}
                                        onClick={() => onAccept(offer)}
                                    >
                                        Accept
                                    </ActionButton>
                                    <ActionButton
                                        size="sm"
                                        variant="outline"
                                        disabled={isBusy}
                                        onClick={() => onDecline(offer)}
                                    >
                                        Decline
                                    </ActionButton>
                                </div>
                            </Card>
                        );
                    })}
                </div>
            )}
        </section>
    );
}

function ActiveCoverageSection({
    activeItems,
    loading,
    busyId,
    onCancel,
}: {
    activeItems: CoverageRequestItem[] | undefined;
    loading: boolean;
    busyId: string;
    onCancel: (item: CoverageRequestItem) => void;
}) {
    const items = activeItems ?? [];
    const nowMs = Date.now();
    return (
        <section aria-labelledby="active-coverage-heading" className="flex flex-col gap-3">
            <h2 id="active-coverage-heading" className="text-xl font-semibold text-secondary">
                Active Coverage &amp; 30-Minute Access Window
            </h2>
            {!loading && items.length === 0 && (
                <EmptyState>No active or upcoming accepted coverage.</EmptyState>
            )}
            {items.length > 0 && (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {items.map((item) => {
                        const windowStatus = getAccessWindowStatus(item, nowMs);
                        const workLink = getCoveredWorkLink(item);
                        const accessStart = item.access_start ?? item.shift_starts_at;
                        const accessEnd = item.access_end ?? item.shift_ends_at;
                        const isBusy = busyId === item.id;
                        return (
                            <Card key={item.id} className="flex flex-col gap-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="rounded-full border border-secondary/30 bg-bg px-3 py-1 text-xs font-semibold text-secondary">
                                        {formatRoleLabel(item.role_code)}
                                    </span>
                                    <span
                                        className={`rounded-full border px-3 py-1 text-xs font-semibold ${windowStatus.badgeClass}`}
                                    >
                                        {windowStatus.label}
                                    </span>
                                </div>
                                <p className="text-sm font-semibold text-secondary">
                                    {describeContext(item)}
                                </p>
                                <div className="flex flex-col gap-1 text-xs text-secondary/80">
                                    <span>
                                        Access window: {accessStart} – {accessEnd}
                                    </span>
                                    <span>
                                        Shift: {item.shift_starts_at} – {item.shift_ends_at} (v{item.version})
                                    </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-3 pt-1">
                                    <Link
                                        to={workLink.to}
                                        className="rounded-2xl bg-primary px-3 py-1.5 text-sm font-semibold text-white transition hover:bg-secondary"
                                    >
                                        {workLink.label}
                                    </Link>
                                    <ActionButton
                                        size="sm"
                                        variant="outline"
                                        disabled={isBusy}
                                        onClick={() => onCancel(item)}
                                    >
                                        Cancel before start
                                    </ActionButton>
                                </div>
                            </Card>
                        );
                    })}
                </div>
            )}
        </section>
    );
}

function OutgoingArrangedSection({
    arranged,
    loading,
    busyId,
    onCancel,
}: {
    arranged: CoverageRequestItem[] | undefined;
    loading: boolean;
    busyId: string;
    onCancel: (item: CoverageRequestItem) => void;
}) {
    const items = arranged ?? [];
    return (
        <section aria-labelledby="outgoing-arranged-heading" className="flex flex-col gap-3">
            <h2 id="outgoing-arranged-heading" className="text-xl font-semibold text-secondary">
                Outgoing Arranged Offers
            </h2>
            {!loading && items.length === 0 && (
                <EmptyState>No outgoing arranged coverage offers.</EmptyState>
            )}
            {items.length > 0 && (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {items.map((item) => {
                        const cancellable =
                            item.status === "pending" || item.status === "accepted";
                        const isBusy = busyId === item.id;
                        return (
                            <Card key={item.id} className="flex flex-col gap-2">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-sm font-semibold text-secondary">
                                        {formatRoleLabel(item.role_code)} · {item.status}
                                    </span>
                                    <span className="text-xs font-semibold text-secondary/75">
                                        v{item.version}
                                    </span>
                                </div>
                                <p className="text-xs text-secondary/80">
                                    Substitute: {item.substitute_account_id}
                                </p>
                                <p className="text-xs text-secondary/80">
                                    Shift: {item.shift_starts_at} – {item.shift_ends_at}
                                </p>
                                {cancellable && (
                                    <div className="pt-1">
                                        <ActionButton
                                            size="sm"
                                            variant="outline"
                                            disabled={isBusy}
                                            onClick={() => onCancel(item)}
                                        >
                                            Cancel
                                        </ActionButton>
                                    </div>
                                )}
                            </Card>
                        );
                    })}
                </div>
            )}
        </section>
    );
}

function DutyCard({
    duty,
    shift,
    shiftMeetings,
    dutyRequests,
    isSupervisor,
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
    isSupervisor: boolean;
    draft: DutyOfferDraft;
    busyKey: string;
    onDraftChange: (next: DutyOfferDraft) => void;
    onOffer: (dutyId: string) => void;
    onRevoke: (req: CoverageRequestItem) => void;
    onStartReplacement: (dutyId: string, requestId: string) => void;
}) {
    const eligibleMeetings =
        duty.role_code === "instructor"
            ? shiftMeetings.filter(
                  (m) =>
                      !m.session_instructor_id ||
                      !duty.session_instructor_id ||
                      m.session_instructor_id === duty.session_instructor_id,
              )
            : [];
    const canOffer =
        !shift.cancelled_at &&
        !duty.cancelled_at &&
        (isSupervisor || duty.can_offer !== false);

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
                            isSupervisor &&
                            (req.status === "pending" || req.status === "accepted");
                        const replaceable = isSupervisor && req.status === "accepted";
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
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_auto] md:items-end">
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

function SessionShiftsSection({
    isSupervisor,
    sessions,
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
    isSupervisor: boolean;
    sessions: SwimmingSession[];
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
    return (
        <section aria-labelledby="session-shifts-heading" className="flex flex-col gap-4">
            <h2 id="session-shifts-heading" className="text-xl font-semibold text-secondary">
                Session Shifts &amp; Offer Coverage
            </h2>

            {isSupervisor && (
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
                                    {formatSessionOptionLabel(session)}
                                </option>
                            ))}
                        </Select>
                    </Field>

                    {selectedSessionId && (
                        <form
                            onSubmit={onMaterialise}
                            className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_auto] md:items-end"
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
            )}

            {!isSupervisor && selectedSessionId && (
                <p className="text-sm font-medium text-secondary/80">
                    Viewing shifts for session {selectedSessionId}
                </p>
            )}

            {!selectedSessionId && (
                <EmptyState>
                    Select a session or open with ?session=&lt;id&gt; to view shifts and offer coverage.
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
                                        · {shiftMeetings.length} meeting(s) · {shiftDuties.length} duty/duties
                                    </span>
                                </div>
                                {isSupervisor && !shift.cancelled_at && (
                                    <ActionButton
                                        size="sm"
                                        variant="danger"
                                        disabled={busyKey === `cancel-shift:${shift.id}`}
                                        onClick={() => onCancelShift(shift.id)}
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
                                        const dutyRequests = sessionDetail.requests.filter(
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
                                                isSupervisor={isSupervisor}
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

function CoverageHistorySection({
    centres,
    programId,
    centreId,
    fromDate,
    toDate,
    onProgramIdChange,
    onCentreIdChange,
    onFromDateChange,
    onToDateChange,
    onLoadHistory,
    entries,
    loading,
    error,
}: {
    centres: SwimmingCentre[];
    programId: string;
    centreId: string;
    fromDate: string;
    toDate: string;
    onProgramIdChange: (v: string) => void;
    onCentreIdChange: (v: string) => void;
    onFromDateChange: (v: string) => void;
    onToDateChange: (v: string) => void;
    onLoadHistory: (event: FormEvent) => void;
    entries: CoverageHistoryEntry[] | undefined;
    loading: boolean;
    error: string;
}) {
    return (
        <section aria-labelledby="coverage-history-heading" className="flex flex-col gap-4">
            <h2 id="coverage-history-heading" className="text-xl font-semibold text-secondary">
                Coverage History
            </h2>

            <Card>
                <form
                    onSubmit={onLoadHistory}
                    className="grid grid-cols-1 gap-3 md:grid-cols-5 md:items-end"
                >
                    <Field label="Program ID">
                        <TextInput
                            value={programId}
                            onChange={(e) => onProgramIdChange(e.target.value)}
                        />
                    </Field>
                    <Field label="Centre">
                        <Select
                            aria-label="History centre"
                            value={centreId}
                            onChange={(e) => onCentreIdChange(e.target.value)}
                        >
                            <option value="">All centres</option>
                            {centres.map((c) => (
                                <option key={c.id} value={c.id}>
                                    {c.name}
                                </option>
                            ))}
                        </Select>
                    </Field>
                    <Field label="From">
                        <TextInput
                            type="date"
                            value={fromDate}
                            onChange={(e) => onFromDateChange(e.target.value)}
                        />
                    </Field>
                    <Field label="To">
                        <TextInput
                            type="date"
                            value={toDate}
                            onChange={(e) => onToDateChange(e.target.value)}
                        />
                    </Field>
                    <ActionButton type="submit" variant="secondary" disabled={loading}>
                        Load history
                    </ActionButton>
                </form>
            </Card>

            {loading && <p role="status">Loading coverage history…</p>}
            {error && (
                <Notice tone="danger" role="alert">
                    {error}
                </Notice>
            )}
            {!loading && !error && (!entries || entries.length === 0) && (
                <EmptyState>No coverage history events match the current filters.</EmptyState>
            )}
            {!loading && entries && entries.length > 0 && (
                <Card className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs text-secondary">
                        <thead>
                            <tr className="border-b border-secondary/20">
                                <th className="py-2 pr-3 font-semibold">Timestamp</th>
                                <th className="py-2 pr-3 font-semibold">Action</th>
                                <th className="py-2 pr-3 font-semibold">Role</th>
                                <th className="py-2 pr-3 font-semibold">Status</th>
                                <th className="py-2 pr-3 font-semibold">Version</th>
                                <th className="py-2 pr-3 font-semibold">Actor</th>
                                <th className="py-2 font-semibold">Shift Window</th>
                            </tr>
                        </thead>
                        <tbody>
                            {entries.map((entry) => (
                                <tr
                                    key={`${entry.request_id}-${entry.event_id}`}
                                    className="border-b border-secondary/10 last:border-b-0"
                                >
                                    <td className="py-2 pr-3">{entry.event_at}</td>
                                    <td className="py-2 pr-3 font-semibold">
                                        {entry.event_action}
                                    </td>
                                    <td className="py-2 pr-3">
                                        {formatRoleLabel(entry.role_code)}
                                    </td>
                                    <td className="py-2 pr-3">{entry.status}</td>
                                    <td className="py-2 pr-3">
                                        v{entry.event_version} (current v{entry.version})
                                    </td>
                                    <td className="py-2 pr-3">{entry.actor_capacity}</td>
                                    <td className="py-2">
                                        {entry.shift_starts_at} – {entry.shift_ends_at}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </Card>
            )}
        </section>
    );
}

function CoverageWorkspace({
    userId,
    initialSessionId,
    workflowCapabilities,
}: {
    userId: string;
    initialSessionId: string;
    capabilities?: AccountCapabilities;
    workflowCapabilities: WorkflowCapabilities;
}) {
    const isSupervisor = workflowCapabilities.supervisor;

    const [banner, setBanner] = useState<ActionBanner | null>(null);
    const [busyKey, setBusyKey] = useState("");

    const [mineData, setMineData] = useState<MineState>();
    const [mineLoading, setMineLoading] = useState(true);
    const [mineError, setMineError] = useState("");
    const [mineTick, setMineTick] = useState(0);

    const [sessions, setSessions] = useState<SwimmingSession[]>([]);
    const [centres, setCentres] = useState<SwimmingCentre[]>([]);
    const [selectedSessionId, setSelectedSessionId] = useState(initialSessionId);

    useEffect(() => {
        if (initialSessionId) {
            setSelectedSessionId(initialSessionId);
        }
    }, [initialSessionId]);
    const [sessionDetail, setSessionDetail] = useState<SessionShiftsResponse>();
    const [detailLoading, setDetailLoading] = useState(false);
    const [detailError, setDetailError] = useState("");
    const [detailTick, setDetailTick] = useState(0);

    const [datesInput, setDatesInput] = useState("");
    const [dutyDrafts, setDutyDrafts] = useState<Record<string, DutyOfferDraft>>({});

    const [historyProgramId, setHistoryProgramId] = useState(SWIMMING);
    const [historyCentreId, setHistoryCentreId] = useState("");
    const [historyFrom, setHistoryFrom] = useState("");
    const [historyTo, setHistoryTo] = useState("");
    const [historyEntries, setHistoryEntries] = useState<CoverageHistoryEntry[]>();
    const [historyLoading, setHistoryLoading] = useState(false);
    const [historyError, setHistoryError] = useState("");
    const [historyTick, setHistoryTick] = useState(0);

    useEffect(() => {
        let active = true;
        setMineLoading(true);
        setMineError("");
        coverageApi
            .mine()
            .then((res) => {
                if (!active) return;
                setMineData({
                    offers: res?.offers ?? [],
                    active: res?.active ?? [],
                    arranged: res?.arranged ?? [],
                });
            })
            .catch((err) => {
                if (!active) return;
                setMineError(formatErrorMessage(err, "Could not load coverage items."));
            })
            .finally(() => {
                if (active) setMineLoading(false);
            });
        return () => {
            active = false;
        };
    }, [userId, mineTick]);

    useEffect(() => {
        if (!isSupervisor) {
            setSessions([]);
            setCentres([]);
            return;
        }
        let active = true;
        sessionsApi
            .mine()
            .then((res) => {
                if (!active) return;
                const activeSessions = (res?.sessions ?? []).filter((s) => !s.archived_at);
                setSessions(activeSessions);
                setCentres(res?.centres ?? []);
                setSelectedSessionId((current) =>
                    current || activeSessions[0]?.id || ""
                );
            })
            .catch(() => {
                if (!active) return;
                setSessions([]);
                setCentres([]);
            });
        return () => {
            active = false;
        };
    }, [isSupervisor, userId]);

    useEffect(() => {
        if (!selectedSessionId) {
            setSessionDetail(undefined);
            setDetailError("");
            setDetailLoading(false);
            return;
        }
        let active = true;
        setDetailLoading(true);
        setDetailError("");
        coverageApi
            .sessionShifts(selectedSessionId)
            .then((res) => {
                if (!active) return;
                setSessionDetail({
                    shifts: res?.shifts ?? [],
                    meetings: res?.meetings ?? [],
                    duties: res?.duties ?? [],
                    requests: res?.requests ?? [],
                });
            })
            .catch((err) => {
                if (!active) return;
                setDetailError(
                    formatErrorMessage(err, "Could not load session shifts."),
                );
            })
            .finally(() => {
                if (active) setDetailLoading(false);
            });
        return () => {
            active = false;
        };
    }, [selectedSessionId, userId, detailTick]);

    const loadHistory = useCallback(
        async (isStillActive: () => boolean) => {
            if (!isSupervisor || !historyProgramId.trim()) return;
            setHistoryLoading(true);
            setHistoryError("");
            try {
                const res = await coverageApi.history({
                    programId: historyProgramId.trim(),
                    centreId: historyCentreId || undefined,
                    from: historyFrom || undefined,
                    to: historyTo || undefined,
                });
                if (!isStillActive()) return;
                setHistoryEntries(res?.history ?? []);
            } catch (err) {
                if (!isStillActive()) return;
                setHistoryError(
                    formatErrorMessage(err, "Could not load coverage history."),
                );
            } finally {
                if (isStillActive()) setHistoryLoading(false);
            }
        },
        [isSupervisor, historyProgramId, historyCentreId, historyFrom, historyTo],
    );

    useEffect(() => {
        if (!isSupervisor) {
            setHistoryEntries(undefined);
            setHistoryError("");
            return;
        }
        let active = true;
        void loadHistory(() => active);
        return () => {
            active = false;
        };
    }, [isSupervisor, userId, historyTick, loadHistory]);

    const reloadAll = useCallback(() => {
        setMineTick((n) => n + 1);
        setDetailTick((n) => n + 1);
        if (isSupervisor) {
            setHistoryTick((n) => n + 1);
        }
    }, [isSupervisor]);

    const handleRequestFailure = useCallback(
        (err: unknown, fallback: string) => {
            if (isConflictError(err)) {
                setBanner({
                    tone: "warning",
                    text: "This coverage request changed before your action completed (409 stale version). Reloaded latest data — please review and try again.",
                    isConflict: true,
                });
                reloadAll();
                return;
            }
            setBanner({
                tone: "danger",
                text: formatErrorMessage(err, fallback),
            });
        },
        [reloadAll],
    );

    const handleAccept = async (item: CoverageRequestItem) => {
        setBusyKey(item.id);
        setBanner(null);
        try {
            await coverageApi.accept(item.id, item.version);
            setBanner({ tone: "success", text: "Coverage offer accepted." });
            reloadAll();
        } catch (err) {
            handleRequestFailure(err, "Could not accept coverage offer.");
        } finally {
            setBusyKey("");
        }
    };

    const handleDecline = async (item: CoverageRequestItem) => {
        setBusyKey(item.id);
        setBanner(null);
        try {
            await coverageApi.decline(item.id, item.version);
            setBanner({ tone: "info", text: "Coverage offer declined." });
            reloadAll();
        } catch (err) {
            handleRequestFailure(err, "Could not decline coverage offer.");
        } finally {
            setBusyKey("");
        }
    };

    const handleCancel = async (item: CoverageRequestItem) => {
        setBusyKey(item.id);
        setBanner(null);
        try {
            await coverageApi.cancel(item.id, item.version);
            setBanner({ tone: "info", text: "Coverage request cancelled." });
            reloadAll();
        } catch (err) {
            handleRequestFailure(err, "Could not cancel coverage request.");
        } finally {
            setBusyKey("");
        }
    };

    const handleRevoke = async (item: CoverageRequestItem) => {
        setBusyKey(item.id);
        setBanner(null);
        try {
            await coverageApi.revoke(item.id, item.version);
            setBanner({ tone: "warning", text: "Coverage revoked by manager." });
            reloadAll();
        } catch (err) {
            handleRequestFailure(err, "Could not revoke coverage request.");
        } finally {
            setBusyKey("");
        }
    };

    const handleMaterialise = async (event: FormEvent) => {
        event.preventDefault();
        if (!selectedSessionId) return;
        const dates = parseShiftDates(datesInput);
        if (dates.length === 0) return;
        setBusyKey("materialise");
        setBanner(null);
        try {
            const res = await coverageApi.materialiseShifts(selectedSessionId, dates);
            setDatesInput("");
            setBanner({
                tone: "success",
                text: `Materialised ${res?.created ?? 0} shift(s).`,
            });
            reloadAll();
        } catch (err) {
            handleRequestFailure(err, "Could not materialise shifts.");
        } finally {
            setBusyKey("");
        }
    };

    const handleCancelShift = async (shiftId: string) => {
        setBusyKey(`cancel-shift:${shiftId}`);
        setBanner(null);
        try {
            await coverageApi.cancelShift(shiftId);
            setBanner({ tone: "info", text: "Shift cancelled." });
            reloadAll();
        } catch (err) {
            handleRequestFailure(err, "Could not cancel shift.");
        } finally {
            setBusyKey("");
        }
    };

    const handleOfferCoverage = async (dutyId: string) => {
        const draft = dutyDrafts[dutyId];
        if (!draft || !draft.substituteAccountId.trim()) return;
        setBusyKey(`offer:${dutyId}`);
        setBanner(null);
        try {
            await coverageApi.offer(dutyId, {
                substitute_account_id: draft.substituteAccountId.trim(),
                ...(draft.meetingIds.length > 0
                    ? { meeting_ids: draft.meetingIds }
                    : {}),
                ...(draft.replacesId ? { replaces_id: draft.replacesId } : {}),
            });
            setDutyDrafts((prev) => ({
                ...prev,
                [dutyId]: { substituteAccountId: "", meetingIds: [], replacesId: "" },
            }));
            setBanner({ tone: "success", text: "Coverage offer sent." });
            reloadAll();
        } catch (err) {
            handleRequestFailure(err, "Could not offer coverage.");
        } finally {
            setBusyKey("");
        }
    };

    const handleStartReplacement = (dutyId: string, requestId: string) => {
        setDutyDrafts((prev) => ({
            ...prev,
            [dutyId]: {
                substituteAccountId: prev[dutyId]?.substituteAccountId ?? "",
                meetingIds: prev[dutyId]?.meetingIds ?? [],
                replacesId: requestId,
            },
        }));
    };

    return (
        <PageShell maxWidth="6xl" data-testid="coverage-page">
            <header className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h1 className="text-2xl font-bold text-secondary">
                        Session Sharing &amp; Coverage
                    </h1>
                    <p className="text-sm text-secondary/75">
                        Review coverage offers, 30-minute access windows, shift duties, and audit history.
                    </p>
                </div>
                <ActionButton size="sm" variant="outline" onClick={reloadAll}>
                    Reload
                </ActionButton>
            </header>

            {banner && (
                <Notice tone={banner.tone} role="alert">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>{banner.text}</span>
                        {banner.isConflict && (
                            <ActionButton size="sm" variant="outline" onClick={reloadAll}>
                                Reload latest
                            </ActionButton>
                        )}
                    </div>
                </Notice>
            )}

            <IncomingOffersSection
                offers={mineData?.offers}
                loading={mineLoading}
                error={mineError}
                busyId={busyKey}
                onRetry={() => setMineTick((n) => n + 1)}
                onAccept={handleAccept}
                onDecline={handleDecline}
            />

            <ActiveCoverageSection
                activeItems={mineData?.active}
                loading={mineLoading}
                busyId={busyKey}
                onCancel={handleCancel}
            />

            <OutgoingArrangedSection
                arranged={mineData?.arranged}
                loading={mineLoading}
                busyId={busyKey}
                onCancel={handleCancel}
            />

            <SessionShiftsSection
                isSupervisor={isSupervisor}
                sessions={sessions}
                selectedSessionId={selectedSessionId}
                onSelectSession={setSelectedSessionId}
                sessionDetail={sessionDetail}
                loadingDetail={detailLoading}
                detailError={detailError}
                datesInput={datesInput}
                onDatesInputChange={setDatesInput}
                onMaterialise={handleMaterialise}
                onCancelShift={handleCancelShift}
                dutyDrafts={dutyDrafts}
                onDutyDraftChange={(dutyId, next) =>
                    setDutyDrafts((prev) => ({ ...prev, [dutyId]: next }))
                }
                onOfferCoverage={handleOfferCoverage}
                onRevokeRequest={handleRevoke}
                onStartReplacement={handleStartReplacement}
                busyKey={busyKey}
            />

            {isSupervisor && (
                <CoverageHistorySection
                    centres={centres}
                    programId={historyProgramId}
                    centreId={historyCentreId}
                    fromDate={historyFrom}
                    toDate={historyTo}
                    onProgramIdChange={setHistoryProgramId}
                    onCentreIdChange={setHistoryCentreId}
                    onFromDateChange={setHistoryFrom}
                    onToDateChange={setHistoryTo}
                    onLoadHistory={(e) => {
                        e.preventDefault();
                        setHistoryTick((n) => n + 1);
                    }}
                    entries={historyEntries}
                    loading={historyLoading}
                    error={historyError}
                />
            )}
        </PageShell>
    );
}

export function CoveragePage({
    userId: propUserId,
    sessionId: propSessionId,
}: CoveragePageProps = {}) {
    const { user, capabilities, workflowCapabilities, loading } = useAuth();
    const [searchParams] = useSearchParams();

    const effectiveUserId = propUserId ?? user?.id ?? "";
    const initialSessionId = propSessionId ?? searchParams.get("session") ?? "";

    if (loading && !propUserId) {
        return (
            <PageShell maxWidth="6xl">
                <p role="status">Loading coverage…</p>
            </PageShell>
        );
    }

    if (!effectiveUserId) {
        return (
            <PageShell maxWidth="6xl">
                <EmptyState title="Sign in required">
                    Sign in to view coverage offers, access windows, and shift duties.
                </EmptyState>
            </PageShell>
        );
    }

    return (
        <CoverageWorkspace
            key={effectiveUserId}
            userId={effectiveUserId}
            initialSessionId={initialSessionId}
            capabilities={capabilities}
            workflowCapabilities={workflowCapabilities}
        />
    );
}

export default CoveragePage;
