import { type FormEvent, useContext, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { NavigationSessionContext } from "../../../app/layout/useNavigationSession";
import { useDay } from "../../../app/providers/DayContext";
import { getCurrentSessionId, onCurrentSessionChanged, setCurrentSessionId } from "../../../lib/storage/sessionStorage";
import {
    ActionButton,
    Card,
    Notice,
    PageShell,
    Select,
    TextInput,
} from "../../../general-components";
import {
    type AccountCapabilities,
    type SessionLinkAccount,
    sessionsApi,
    type SwimmingCentre,
    type SwimmingClass,
    type SwimmingPool,
    type SwimmingSession,
    type SwimmingSessionAccess,
    type SwimmingSessionInstructor,
} from "../../../lib/serverApi";
import { getSessionAccess, useSessionAccessTime } from "../../../shared/session/sessionAccess";
import { formatSessionTermLabel, formatSessionTimeRange } from "../../../shared/session/sessionLabels";
import {
    SWIMMING,
    managesSwimming,
    type WorkflowCapabilities,
} from "../../../state/api/accounts/accountCapabilities";
import { readCurrentTeams } from "../../../state/api/staffing/teams";
import {
    formatAccessBadge,
    getWeekdayLabel,
    isConflictError,
    normalizeTimeInput,
    WEEKDAY_OPTIONS,
} from "../session-management/utils/swimmingSessions";

type Props = {
    selectedFromHome?: boolean;
    userId: string;
    capabilities: AccountCapabilities;
    workflowCapabilities: WorkflowCapabilities;
};

type TeamOption = { id: string; name: string };

type SessionDraft = {
    centre_id: string;
    team_id: string;
    season: string;
    year: string;
    weekday: string;
    start_date: string;
    end_date: string;
    start_time: string;
    end_time: string;
};

type SessionDetail = {
    session: SwimmingSession;
    access: SwimmingSessionAccess;
    instructors: SwimmingSessionInstructor[];
    classes: SwimmingClass[];
    pools: SwimmingPool[];
};

type EditableInstructorRow = {
    clientKey: string;
    id?: string;
    display_name: string;
    account_id: string | null;
};

type EditableClassRow = {
    original?: SwimmingClass;
    clientKey: string;
    code: string;
    level: string;
    session_instructor_id: string;
    start_time: string;
    end_time: string;
    pool_id: string;
};

const SEASON_OPTIONS = ["Winter", "Spring", "Summer", "Fall"] as const;

function emptyDraft(centres: SwimmingCentre[]): SessionDraft {
    return {
        centre_id: centres[0]?.id ?? "",
        team_id: "",
        season: "",
        year: "",
        weekday: "1",
        start_date: "",
        end_date: "",
        start_time: "09:00",
        end_time: "11:00",
    };
}

function draftFromSession(session: SwimmingSession): SessionDraft {
    return {
        centre_id: session.centre_id,
        team_id: session.team_id ?? "",
        season: session.season ?? "",
        year: session.year ? String(session.year) : "",
        weekday: String(session.weekday || 1),
        start_date: session.start_date ?? "",
        end_date: session.end_date ?? "",
        start_time: normalizeTimeInput(session.start_time),
        end_time: normalizeTimeInput(session.end_time),
    };
}

function SessionScheduleFields({
    draft,
    centres,
    teams,
    fallbackTeamName,
    onChange,
}: {
    draft: SessionDraft;
    centres: SwimmingCentre[];
    teams: TeamOption[];
    fallbackTeamName?: string | null;
    onChange: (next: SessionDraft) => void;
}) {
    const centreInList = centres.some((c) => c.id === draft.centre_id);
    const teamInList = !draft.team_id || teams.some((t) => t.id === draft.team_id);
    return (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <label className="grid gap-1 text-sm font-medium text-secondary">
                Centre
                <Select
                    required
                    value={draft.centre_id}
                    onChange={(e) => onChange({ ...draft, centre_id: e.target.value })}
                >
                    <option value="">Select a centre</option>
                    {!centreInList && draft.centre_id && (
                        <option value={draft.centre_id}>{draft.centre_id}</option>
                    )}
                    {centres.map((centre) => (
                        <option key={centre.id} value={centre.id}>
                            {centre.name}
                        </option>
                    ))}
                </Select>
            </label>
            <label className="grid gap-1 text-sm font-medium text-secondary">
                Team (optional)
                <Select
                    value={draft.team_id}
                    onChange={(e) => onChange({ ...draft, team_id: e.target.value })}
                >
                    <option value="">No team</option>
                    {!teamInList && (
                        <option key={draft.team_id} value={draft.team_id}>
                            {fallbackTeamName ?? draft.team_id}
                        </option>
                    )}
                    {teams.map((team) => (
                        <option key={team.id} value={team.id}>
                            {team.name}
                        </option>
                    ))}
                </Select>
            </label>
            <label className="grid gap-1 text-sm font-medium text-secondary">
                Season
                <Select
                    value={draft.season}
                    onChange={(e) => onChange({ ...draft, season: e.target.value })}
                >
                    <option value="">Optional</option>
                    {SEASON_OPTIONS.map((season) => (
                        <option key={season} value={season}>
                            {season}
                        </option>
                    ))}
                </Select>
            </label>
            <label className="grid gap-1 text-sm font-medium text-secondary">
                Year
                <TextInput
                    type="number"
                    min={2000}
                    max={2100}
                    placeholder="2026"
                    value={draft.year}
                    onChange={(e) => onChange({ ...draft, year: e.target.value })}
                />
            </label>
            <label className="grid gap-1 text-sm font-medium text-secondary">
                Weekday
                <Select
                    required
                    value={draft.weekday}
                    onChange={(e) => onChange({ ...draft, weekday: e.target.value })}
                >
                    {WEEKDAY_OPTIONS.map((day) => (
                        <option key={day.value} value={String(day.value)}>
                            {day.label}
                        </option>
                    ))}
                </Select>
            </label>
            <div className="grid grid-cols-2 gap-3">
                <label className="grid gap-1 text-sm font-medium text-secondary">
                    Start date
                    <TextInput
                        type="date"
                        required
                        value={draft.start_date}
                        onChange={(e) => onChange({ ...draft, start_date: e.target.value })}
                    />
                </label>
                <label className="grid gap-1 text-sm font-medium text-secondary">
                    End date
                    <TextInput
                        type="date"
                        required
                        value={draft.end_date}
                        onChange={(e) => onChange({ ...draft, end_date: e.target.value })}
                    />
                </label>
            </div>
            <label className="grid gap-1 text-sm font-medium text-secondary">
                Start time
                <TextInput
                    type="time"
                    required
                    value={draft.start_time}
                    onChange={(e) => onChange({ ...draft, start_time: e.target.value })}
                />
            </label>
            <label className="grid gap-1 text-sm font-medium text-secondary">
                End time
                <TextInput
                    type="time"
                    required
                    value={draft.end_time}
                    onChange={(e) => onChange({ ...draft, end_time: e.target.value })}
                />
            </label>
        </div>
    );
}

function InstructorLinkRow({
    sessionId,
    instructor,
    busy,
    onLinked,
    onError,
}: {
    sessionId: string;
    instructor: SwimmingSessionInstructor;
    busy: boolean;
    onLinked: (instructorId: string, accountId: string | null) => void;
    onError: (message: string) => void;
}) {
    const [email, setEmail] = useState("");
    const lookupVersion = useRef(0);
    const [match, setMatch] = useState<{ account: SessionLinkAccount; email: string }>();
    const [working, setWorking] = useState(false);

    async function handleLookup(event: FormEvent) {
        event.preventDefault();
        const trimmed = email.trim();
        if (!trimmed || working || busy) return;
        const version = ++lookupVersion.current;
        setWorking(true);
        setMatch(undefined);
        onError("");
        try {
            const { account } = await sessionsApi.lookupLinkAccount(sessionId, trimmed);
            if (lookupVersion.current === version) setMatch({ account, email: trimmed });
        } catch {
            if (lookupVersion.current === version) {
                onError("No confirmed account matched that exact email.");
            }
        } finally {
            setWorking(false);
        }
    }

    async function handleLink(accountId: string | null) {
        if (working || busy) return;
        setWorking(true);
        onError("");
        try {
            await sessionsApi.linkInstructor(sessionId, instructor.id, accountId);
            setEmail("");
            setMatch(undefined);
            onLinked(instructor.id, accountId);
        } catch (err) {
            if (isConflictError(err)) {
                onError("This account is already linked to another instructor in this session.");
            } else {
                onError("Could not update instructor link.");
            }
        } finally {
            setWorking(false);
        }
    }

    return (
        <div className="space-y-2 rounded-2xl border border-secondary/20 bg-bg p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-secondary">
                        {instructor.display_name || "Instructor"}
                    </span>
                    <span className="rounded-full border border-secondary/30 bg-accent px-2.5 py-0.5 text-xs font-semibold text-secondary">
                        {instructor.account_id ? "Direct link active" : "Unlinked"}
                    </span>
                </div>
                {instructor.account_id && (
                    <ActionButton
                        size="sm"
                        variant="outline"
                        disabled={busy || working}
                        onClick={() => void handleLink(null)}
                    >
                        Unlink
                    </ActionButton>
                )}
            </div>
            {!instructor.account_id && (
                <div className="space-y-2">
                    <form
                        className="flex flex-wrap items-end gap-2"
                        onSubmit={(e) => void handleLookup(e)}
                    >
                        <label className="grid min-w-0 flex-1 gap-1 text-xs font-medium text-secondary">
                            Account email
                            <TextInput
                                type="email"
                                autoComplete="off"
                                required
                                placeholder="instructor@example.com"
                                aria-label={`Account email for ${instructor.display_name || instructor.id}`}
                                value={email}
                                onChange={(e) => {
                                    lookupVersion.current++;
                                    setEmail(e.target.value);
                                    setMatch(undefined);
                                }}
                            />
                        </label>
                        <ActionButton
                            type="submit"
                            size="sm"
                            disabled={busy || working || !email.trim()}
                        >
                            Find account
                        </ActionButton>
                    </form>
                    {match && match.email === email.trim() && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/30 bg-accent px-3 py-2 text-sm">
                            <span>{match.account.display_name || match.email}</span>
                            <ActionButton
                                size="sm"
                                variant="primary"
                                disabled={busy || working}
                                onClick={() => void handleLink(match.account.id)}
                            >
                                Link instructor
                            </ActionButton>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

function SessionWorkspace({
    userId,
    sessionId,
    centres,
    teams,
    onSessionUpdated,
    onArchived,
}: {
    userId: string;
    sessionId: string;
    centres: SwimmingCentre[];
    teams: TeamOption[];
    onSessionUpdated: (updated: SwimmingSession) => void;
    onArchived: (archivedId: string) => void;
}) {
    const [detail, setDetail] = useState<SessionDetail>();
    const detailAccessTime = useSessionAccessTime(detail ? [detail.access] : undefined);
    const [loadError, setLoadError] = useState("");
    const [reloadTick, setReloadTick] = useState(0);

    const [draft, setDraft] = useState<SessionDraft>(() => emptyDraft(centres));
    const [instructorRows, setInstructorRows] = useState<EditableInstructorRow[]>([]);
    const [classRows, setClassRows] = useState<EditableClassRow[]>([]);
    const [nextKey, setNextKey] = useState(1);

    const [busy, setBusy] = useState(false);
    const [statusMessage, setStatusMessage] = useState("");
    const [errorMessage, setErrorMessage] = useState("");
    const [conflictDetected, setConflictDetected] = useState(false);
    const [linkError, setLinkError] = useState("");

    useEffect(() => {
        const controller = new AbortController();
        setDetail(undefined);
        setLoadError("");
        setStatusMessage("");
        setErrorMessage("");
        setConflictDetected(false);
        setLinkError("");
        sessionsApi
            .current(sessionId, controller.signal)
            .then((data) => {
                if (controller.signal.aborted) return;
                if (data.session.id !== sessionId) throw new Error("Session changed.");
                const activeInstructors = (data.instructors ?? [])
                    .filter((row) => row.active !== false)
                    .sort((a, b) => a.position - b.position);
                const activeClasses = (data.classes ?? []).filter(
                    (row) => row.active !== false,
                );
                setDetail({
                    session: data.session,
                    access: data.access,
                    instructors: activeInstructors,
                    classes: activeClasses,
                    pools: data.pools ?? [],
                });
                setDraft(draftFromSession(data.session));
                setInstructorRows(
                    activeInstructors.map((row, idx) => ({
                        clientKey: `inst-${idx}-${row.id}`,
                        id: row.id,
                        display_name: row.display_name,
                        account_id: row.account_id ?? null,
                    })),
                );
                setClassRows(
                    activeClasses.map((row, idx) => ({
                        original: row,
                        clientKey: `cls-${idx}-${row.id ?? row.code}`,
                        code: row.code,
                        level: row.level,
                        session_instructor_id: row.session_instructor_id,
                        start_time: normalizeTimeInput(row.start_time),
                        end_time: normalizeTimeInput(row.end_time),
                        pool_id: row.pool_id ?? "",
                    })),
                );
            })
            .catch(() => {
                if (!controller.signal.aborted) setLoadError("Could not load this session.");
            });
        return () => controller.abort();
    }, [userId, sessionId, reloadTick]);

    if (loadError) {
        return (
            <Notice tone="danger" role="alert">
                {loadError}{" "}
                <ActionButton
                    size="sm"
                    variant="outline"
                    onClick={() => setReloadTick((n) => n + 1)}
                >
                    Reload session
                </ActionButton>
            </Notice>
        );
    }

    if (!detail) {
        return <p role="status">Loading session details…</p>;
    }

    const { session, access, instructors, pools } = detail;
    if (access.mode === "covering" && !(Date.parse(access.windowEnd ?? "") > detailAccessTime)) {
        return <Notice tone="info">Coverage access for this session has ended.</Notice>;
    }
    const canManage =
        access.mode === "responsible" || access.mode === "oversight";
    const centreName =
        session.centre_name ??
        centres.find((c) => c.id === session.centre_id)?.name ??
        session.centre_id;
    const title = [
        getWeekdayLabel(session.weekday),
        formatSessionTermLabel(session.season, session.year, session.start_date),
    ]
        .filter(Boolean)
        .join(" ") || "Session";
    const timeRange = formatSessionTimeRange(
        normalizeTimeInput(session.start_time),
        normalizeTimeInput(session.end_time),
    );
    const savedInstructors = instructors.filter(
        (row) => row.active !== false && Boolean(row.id),
    );

    function retainsRemovedInstructor(row: EditableClassRow) {
        return row.original?.code === row.code.trim() &&
            row.original.session_instructor_id === row.session_instructor_id &&
            !savedInstructors.some(inst => inst.id === row.session_instructor_id);
    }

    async function handleSaveSession(event: FormEvent) {
        event.preventDefault();
        if (busy || !detail) return;
        setBusy(true);
        setStatusMessage("");
        setErrorMessage("");
        setConflictDetected(false);
        try {
            const response = await sessionsApi.update(session.id, {
                centre_id: draft.centre_id,
                team_id: draft.team_id || null,
                season: draft.season || null,
                year: draft.year.trim() ? Number(draft.year) : null,
                weekday: Number(draft.weekday),
                start_date: draft.start_date,
                end_date: draft.end_date,
                start_time: draft.start_time,
                end_time: draft.end_time,
                expected_revision: session.revision,
            });
            const updatedSession: SwimmingSession = response?.session ?? {
                ...session,
                centre_name: centres.find((centre) => centre.id === draft.centre_id)?.name,
                centre_id: draft.centre_id,
                team_id: draft.team_id || null,
                season: draft.season || null,
                year: draft.year.trim() ? Number(draft.year) : null,
                weekday: Number(draft.weekday),
                start_date: draft.start_date,
                end_date: draft.end_date,
                start_time: draft.start_time,
                end_time: draft.end_time,
                revision: session.revision + 1,
            };
            const moved = updatedSession.centre_id !== session.centre_id;
            setDetail({ ...detail, session: updatedSession, pools: moved ? [] : detail.pools });
            setDraft(draftFromSession(updatedSession));
            onSessionUpdated(updatedSession);
            setStatusMessage("Session saved.");
            if (moved) {
                setClassRows((rows) => rows.map((row) => ({ ...row, pool_id: "" })));
                try {
                    const refreshed = await sessionsApi.current(session.id);
                    if (
                        refreshed.session.id !== updatedSession.id ||
                        refreshed.session.centre_id !== updatedSession.centre_id ||
                        refreshed.session.revision < updatedSession.revision
                    ) {
                        setConflictDetected(true);
                        setErrorMessage("Reload the session to get the latest pools for this centre.");
                        return;
                    }
                    setDetail((current) => current?.session === updatedSession
                        ? { ...current, pools: refreshed.pools ?? [] }
                        : current);
                } catch {
                    setConflictDetected(true);
                    setErrorMessage("Could not load pools for the new centre. Reload the session to retry.");
                }
            }
        } catch (err) {
            if (isConflictError(err)) {
                setConflictDetected(true);
                setErrorMessage(
                    "Session was updated elsewhere. Reload to get the latest revision.",
                );
            } else {
                setErrorMessage("Could not save session changes.");
            }
        } finally {
            setBusy(false);
        }
    }

    async function handleArchive() {
        if (busy) return;
        if (
            !window.confirm(
                "Archive this session? Archived sessions cannot be edited.",
            )
        ) {
            return;
        }
        setBusy(true);
        setErrorMessage("");
        try {
            await sessionsApi.archive(session.id);
            onArchived(session.id);
        } catch {
            setErrorMessage("Could not archive this session.");
        } finally {
            setBusy(false);
        }
    }

    async function handleSaveInstructors(event: FormEvent) {
        event.preventDefault();
        if (busy || !detail) return;
        setBusy(true);
        setStatusMessage("");
        setErrorMessage("");
        setConflictDetected(false);
        try {
            const roster = instructorRows.map((row, idx) => ({
                ...(row.id ? { id: row.id } : {}),
                display_name: row.display_name.trim(),
                position: idx,
            }));
            const response = await sessionsApi.replaceInstructors(
                session.id,
                roster,
                session.revision,
            );
            const activeInstructors = (response.instructors ?? [])
                .filter((row) => row.active !== false)
                .sort((a, b) => a.position - b.position);
            const nextRevision = response.revision ?? session.revision + 1;
            const updatedSession = { ...session, revision: nextRevision };
            setDetail({
                ...detail,
                session: updatedSession,
                instructors: activeInstructors,
            });
            setInstructorRows(
                activeInstructors.map((row, idx) => ({
                    clientKey: `inst-${idx}-${row.id}`,
                    id: row.id,
                    display_name: row.display_name,
                    account_id: row.account_id ?? null,
                })),
            );
            onSessionUpdated(updatedSession);
            setStatusMessage("Instructors saved.");
        } catch (err) {
            if (isConflictError(err)) {
                setConflictDetected(true);
                setErrorMessage(
                    "Session was updated elsewhere. Reload to get the latest revision.",
                );
            } else {
                setErrorMessage("Could not save instructors.");
            }
        } finally {
            setBusy(false);
        }
    }

    async function handleSaveClasses(event: FormEvent) {
        event.preventDefault();
        if (busy || !detail) return;
        setBusy(true);
        setStatusMessage("");
        setErrorMessage("");
        try {
            setConflictDetected(false);
            const payload = classRows.map((row) => ({
                code: row.code.trim(),
                level: row.level.trim(),
                session_instructor_id: row.session_instructor_id,
                start_time: row.start_time,
                end_time: row.end_time,
                ...(row.pool_id ? { pool_id: row.pool_id } : {}),
            }));
            const response = await sessionsApi.replaceClasses(
                session.id,
                payload,
                session.revision,
            );
            const activeClasses = (response.classes ?? []).filter(
                (row) => row.active !== false,
            );
            const updatedSession = { ...session, revision: response.revision };
            setDetail({ ...detail, session: updatedSession, classes: activeClasses });
            onSessionUpdated(updatedSession);
            setClassRows(
                activeClasses.map((row, idx) => ({
                    original: row,
                    clientKey: `cls-${idx}-${row.id ?? row.code}`,
                    code: row.code,
                    level: row.level,
                    session_instructor_id: row.session_instructor_id,
                    start_time: normalizeTimeInput(row.start_time),
                    end_time: normalizeTimeInput(row.end_time),
                    pool_id: row.pool_id ?? "",
                })),
            );
            setStatusMessage("Classes saved.");
        } catch (err) {
            if (isConflictError(err)) {
                setConflictDetected(true);
                setErrorMessage("Session was updated elsewhere. Reload to get the latest revision.");
            } else {
                setErrorMessage("Could not save classes.");
            }
        } finally {
            setBusy(false);
        }
    }

    return (
        <div className="space-y-6">
            <Card className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <h3 className="text-xl font-semibold">{title}</h3>
                        <p className="text-sm text-secondary/75">
                            {centreName}
                            {timeRange ? ` · ${timeRange}` : ""}
                            {` · ${session.start_date} – ${session.end_date}`}
                        </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full border border-secondary/30 bg-bg px-3 py-1 text-xs font-semibold">
                            {formatAccessBadge(access.mode)}
                        </span>
                        <span className="rounded-full border border-secondary/20 bg-bg px-3 py-1 text-xs font-medium">
                            Revision {session.revision}
                        </span>
                    </div>
                </div>
                {errorMessage && (
                    <Notice tone="danger" role="alert">
                        {errorMessage}{" "}
                        {conflictDetected && (
                            <ActionButton
                                size="sm"
                                variant="outline"
                                onClick={() => setReloadTick((n) => n + 1)}
                            >
                                Reload session
                            </ActionButton>
                        )}
                    </Notice>
                )}
                {statusMessage && (
                    <Notice tone="success" role="status">
                        {statusMessage}
                    </Notice>
                )}
            </Card>

            {!canManage ? (
                <Card className="space-y-4">
                    <Notice tone="info">
                        Read-only view ({formatAccessBadge(access.mode)} access). Editing, linking, and archiving are disabled.
                    </Notice>
                    <div className="space-y-2">
                        <h4 className="font-semibold">Schedule Instructors</h4>
                        {savedInstructors.length === 0 ? (
                            <p className="text-sm text-secondary/75">No instructors scheduled.</p>
                        ) : (
                            <ul className="space-y-1 text-sm">
                                {savedInstructors.map((inst) => (
                                    <li key={inst.id}>
                                        {inst.display_name} — {inst.account_id ? "Direct link active" : "Unlinked"}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                    <div className="space-y-2">
                        <h4 className="font-semibold">Classes</h4>
                        {detail.classes.length === 0 ? (
                            <p className="text-sm text-secondary/75">No classes scheduled.</p>
                        ) : (
                            <ul className="space-y-1 text-sm">
                                {detail.classes.map((cls, idx) => (
                                    <li key={cls.id ?? `${cls.code}-${idx}`}>
                                        {cls.code} ({cls.level}) · {normalizeTimeInput(cls.start_time)}–{normalizeTimeInput(cls.end_time)}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                </Card>
            ) : (
                <>
                    <Card>
                        <form className="space-y-4" onSubmit={(e) => void handleSaveSession(e)}>
                            <h4 className="text-lg font-semibold">Edit Session Details</h4>
                            <SessionScheduleFields
                                draft={draft}
                                centres={centres}
                                teams={teams}
                                fallbackTeamName={session.team_name}
                                onChange={setDraft}
                            />
                            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                                <ActionButton type="submit" variant="primary" disabled={busy}>
                                    Save session
                                </ActionButton>
                                <ActionButton
                                    type="button"
                                    variant="danger"
                                    disabled={busy}
                                    onClick={() => void handleArchive()}
                                >
                                    Archive session
                                </ActionButton>
                            </div>
                        </form>
                    </Card>

                    <Card className="space-y-4">
                        <form className="space-y-4" onSubmit={(e) => void handleSaveInstructors(e)}>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <h4 className="text-lg font-semibold">Schedule Instructors</h4>
                                <ActionButton
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={busy}
                                    onClick={() => {
                                        const key = `new-${nextKey}`;
                                        setNextKey((n) => n + 1);
                                        setInstructorRows((rows) => [
                                            ...rows,
                                            { clientKey: key, display_name: "", account_id: null },
                                        ]);
                                    }}
                                >
                                    Add instructor
                                </ActionButton>
                            </div>
                            {instructorRows.length === 0 ? (
                                <p className="text-sm text-secondary/75">
                                    No schedule instructors yet. Add one to build the roster.
                                </p>
                            ) : (
                                <div className="space-y-3">
                                    {instructorRows.map((row, idx) => (
                                        <div key={row.clientKey} className="flex flex-wrap items-end gap-2">
                                            <label className="grid min-w-0 flex-1 gap-1 text-sm font-medium text-secondary">
                                                Instructor {idx + 1} name
                                                <TextInput
                                                    required
                                                    value={row.display_name}
                                                    onChange={(e) => {
                                                        const value = e.target.value;
                                                        setInstructorRows((rows) =>
                                                            rows.map((item) =>
                                                                item.clientKey === row.clientKey
                                                                    ? { ...item, display_name: value }
                                                                    : item,
                                                            ),
                                                        );
                                                    }}
                                                />
                                            </label>
                                            <ActionButton
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                disabled={busy}
                                                onClick={() =>
                                                    setInstructorRows((rows) =>
                                                        rows.filter((item) => item.clientKey !== row.clientKey),
                                                    )
                                                }
                                            >
                                                Remove instructor
                                            </ActionButton>
                                        </div>
                                    ))}
                                </div>
                            )}
                            <ActionButton type="submit" variant="primary" disabled={busy}>
                                Save instructors
                            </ActionButton>
                        </form>

                        {savedInstructors.length > 0 && (
                            <section
                                aria-label="Direct Instructor Account Links"
                                className="space-y-3 border-t border-secondary/15 pt-4"
                            >
                                <h5 className="text-base font-semibold">
                                    Direct Account Linking (No Team Required)
                                </h5>
                                {linkError && (
                                    <Notice tone="danger" role="alert">
                                        {linkError}
                                    </Notice>
                                )}
                                <div className="space-y-3">
                                    {savedInstructors.map((inst) => (
                                        <InstructorLinkRow
                                            key={inst.id}
                                            sessionId={session.id}
                                            instructor={inst}
                                            busy={busy}
                                            onError={setLinkError}
                                            onLinked={(instructorId, accountId) => {
                                                setDetail((prev) =>
                                                    prev
                                                        ? {
                                                              ...prev,
                                                              instructors: prev.instructors.map((item) =>
                                                                  item.id === instructorId
                                                                      ? { ...item, account_id: accountId }
                                                                      : item,
                                                              ),
                                                          }
                                                        : prev,
                                                );
                                                setInstructorRows((rows) =>
                                                    rows.map((item) =>
                                                        item.id === instructorId
                                                            ? { ...item, account_id: accountId }
                                                            : item,
                                                    ),
                                                );
                                                setStatusMessage(
                                                    accountId
                                                        ? "Instructor linked."
                                                        : "Instructor unlinked.",
                                                );
                                            }}
                                        />
                                    ))}
                                </div>
                            </section>
                        )}
                    </Card>

                    <Card>
                        <form className="space-y-4" onSubmit={(e) => void handleSaveClasses(e)}>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <h4 className="text-lg font-semibold">Classes</h4>
                                <ActionButton
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={busy || savedInstructors.length === 0}
                                    onClick={() => {
                                        const key = `cls-new-${nextKey}`;
                                        setNextKey((n) => n + 1);
                                        setClassRows((rows) => [
                                            ...rows,
                                            {
                                                clientKey: key,
                                                code: "",
                                                level: "",
                                                session_instructor_id: savedInstructors[0]?.id ?? "",
                                                start_time: normalizeTimeInput(session.start_time),
                                                end_time: normalizeTimeInput(session.end_time),
                                                pool_id: "",
                                            },
                                        ]);
                                    }}
                                >
                                    Add class
                                </ActionButton>
                            </div>
                            {savedInstructors.length === 0 && (
                                <p className="text-sm text-secondary/75">
                                    Save at least one schedule instructor before adding classes.
                                </p>
                            )}
                            {classRows.map((cls, idx) => (
                                <div
                                    key={cls.clientKey}
                                    className="grid grid-cols-1 gap-3 rounded-2xl border border-secondary/20 bg-bg p-3 md:grid-cols-6"
                                >
                                    <label className="grid gap-1 text-xs font-medium text-secondary">
                                        Class {idx + 1} code
                                        <TextInput
                                            required
                                            value={cls.code}
                                            onChange={(e) => {
                                                const value = e.target.value;
                                                setClassRows((rows) =>
                                                    rows.map((item) =>
                                                        item.clientKey === cls.clientKey
                                                            ? { ...item, code: value }
                                                            : item,
                                                    ),
                                                );
                                            }}
                                        />
                                    </label>
                                    <label className="grid gap-1 text-xs font-medium text-secondary">
                                        Class {idx + 1} level
                                        <TextInput
                                            required
                                            value={cls.level}
                                            onChange={(e) => {
                                                const value = e.target.value;
                                                setClassRows((rows) =>
                                                    rows.map((item) =>
                                                        item.clientKey === cls.clientKey
                                                            ? { ...item, level: value }
                                                            : item,
                                                    ),
                                                );
                                            }}
                                        />
                                    </label>
                                    <label className="grid gap-1 text-xs font-medium text-secondary">
                                        Class {idx + 1} instructor
                                        <Select
                                            required
                                            value={cls.session_instructor_id}
                                            onChange={(e) => {
                                                const value = e.target.value;
                                                setClassRows((rows) =>
                                                    rows.map((item) =>
                                                        item.clientKey === cls.clientKey
                                                            ? { ...item, session_instructor_id: value }
                                                            : item,
                                                    ),
                                                );
                                            }}
                                        >
                                            <option value="">Select instructor</option>
                                            {retainsRemovedInstructor(cls) && (
                                                <option value={cls.session_instructor_id}>Unassigned (instructor removed)</option>
                                            )}
                                            {savedInstructors.map((inst) => (
                                                <option key={inst.id} value={inst.id}>
                                                    {inst.display_name || inst.id}
                                                </option>
                                            ))}
                                        </Select>
                                    </label>
                                    <label className="grid gap-1 text-xs font-medium text-secondary">
                                        Class {idx + 1} start
                                        <TextInput
                                            type="time"
                                            required
                                            value={cls.start_time}
                                            onChange={(e) => {
                                                const value = e.target.value;
                                                setClassRows((rows) =>
                                                    rows.map((item) =>
                                                        item.clientKey === cls.clientKey
                                                            ? { ...item, start_time: value }
                                                            : item,
                                                    ),
                                                );
                                            }}
                                        />
                                    </label>
                                    <label className="grid gap-1 text-xs font-medium text-secondary">
                                        Class {idx + 1} end
                                        <TextInput
                                            type="time"
                                            required
                                            value={cls.end_time}
                                            onChange={(e) => {
                                                const value = e.target.value;
                                                setClassRows((rows) =>
                                                    rows.map((item) =>
                                                        item.clientKey === cls.clientKey
                                                            ? { ...item, end_time: value }
                                                            : item,
                                                    ),
                                                );
                                            }}
                                        />
                                    </label>
                                    <div className="flex flex-col justify-between gap-2">
                                        <label className="grid gap-1 text-xs font-medium text-secondary">
                                            Class {idx + 1} pool
                                            <Select
                                                value={cls.pool_id}
                                                onChange={(e) => {
                                                    const value = e.target.value;
                                                    setClassRows((rows) =>
                                                        rows.map((item) =>
                                                            item.clientKey === cls.clientKey
                                                                ? { ...item, pool_id: value }
                                                                : item,
                                                        ),
                                                    );
                                                }}
                                            >
                                                <option value="">No pool</option>
                                                {pools.map((pool) => (
                                                    <option key={pool.id} value={pool.id}>
                                                        {pool.name}
                                                    </option>
                                                ))}
                                            </Select>
                                        </label>
                                        <ActionButton
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            disabled={busy}
                                            onClick={() =>
                                                setClassRows((rows) =>
                                                    rows.filter((item) => item.clientKey !== cls.clientKey),
                                                )
                                            }
                                        >
                                            Remove class
                                        </ActionButton>
                                    </div>
                                </div>
                            ))}
                            <ActionButton
                                type="submit"
                                variant="primary"
                                disabled={busy || savedInstructors.length === 0}
                            >
                                Save classes
                            </ActionButton>
                        </form>
                    </Card>
                </>
            )}
        </div>
    );
}

/**
 * Capability-driven Swimming Session Management & Direct Instructor Linking (Modules 4, 6).
 * Keeps all session, centre, class, instructor, and email data strictly out of Redux.
 */
export default function SwimmingManageSessions({
    selectedFromHome,
    userId,
    capabilities,
    workflowCapabilities,
}: Props) {
    const [searchParams, setSearchParams] = useSearchParams();
    const { library } = useContext(NavigationSessionContext);
    const { setSelectedDay } = useDay();
    const urlSessionId = selectedFromHome ? "" : searchParams.get("session") ?? "";
    const urlNew = searchParams.get("new") === "1";

    const [sessions, setSessions] = useState<SwimmingSession[]>();
    const sessionAccessTime = useSessionAccessTime(sessions);
    const [centres, setCentres] = useState<SwimmingCentre[]>([]);
    const [teams, setTeams] = useState<TeamOption[]>([]);
    const [loadError, setLoadError] = useState("");
    const [listRevision, setListRevision] = useState(0);

    const [selectedId, setSelectedId] = useState(() => urlSessionId || getCurrentSessionId());
    useEffect(() => onCurrentSessionChanged((id) => {
        setSelectedId(id);
        if (!selectedFromHome) setSearchParams(id ? { session: id } : {});
    }), [selectedFromHome, setSearchParams]);
    // Owning an imported session permits editing it, not manual creation at other centres.
    const canCreateManually = managesSwimming(capabilities) ||
        capabilities.designations.some(row => row.programId === SWIMMING);
    const createOnly = canCreateManually && selectedFromHome && urlNew;
    const [inlineCreate, setInlineCreate] = useState(!selectedFromHome && urlNew);
    const showCreate = canCreateManually && (createOnly || inlineCreate);
    const [createDraft, setCreateDraft] = useState<SessionDraft>(() => emptyDraft([]));
    const [createBusy, setCreateBusy] = useState(false);
    const [createError, setCreateError] = useState("");

    const isSupervisor = workflowCapabilities.supervisor;

    // Team choices are optional. Don't hold the session detail request
    // behind them or re-read them when a session write refreshes navigation.
    useEffect(() => {
        if (!isSupervisor) { setTeams([]); return; }
        let active = true;
        void readCurrentTeams(userId).then(({ teams }) => {
            if (active) setTeams((teams ?? []).map(({ id, name }) => ({ id, name })));
        }).catch(() => { if (active) setTeams([]); });
        return () => { active = false; };
    }, [isSupervisor, userId, listRevision]);

    useEffect(() => {
        if (!isSupervisor) {
            setSessions(undefined);
            setCentres([]);
            setLoadError("");
            return;
        }
        const controller = new AbortController();
        // A post-save refresh must leave the editor and its drafts mounted.
        if (!library) setSessions(undefined);
        setLoadError("");
        const read = library ? Promise.resolve(library) : sessionsApi.mine(controller.signal);
        void read.then(mineData => {
            if (controller.signal.aborted) return;
            const activeSessions = (mineData.sessions ?? []).filter(s => !s.archived_at);
            const nextCentres = mineData.centres ?? [];
            setSessions(activeSessions);
            setCentres(nextCentres);
            setCreateDraft(prev => prev.centre_id ? prev : emptyDraft(nextCentres));
            if (!activeSessions.length) setInlineCreate(true);
        }).catch(() => {
            if (!controller.signal.aborted) setLoadError("Could not load sessions.");
        });
        return () => controller.abort();
    }, [isSupervisor, userId, listRevision, library]);

    const activeSessions = (sessions ?? []).flatMap((session) => {
        const permissions = getSessionAccess(session, sessionAccessTime);
        if (selectedFromHome && !permissions.canReadReports) return [];
        return permissions.mode ? [{ ...session, access: permissions.mode, canReadReports: permissions.canReadReports }] : [];
    });
    const selectedSession = activeSessions.find((session) => session.id === (selectedId || urlSessionId))
        ?? (selectedFromHome ? undefined : activeSessions[0]);
    const effectiveSessionId = selectedSession?.id ?? "";
    const editCentres = selectedSession?.centre_name && !centres.some(row => row.id === selectedSession.centre_id)
        ? [...centres, { id: selectedSession.centre_id, name: selectedSession.centre_name }]
        : centres;
    useEffect(() => {
        if (selectedFromHome || !isSupervisor || !selectedSession || getCurrentSessionId() === selectedSession.id) return;
        setCurrentSessionId(selectedSession.id);
        setSelectedDay(["", "Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"][selectedSession.weekday] ?? "");
    }, [selectedFromHome, isSupervisor, selectedSession?.id, selectedSession?.weekday, setSelectedDay]);

    if (!isSupervisor) {
        return (
            <PageShell maxWidth="5xl">
                <Card>
                    <p role="alert" className="text-sm font-semibold text-secondary">
                        Session management requires an active Swimming supervisor designation or programmer scope.
                    </p>
                </Card>
            </PageShell>
        );
    }


    async function handleCreate(event: FormEvent) {
        event.preventDefault();
        if (!canCreateManually || createBusy) return;
        setCreateBusy(true);
        setCreateError("");
        try {
            const response = await sessionsApi.create({
                program_id: SWIMMING,
                centre_id: createDraft.centre_id,
                team_id: createDraft.team_id || null,
                season: createDraft.season || null,
                year: createDraft.year.trim() ? Number(createDraft.year) : null,
                weekday: Number(createDraft.weekday),
                start_date: createDraft.start_date,
                end_date: createDraft.end_date,
                start_time: createDraft.start_time,
                end_time: createDraft.end_time,
            });
            const createdId = response?.session?.id ?? "";
            setCreateDraft(emptyDraft(centres));
            setInlineCreate(false);
            if (createdId && selectedFromHome) {
                setSelectedDay(["", "Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"][response.session.weekday] ?? "");
                setCurrentSessionId(createdId);
                if (urlNew) setSearchParams({}, { replace: true });
            } else if (createdId) {
                setSelectedId(createdId);
                setSearchParams({ session: createdId });
            } else {
                setSearchParams({});
            }
            // The selected-session route verifies its new selection itself.
            if (!library) setListRevision((n) => n + 1);
        } catch {
            setCreateError("Could not create the session. Check your centre access and fields.");
        } finally {
            setCreateBusy(false);
        }
    }

    return (
        <PageShell maxWidth="6xl" id="manage-sessions-page" data-component="manage-sessions-page">
            <header className="flex flex-wrap items-center justify-between gap-4">
                <div>
                    <h2 className="text-2xl font-semibold text-secondary">
                        Manage Sessions
                    </h2>
                    <p className="text-sm text-secondary/75">
                        Schedule instructors, link accounts and configure classes.
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                    <Link
                        to="/"
                        className="rounded-2xl border border-secondary/40 bg-accent px-4 py-2 text-sm font-semibold text-secondary transition hover:bg-bg"
                    >
                        {selectedFromHome && !createOnly ? "Switch session on Home" : "Back to Home"}
                    </Link>
                    {canCreateManually && !createOnly && (
                        <ActionButton
                            variant={showCreate ? "outline" : "primary"}
                            onClick={() => setInlineCreate((open) => !open)}
                        >
                            {showCreate ? "Hide New Session" : "New Session"}
                        </ActionButton>
                    )}
                </div>
            </header>

            {loadError && (
                <Notice tone="danger" role="alert">
                    {loadError}{" "}
                    <ActionButton
                        size="sm"
                        variant="outline"
                        onClick={() => setListRevision((n) => n + 1)}
                    >
                        Retry
                    </ActionButton>
                </Notice>
            )}

            {!sessions && !loadError && <p role="status">Loading sessions…</p>}

            {sessions && showCreate && (
                <Card>
                    <form className="space-y-4" onSubmit={(e) => void handleCreate(e)}>
                        <h3 className="text-lg font-semibold">Create New Session</h3>
                        {createError && (
                            <Notice tone="danger" role="alert">
                                {createError}
                            </Notice>
                        )}
                        <SessionScheduleFields
                            draft={createDraft}
                            centres={centres}
                            teams={teams}
                            onChange={setCreateDraft}
                        />
                        <ActionButton type="submit" variant="primary" disabled={createBusy}>
                            Create session
                        </ActionButton>
                    </form>
                </Card>
            )}

            {sessions && activeSessions.length === 0 && !showCreate && (
                <Card>
                    <p className="text-sm text-secondary">
                        {canCreateManually ? "No active sessions yet. Use New Session to create one."
                            : "No active sessions yet. Upload a CSV on Home to create one."}
                    </p>
                </Card>
            )}

            {sessions && !createOnly && activeSessions.length > 0 && (
                <>
                    {selectedFromHome ? (
                        !effectiveSessionId && <p>Choose a session on Home to manage its instructors and classes.</p>
                    ) : <Card className="space-y-2">
                        <label className="grid gap-1 text-sm font-medium text-secondary">
                            Selected session
                            <Select
                                value={effectiveSessionId}
                                onChange={(e) => {
                                    const nextId = e.target.value;
                                    setSelectedId(nextId);
                                    setSearchParams({ session: nextId });
                                }}
                            >
                                {activeSessions.map((s) => {
                                    const centreName =
                                        s.centre_name ??
                                        centres.find((c) => c.id === s.centre_id)?.name ??
                                        s.centre_id;
                                    const label = [
                                        getWeekdayLabel(s.weekday),
                                        formatSessionTermLabel(s.season, s.year, s.start_date),
                                        centreName,
                                    ]
                                        .filter(Boolean)
                                        .join(" · ");
                                    return (
                                        <option key={s.id} value={s.id}>
                                            {label}
                                        </option>
                                    );
                                })}
                            </Select>
                        </label>
                    </Card>}

                    {effectiveSessionId && (
                        <SessionWorkspace
                            key={`${userId}:${effectiveSessionId}:${selectedSession?.access}:${selectedSession?.canReadReports}`}
                            userId={userId}
                            sessionId={effectiveSessionId}
                            centres={editCentres}
                            teams={teams}
                            onSessionUpdated={(updated) => {
                                setSessions((prev) =>
                                    prev?.map((item) =>
                                        item.id === updated.id ? { ...item, ...updated } : item,
                                    ),
                                );
                            }}
                            onArchived={(archivedId) => {
                                setSessions((prev) =>
                                    prev?.filter((item) => item.id !== archivedId),
                                );
                                setSelectedId("");
                                if (searchParams.size) setSearchParams({});
                                if (!library) setListRevision((n) => n + 1);
                            }}
                        />
                    )}
                </>
            )}
        </PageShell>
    );
}
