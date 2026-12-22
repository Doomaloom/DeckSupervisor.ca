import { type FormEvent, useContext, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { NavigationSessionContext } from "../../../app/layout/useNavigationSession";
import { useDay } from "../../../app/providers/DayContext";
import {
    getCurrentSessionId,
    onCurrentSessionChanged,
    setCurrentSessionId,
} from "../../../lib/storage/sessionStorage";
import { ActionButton, Card, Notice, PageShell, Select } from "../../../general-components";
import {
    type AccountCapabilities,
    sessionsApi,
    type SwimmingCentre,
    type SwimmingSession,
} from "../../../lib/serverApi";
import { getSessionAccess, useSessionAccessTime } from "../../../shared/session/sessionAccess";
import { formatSessionTermLabel } from "../../../shared/session/sessionLabels";
import {
    SWIMMING,
    managesSwimming,
    type WorkflowCapabilities,
} from "../../../state/api/accounts/accountCapabilities";
import { readCurrentTeams } from "../../../state/api/staffing/teams";
import { getWeekdayLabel } from "../session-management/utils/swimmingSessions";
import { type TeamOption, type SessionDraft, emptyDraft, sessionFields } from "./sessionDrafts";
import { SessionScheduleFields } from "./SessionScheduleFields";
import { SessionWorkspace } from "./SessionWorkspace";

type Props = {
    selectedFromHome?: boolean;
    userId: string;
    capabilities: AccountCapabilities;
    workflowCapabilities: WorkflowCapabilities;
};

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
                ...sessionFields(createDraft),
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
