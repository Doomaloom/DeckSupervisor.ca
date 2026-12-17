import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
    ActionButton,
    Card,
    EmptyState,
    Notice,
    PageShell,
} from "../../../general-components";
import {
    type AccountCapabilities,
    fetchInstructorSessions,
    type InstructorSession,
    sessionsApi,
    type SwimmingCentre,
    type SwimmingSession,
} from "../../../lib/serverApi";
import { getSessionAccess, useSessionAccessTime } from "../../../shared/session/sessionAccess";
import {
    formatSessionTermLabel,
    formatSessionTimeRange,
    getDayLabel,
} from "../../../shared/session/sessionLabels";
import {
    canManageStaff,
    type WorkflowCapabilities,
} from "../../../state/api/accounts/accountCapabilities";
import {
    formatAccessBadge,
    getWeekdayLabel,
    normalizeTimeInput,
} from "../session-management/utils/swimmingSessions";

type Props = {
    userId: string;
    capabilities: AccountCapabilities;
    workflowCapabilities: WorkflowCapabilities;
};

type SupervisorState = {
    sessions: SwimmingSession[];
    centres: SwimmingCentre[];
};

function InstructorShiftList({
    sessions,
    loading,
    error,
    onRetry,
}: {
    sessions: InstructorSession[] | undefined;
    loading: boolean;
    error: string;
    onRetry: () => void;
}) {
    if (loading) return <p role="status">Loading instructor shifts…</p>;
    if (error) {
        return (
            <Notice tone="danger" role="alert">
                {error}{" "}
                <ActionButton size="sm" variant="outline" onClick={onRetry}>
                    Retry
                </ActionButton>
            </Notice>
        );
    }
    if (!sessions || sessions.length === 0) {
        return <EmptyState>No shifts assigned yet.</EmptyState>;
    }
    return (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {sessions.map((session) => {
                const dayLabel = getDayLabel(session.session_day);
                const termLabel = formatSessionTermLabel(
                    session.session_season,
                    session.session_year,
                    session.start_date,
                );
                const timeLabel = formatSessionTimeRange(
                    normalizeTimeInput(session.session_start_time24),
                    normalizeTimeInput(session.session_end_time24),
                );
                return (
                    <Link
                        key={session.id}
                        to={`/instructor/my-classes?session=${encodeURIComponent(session.id)}`}
                        className="flex flex-col gap-1.5 rounded-card border-2 border-secondary/20 bg-accent p-5 text-secondary shadow-md transition hover:-translate-y-0.5 hover:border-secondary"
                    >
                        <span className="text-lg font-semibold">
                            {[dayLabel, termLabel].filter(Boolean).join(" ") || "Instructor Shift"}
                        </span>
                        {timeLabel && <span className="text-sm font-medium">{timeLabel}</span>}
                        <span className="text-sm text-secondary/75">
                            {session.location || "No location set"}
                        </span>
                        {(session.start_date || session.end_date) && (
                            <span className="text-xs text-secondary/70">
                                {session.start_date || "TBD"} – {session.end_date || "TBD"}
                            </span>
                        )}
                    </Link>
                );
            })}
        </div>
    );
}

/**
 * Capability-driven Swimming dashboard (Modules 7, X3).
 * Keeps all session and shift data out of Redux, scoped strictly by userId.
 */
export default function SwimmingDashboard({
    userId,
    capabilities,
    workflowCapabilities,
}: Props) {
    const isSupervisor = workflowCapabilities.supervisor;
    const isInstructor = workflowCapabilities.instructor;

    const [supervisorData, setSupervisorData] = useState<SupervisorState>();
    const [supervisorError, setSupervisorError] = useState("");
    const [supervisorTick, setSupervisorTick] = useState(0);

    const [assignments, setAssignments] = useState<InstructorSession[]>();
    const [instructorError, setInstructorError] = useState("");
    const [instructorTick, setInstructorTick] = useState(0);

    const sessionAccessTime = useSessionAccessTime([
        ...(supervisorData?.sessions ?? []),
        ...(assignments ?? []),
    ]);
    const instructorSessions = assignments?.filter(
        (session) => !session.windowEnd || sessionAccessTime < Date.parse(session.windowEnd),
    );

    useEffect(() => {
        if (!isSupervisor) {
            setSupervisorData(undefined);
            setSupervisorError("");
            return;
        }
        let active = true;
        setSupervisorData(undefined);
        setSupervisorError("");
        sessionsApi
            .mine()
            .then((data) => {
                if (!active) return;
                setSupervisorData({
                    sessions: (data.sessions ?? []).filter((s) => !s.archived_at),
                    centres: data.centres ?? [],
                });
            })
            .catch(() => {
                if (active) setSupervisorError("Could not load your sessions.");
            });
        return () => {
            active = false;
        };
    }, [isSupervisor, userId, supervisorTick]);

    useEffect(() => {
        if (!isInstructor) {
            setAssignments([]);
            setInstructorError("");
            return;
        }
        let active = true;
        setAssignments(undefined);
        setInstructorError("");
        fetchInstructorSessions()
            .then((data) => {
                if (!active) return;
                setAssignments(data.sessions ?? []);
            })
            .catch(() => {
                if (active) setInstructorError("Could not load your sessions.");
            });
        return () => {
            active = false;
        };
    }, [isInstructor, userId, instructorTick]);

    const staffLink = canManageStaff(capabilities) && (
        <Link
            to="/staff"
            className="rounded-2xl border border-secondary/40 bg-accent px-4 py-2 text-sm font-semibold text-secondary transition hover:-translate-y-0.5 hover:bg-bg"
        >
            Staff Management
        </Link>
    );
    if (!isSupervisor && !isInstructor) {
        return (
            <PageShell maxWidth="5xl" id="swimming-dashboard" data-component="swimming-dashboard">
                <h2 className="text-2xl font-semibold text-secondary">Account Dashboard</h2>
                <div className="flex flex-wrap items-center gap-3">
                    <Link to="/account" className="rounded-2xl bg-secondary px-4 py-2 text-sm font-semibold text-accent">
                        My Account
                    </Link>
                    {staffLink}
                </div>
            </PageShell>
        );
    }

    if (!isSupervisor) {
        return (
            <PageShell maxWidth="5xl" id="swimming-dashboard" data-component="swimming-dashboard">
                <header className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                        <h2 className="text-2xl font-semibold text-secondary">
                            Instructor Dashboard
                        </h2>
                        <p className="text-sm text-secondary/75">
                            Your assigned Swimming shifts and classes.
                        </p>
                    </div>
                    <Link
                        to="/instructor"
                        className="rounded-2xl bg-secondary px-4 py-2 text-sm font-semibold text-accent transition hover:-translate-y-0.5 hover:bg-primary"
                    >
                        Open Instructor workspace
                    </Link>
                </header>
                <InstructorShiftList
                    sessions={instructorSessions}
                    loading={instructorSessions === undefined && !instructorError}
                    error={instructorError}
                    onRetry={() => setInstructorTick((n) => n + 1)}
                />
            </PageShell>
        );
    }

    const centreMap = new Map(
        (supervisorData?.centres ?? []).map((c) => [c.id, c.name]),
    );
    const sessions = (supervisorData?.sessions ?? []).flatMap((session) => {
        const { mode } = getSessionAccess(session, sessionAccessTime);
        return mode ? [{ ...session, access: mode }] : [];
    });

    return (
        <PageShell maxWidth="6xl" id="swimming-dashboard" data-component="swimming-dashboard">
            <header className="flex flex-wrap items-center justify-between gap-4">
                <div>
                    <h2 className="text-2xl font-semibold text-secondary">
                        Swimming Dashboard
                    </h2>
                    <p className="text-sm text-secondary/75">
                        {isInstructor
                            ? "Manage your accessible Swimming sessions or switch workspaces."
                            : "Manage your accessible Swimming sessions."}
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                    {isInstructor && (
                        <Link
                            to="/instructor"
                            className="rounded-2xl border border-secondary/40 bg-accent px-4 py-2 text-sm font-semibold text-secondary transition hover:-translate-y-0.5 hover:bg-bg"
                        >
                            Switch to Instructor workspace
                        </Link>
                    )}
                    <Link
                        to="/manage-sessions"
                        className="rounded-2xl border border-secondary/40 bg-accent px-4 py-2 text-sm font-semibold text-secondary transition hover:-translate-y-0.5 hover:bg-bg"
                    >
                        Manage Sessions
                    </Link>
                    <Link
                        to="/manage-sessions?new=1"
                        className="rounded-2xl bg-primary px-4 py-2 text-sm font-semibold text-white transition hover:-translate-y-0.5 hover:bg-secondary"
                    >
                        New Session
                    </Link>
                    {staffLink}
                </div>
            </header>

            <section className="space-y-4" aria-labelledby="supervisor-sessions-heading">
                <h3 id="supervisor-sessions-heading" className="text-lg font-semibold text-secondary">
                    Accessible Sessions
                </h3>
                {supervisorError && (
                    <Notice tone="danger" role="alert">
                        {supervisorError}{" "}
                        <ActionButton
                            size="sm"
                            variant="outline"
                            onClick={() => setSupervisorTick((n) => n + 1)}
                        >
                            Retry
                        </ActionButton>
                    </Notice>
                )}
                {!supervisorData && !supervisorError && (
                    <p role="status">Loading sessions…</p>
                )}
                {supervisorData && sessions.length === 0 && (
                    <Card>
                        <p className="text-sm text-secondary">
                            No active sessions yet. Create a session in Manage Sessions to get started.
                        </p>
                    </Card>
                )}
                {supervisorData && sessions.length > 0 && (
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                        {sessions.map((session) => {
                            const weekdayLabel = getWeekdayLabel(session.weekday);
                            const termLabel = formatSessionTermLabel(
                                session.season,
                                session.year,
                                session.start_date,
                            );
                            const timeLabel = formatSessionTimeRange(
                                normalizeTimeInput(session.start_time),
                                normalizeTimeInput(session.end_time),
                            );
                            const centreName =
                                session.centre_name ??
                                centreMap.get(session.centre_id) ??
                                session.centre_id;
                            const badge = formatAccessBadge(session.access);
                            return (
                                <Link
                                    key={session.id}
                                    to={`/manage-sessions?session=${encodeURIComponent(session.id)}`}
                                    className="flex flex-col gap-2 rounded-card border-2 border-secondary/20 bg-accent p-5 text-secondary shadow-md transition hover:-translate-y-0.5 hover:border-secondary"
                                >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <span className="text-lg font-semibold">
                                            {[weekdayLabel, termLabel].filter(Boolean).join(" ") || "Session"}
                                        </span>
                                        <span className="rounded-full border border-secondary/30 bg-bg px-3 py-0.5 text-xs font-semibold">
                                            {badge}
                                        </span>
                                    </div>
                                    {timeLabel && (
                                        <span className="text-sm font-medium">{timeLabel}</span>
                                    )}
                                    <span className="text-sm text-secondary/80">
                                        {centreName}
                                        {session.team_name ? ` · ${session.team_name}` : ""}
                                    </span>
                                    <span className="text-xs text-secondary/70">
                                        {session.start_date} – {session.end_date}
                                    </span>
                                </Link>
                            );
                        })}
                    </div>
                )}
            </section>

            {isInstructor && (
                <section className="space-y-4 border-t border-secondary/15 pt-4" aria-labelledby="instructor-shifts-heading">
                    <h3 id="instructor-shifts-heading" className="text-lg font-semibold text-secondary">
                        My Instructor Shifts
                    </h3>
                    <InstructorShiftList
                        sessions={instructorSessions}
                        loading={instructorSessions === undefined && !instructorError}
                        error={instructorError}
                        onRetry={() => setInstructorTick((n) => n + 1)}
                    />
                </section>
            )}
        </PageShell>
    );
}
