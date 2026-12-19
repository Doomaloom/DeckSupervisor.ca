import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAuth } from "../../app/providers/AuthContext";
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
    type CoverageFamily,
    type CoverageMineItem,
    type MyCoverageResponse,
    type CoverageRequestItem,
    type SessionDuty,
    type SessionMeeting,
    type SessionShift,
    type SessionShiftsResponse,
    type VacancyEntry,
    fetchInstructorSessions,
    sessionsApi,
    type SwimmingCentre,
    type SwimmingSession,
} from "../../lib/serverApi";
import { useOptionalInstructorSession } from "../instructor/session/InstructorSessionContext";
import { sessionLabel } from "../../shared/session/instructorSessionLabels";
import { formatSessionTermLabel } from "../../shared/session/sessionLabels";
import {
    managesSwimming,
    SWIMMING,
    type WorkflowCapabilities,
} from "../../state/api/accounts/accountCapabilities";

export type CoveragePageProps = {
    userId?: string;
    sessionId?: string;
    workspace?: "instructor";
};

type SessionOption = {
    id: string;
    label: string;
    canManage: boolean;
    windowEnd?: string | null;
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

function getCoveredWorkLinks(item: CoverageMineItem) {
    const supervisor = item.role_code === "supervisor";
    const workPath = supervisor ? "/manage-sessions" : "/instructor/my-classes";
    const label = supervisor ? "Open covered supervisor work" : "Open covered instructor work";
    return item.sessions.map((session, index) => ({
        to: `${workPath}?session=${encodeURIComponent(session.id)}`,
        label: item.sessions.length === 1 ? label : `${label} (${session.start_time.slice(0, 5)}, session ${index + 1})`,
    }));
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

function describeContext(item: CoverageMineItem): string {
    const parts = [item.centre_name, item.program_name].filter(Boolean);
    return parts.length > 0 ? parts.join(" · ") : formatRoleLabel(item.role_code);
}

function CoveredClasses({ item }: { item: CoverageMineItem }) {
    if (item.classes.length === 0) return null;
    return (
        <ul className="list-disc pl-5 text-sm text-secondary">
            {item.classes.map((cls) => (
                <li key={cls.id}>
                    {cls.code} · {cls.level} · {cls.start_time.slice(0, 5)}–{cls.end_time.slice(0, 5)}
                </li>
            ))}
        </ul>
    );
}

function IncomingOffersSection({
    offers,
    loading,
    error,
    busyId,
    onRetry,
    onAccept,
    onDecline,
    nowMs,
}: {
    offers: CoverageMineItem[] | undefined;
    nowMs: number;
    loading: boolean;
    error: string;
    busyId: string;
    onRetry: () => void;
    onAccept: (item: CoverageRequestItem) => void;
    onDecline: (item: CoverageRequestItem) => void;
}) {
    const pendingOffers = (offers ?? []).filter((offer) =>
        offer.status === "pending" && nowMs < Date.parse(offer.expires_at)
    );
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
                                <CoveredClasses item={offer} />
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
    nowMs,
}: {
    activeItems: CoverageMineItem[] | undefined;
    nowMs: number;
    loading: boolean;
    busyId: string;
    onCancel: (item: CoverageRequestItem) => void;
}) {
    const items = (activeItems ?? []).filter((item) =>
        item.access_end && nowMs < Date.parse(item.access_end)
    );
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
                        const workLinks = nowMs >= Date.parse(item.access_start ?? "")
                            ? getCoveredWorkLinks(item)
                            : [];
                        const cancellable = nowMs < Date.parse(item.shift_starts_at);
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
                                <CoveredClasses item={item} />
                                <div className="flex flex-col gap-1 text-xs text-secondary/80">
                                    <span>
                                        Access window: {accessStart} – {accessEnd}
                                    </span>
                                    <span>
                                        Shift: {item.shift_starts_at} – {item.shift_ends_at} (v{item.version})
                                    </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-3 pt-1">
                                    {workLinks.map((link) => (
                                        <Link
                                            key={link.to}
                                            to={link.to}
                                            className="rounded-2xl bg-primary px-3 py-1.5 text-sm font-semibold text-white transition hover:bg-secondary"
                                        >
                                            {link.label}
                                        </Link>
                                    ))}
                                    {cancellable && (
                                        <ActionButton
                                            size="sm"
                                            variant="outline"
                                            disabled={isBusy}
                                            onClick={() => onCancel(item)}
                                        >
                                            Cancel before start
                                        </ActionButton>
                                    )}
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
    nowMs,
}: {
    arranged: CoverageMineItem[] | undefined;
    nowMs: number;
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
                            (item.status === "pending" || item.status === "accepted") &&
                            nowMs < Date.parse(item.shift_starts_at);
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

function SessionShiftsSection({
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

function CoverageHistorySection({
    centres,
    families,
    programId,
    centreId,
    familyId,
    fromDate,
    toDate,
    onProgramIdChange,
    onCentreIdChange,
    onFamilyIdChange,
    onFromDateChange,
    onToDateChange,
    onLoadHistory,
    entries,
    loading,
    error,
}: {
    centres: SwimmingCentre[];
    families: CoverageFamily[];
    programId: string;
    centreId: string;
    familyId: string;
    fromDate: string;
    toDate: string;
    onProgramIdChange: (v: string) => void;
    onCentreIdChange: (v: string) => void;
    onFamilyIdChange: (v: string) => void;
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
                    className="grid grid-cols-1 gap-3 md:grid-cols-3 md:items-end"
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
                    <Field label="Family">
                        <Select
                            aria-label="History family"
                            value={familyId}
                            onChange={(e) => onFamilyIdChange(e.target.value)}
                        >
                            <option value="">All families</option>
                            {families.map((family) => (
                                <option key={family.id} value={family.id}>{family.name}</option>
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
                <Card className="min-w-0 overflow-x-auto" role="region" tabIndex={0} aria-label="Coverage history events">
                    <table className="w-full min-w-[42rem] border-collapse text-left text-xs text-secondary">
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

const vacancyReasons: Record<string, string> = {
    entry_removed: "Schedule entry removed",
    instructor_unlinked: "Instructor unlinked",
    designation_revoked: "Supervisor designation revoked",
    supervisor_unavailable: "Supervisor unavailable",
};

function VacanciesSection({ from, to, refresh }: { from: string; to: string; refresh: number }) {
    const [entries, setEntries] = useState<VacancyEntry[]>();
    const [error, setError] = useState("");

    useEffect(() => {
        let active = true;
        setEntries(undefined);
        setError("");
        coverageApi.vacancies(SWIMMING, from, to)
            .then((res) => {
                if (active) setEntries(res.vacancies);
            })
            .catch((err) => {
                if (active) setError(formatErrorMessage(err, "Could not load upcoming vacancies."));
            });
        return () => {
            active = false;
        };
    }, [from, to, refresh]);

    return (
        <section aria-labelledby="coverage-vacancies-heading" className="flex flex-col gap-3">
            <h2 id="coverage-vacancies-heading" className="text-xl font-semibold text-secondary">
                Upcoming Vacancies
            </h2>
            {error && <Notice tone="danger" role="alert">{error}</Notice>}
            {!error && !entries && <p role="status">Loading upcoming vacancies…</p>}
            {entries?.length === 0 && <EmptyState>No upcoming vacancies.</EmptyState>}
            {entries?.map((entry) => (
                <Card key={entry.duty_id}>
                    <p className="font-semibold">{formatRoleLabel(entry.role_code)} · {vacancyReasons[entry.reason] ?? entry.reason}</p>
                    <p className="text-sm">{entry.centre_name} · {entry.starts_at} – {entry.ends_at}</p>
                </Card>
            ))}
        </section>
    );
}

function CoverageWorkspace({
    userId,
    initialSessionId,
    workflowCapabilities,
    canReviewVacancies,
    workspace,
}: {
    userId: string;
    initialSessionId: string;
    workflowCapabilities: WorkflowCapabilities;
    canReviewVacancies: boolean;
    workspace?: CoveragePageProps["workspace"];
}) {
    const isSupervisor = workspace !== "instructor" && workflowCapabilities.supervisor;
    const isInstructor = workflowCapabilities.instructor;
    const reloadInstructorCoverage = useOptionalInstructorSession()?.reloadCoverage;

    const [banner, setBanner] = useState<ActionBanner | null>(null);
    const [busyKey, setBusyKey] = useState("");

    const [mineData, setMineData] = useState<MyCoverageResponse>();
    const [nowMs, setNowMs] = useState(Date.now);
    const [mineLoading, setMineLoading] = useState(true);
    const [mineError, setMineError] = useState("");
    const [mineTick, setMineTick] = useState(0);

    const [sessions, setSessions] = useState<SessionOption[]>([]);
    const [sessionsError, setSessionsError] = useState("");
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
    const [sessionsTick, setSessionsTick] = useState(-1);
    const accessEpoch = useRef(0);

    const [datesInput, setDatesInput] = useState("");
    const [dutyDrafts, setDutyDrafts] = useState<Record<string, DutyOfferDraft>>({});

    const [historyProgramId, setHistoryProgramId] = useState(SWIMMING);
    const [historyCentreId, setHistoryCentreId] = useState("");
    const [historyFamilies, setHistoryFamilies] = useState<CoverageFamily[]>([]);
    const [historyFamilyId, setHistoryFamilyId] = useState("");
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

    const reloadSessionAccess = useCallback(() => {
        accessEpoch.current += 1;
        setSessions([]);
        setSessionDetail(undefined);
        setDutyDrafts({});
        setDetailTick((n) => n + 1);
        reloadInstructorCoverage?.();
    }, [reloadInstructorCoverage]);

    useEffect(() => {
        const scopeDeadlines = [
            ...sessions.map((session) => session.windowEnd),
            ...(mineData?.active.flatMap((item) => [item.access_start, item.access_end]) ?? []),
        ].map((deadline) => Date.parse(deadline ?? "")).filter((deadline) => deadline > nowMs);
        const nextScopeChange = Math.min(...scopeDeadlines);
        const requestDeadlines = [
            ...(mineData?.offers.map((offer) => offer.expires_at) ?? []),
            ...(mineData?.active.map((item) => item.shift_starts_at) ?? []),
            ...(mineData?.arranged.map((item) => item.shift_starts_at) ?? []),
        ].map((deadline) => Date.parse(deadline)).filter((deadline) => deadline > nowMs);
        const next = Math.min(nextScopeChange, ...requestDeadlines);
        if (!Number.isFinite(next)) return;
        const timer = window.setTimeout(() => {
            const now = Date.now();
            setNowMs(now);
            if (nextScopeChange <= now) reloadSessionAccess();
            if (next <= now) setMineTick((n) => n + 1);
        }, Math.max(0, Math.min(next - Date.now(), 2_147_483_647)));
        return () => window.clearTimeout(timer);
    }, [mineData, nowMs, sessions, reloadSessionAccess]);

    useEffect(() => {
        let active = true;
        const epoch = accessEpoch.current;
        setSessionsError("");
        const loadSessions = async () => {
            const [supervisor, instructor] = await Promise.all([
                isSupervisor ? sessionsApi.mine() : undefined,
                isInstructor ? fetchInstructorSessions() : undefined,
            ]);
            if (!active || accessEpoch.current !== epoch) return;
            const options = new Map<string, SessionOption>();
            for (const session of supervisor?.sessions ?? []) {
                const windowEnd = session.windowEnd;
                if (session.archived_at || (windowEnd && Date.now() >= Date.parse(windowEnd))) continue;
                options.set(session.id, {
                    id: session.id,
                    label: formatSessionOptionLabel(session),
                    canManage: session.access === "responsible" || session.access === "oversight",
                    windowEnd,
                });
            }
            for (const session of instructor?.sessions ?? []) {
                const supervisor = options.get(session.id);
                const windowEnd = session.windowEnd;
                if (windowEnd && Date.now() >= Date.parse(windowEnd)) continue;
                if (supervisor) {
                    if (windowEnd && (!supervisor.windowEnd || Date.parse(windowEnd) < Date.parse(supervisor.windowEnd))) {
                        supervisor.windowEnd = windowEnd;
                    }
                    continue;
                }
                options.set(session.id, {
                    id: session.id,
                    label: [session.location, sessionLabel(session)].filter(Boolean).join(" · "),
                    canManage: false,
                    windowEnd,
                });
            }
            setSessions([...options.values()]);
            setSessionsTick(detailTick);
            setCentres(supervisor?.centres ?? []);
            setSelectedSessionId((current) =>
                options.has(current) ? current : (options.keys().next().value ?? "")
            );
        };
        void loadSessions().catch((err) => {
            if (active && accessEpoch.current === epoch) setSessionsError(formatErrorMessage(err, "Could not load sessions."));
        });
        return () => {
            active = false;
        };
    }, [isSupervisor, isInstructor, userId, detailTick]);

    const selectedDeadline = sessions.find((session) => session.id === selectedSessionId)?.windowEnd;
    useEffect(() => {
        if (!selectedSessionId || sessionsTick !== detailTick) {
            setSessionDetail(undefined);
            setDetailError("");
            setDetailLoading(false);
            return;
        }
        let active = true;
        const epoch = accessEpoch.current;
        setSessionDetail(undefined);
        setDetailLoading(true);
        setDetailError("");
        coverageApi
            .sessionShifts(selectedSessionId)
            .then((res) => {
                const expired = selectedDeadline && Date.now() >= Date.parse(selectedDeadline);
                if (!active || accessEpoch.current !== epoch || expired) return;
                setSessionDetail(res);
            })
            .catch((err) => {
                if (!active || accessEpoch.current !== epoch) return;
                setDetailError(
                    formatErrorMessage(err, "Could not load session shifts."),
                );
            })
            .finally(() => {
                if (active && accessEpoch.current === epoch) setDetailLoading(false);
            });
        return () => {
            active = false;
        };
    }, [selectedSessionId, userId, detailTick, sessionsTick, selectedDeadline]);

    const loadHistory = useCallback(
        async (isStillActive: () => boolean) => {
            if (!isSupervisor || !historyProgramId.trim()) return;
            setHistoryLoading(true);
            setHistoryEntries(undefined);
            setHistoryError("");
            try {
                const res = await coverageApi.history({
                    programId: historyProgramId.trim(),
                    centreId: historyCentreId || undefined,
                    familyId: historyFamilyId || undefined,
                    from: historyFrom || undefined,
                    to: historyTo || undefined,
                });
                if (!isStillActive()) return;
                setHistoryEntries(res?.history ?? []);
                setHistoryFamilies(res?.families ?? []);
            } catch (err) {
                if (!isStillActive()) return;
                setHistoryError(
                    formatErrorMessage(err, "Could not load coverage history."),
                );
            } finally {
                if (isStillActive()) setHistoryLoading(false);
            }
        },
        [isSupervisor, historyProgramId, historyCentreId, historyFamilyId, historyFrom, historyTo],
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
            reloadInstructorCoverage?.();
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
            reloadInstructorCoverage?.();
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
            reloadInstructorCoverage?.();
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
                meetingIds: sessionDetail?.coverage_meetings
                    .filter((meeting) => meeting.request_id === requestId)
                    .map((meeting) => meeting.meeting_id) ?? [],
                replacesId: requestId,
            },
        }));
    };

    return (
        <PageShell maxWidth="6xl" className="min-w-0 [overflow-wrap:anywhere]" data-testid="coverage-page">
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
                nowMs={nowMs}
            />

            <ActiveCoverageSection
                activeItems={mineData?.active}
                loading={mineLoading}
                busyId={busyKey}
                onCancel={handleCancel}
                nowMs={nowMs}
            />

            <OutgoingArrangedSection
                arranged={mineData?.arranged}
                loading={mineLoading}
                busyId={busyKey}
                onCancel={handleCancel}
                nowMs={nowMs}
            />

            <SessionShiftsSection
                sessions={sessions}
                sessionsError={sessionsError}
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
                    families={historyFamilies}
                    familyId={historyFamilyId}
                    onFamilyIdChange={setHistoryFamilyId}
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
            {isSupervisor && canReviewVacancies && (
                <VacanciesSection from={historyFrom} to={historyTo} refresh={historyTick} />
            )}
        </PageShell>
    );
}

export function CoveragePage({
    userId: propUserId,
    sessionId: propSessionId,
    workspace,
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

    if (!capabilities || !(workflowCapabilities.instructor || workflowCapabilities.supervisor)) {
        return (
            <PageShell maxWidth="6xl">
                <EmptyState>Coverage is unavailable for this account.</EmptyState>
            </PageShell>
        );
    }

    return (
        <CoverageWorkspace
            key={effectiveUserId}
            userId={effectiveUserId}
            initialSessionId={initialSessionId}
            workspace={workspace}
            canReviewVacancies={managesSwimming(capabilities)}
            workflowCapabilities={workflowCapabilities}
        />
    );
}

export default CoveragePage;
