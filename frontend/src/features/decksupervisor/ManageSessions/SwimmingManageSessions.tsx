import { useContext, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { NavigationSessionContext } from "../../../app/layout/useNavigationSession";
import {
    getCurrentSessionId,
    onCurrentSessionChanged,
} from "../../../lib/storage/sessionStorage";
import { ActionButton, Card, Notice, PageShell } from "../../../general-components";
import {
    sessionsApi,
    type SwimmingCentre,
    type SwimmingSession,
} from "../../../lib/serverApi";
import { getSessionAccess, useSessionAccessTime } from "../../../shared/session/sessionAccess";
import type { WorkflowCapabilities } from "../../../state/api/accounts/accountCapabilities";
import { readCurrentTeams } from "../../../state/api/staffing/teams";
import type { TeamOption } from "./sessionDrafts";
import { SessionWorkspace } from "./SessionWorkspace";

type Props = {
    userId: string;
    workflowCapabilities: WorkflowCapabilities;
};

/**
 * Capability-driven Swimming Session Management & Direct Instructor Linking (Modules 4, 6).
 * Keeps all session, centre, instructor, and email data strictly out of Redux.
 */
export default function SwimmingManageSessions({
    userId,
    workflowCapabilities,
}: Props) {
    const [searchParams, setSearchParams] = useSearchParams();
    const { library } = useContext(NavigationSessionContext);

    const [sessions, setSessions] = useState<SwimmingSession[]>();
    const sessionAccessTime = useSessionAccessTime(sessions);
    const [centres, setCentres] = useState<SwimmingCentre[]>([]);
    const [teams, setTeams] = useState<TeamOption[]>([]);
    const [loadError, setLoadError] = useState("");
    const [listRevision, setListRevision] = useState(0);

    // Home owns selection. A stale URL or a changed session list cannot select another session.
    const [selectedId, setSelectedId] = useState(getCurrentSessionId);
    useEffect(() => onCurrentSessionChanged(setSelectedId), []);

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
        }).catch(() => {
            if (!controller.signal.aborted) setLoadError("Could not load sessions.");
        });
        return () => controller.abort();
    }, [isSupervisor, userId, listRevision, library]);

    const activeSessions = (sessions ?? []).flatMap((session) => {
        const permissions = getSessionAccess(session, sessionAccessTime);
        if (!permissions.canReadReports) return [];
        return permissions.mode ? [{ ...session, access: permissions.mode, canReadReports: permissions.canReadReports }] : [];
    });
    const selectedSession = activeSessions.find((session) => session.id === selectedId);
    const effectiveSessionId = selectedSession?.id ?? "";
    const editCentres = selectedSession?.centre_name && !centres.some(row => row.id === selectedSession.centre_id)
        ? [...centres, { id: selectedSession.centre_id, name: selectedSession.centre_name }]
        : centres;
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

    return (
        <PageShell maxWidth="6xl" id="manage-sessions-page" data-component="manage-sessions-page">
            <header className="flex flex-wrap items-center justify-between gap-4">
                <div>
                    <h2 className="text-2xl font-semibold text-secondary">
                        Manage Sessions
                    </h2>
                    <p className="text-sm text-secondary/75">
                        Edit session details, schedule instructors and link accounts.
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                    <Link
                        to="/"
                        className="rounded-2xl border border-secondary/40 bg-accent px-4 py-2 text-sm font-semibold text-secondary transition hover:bg-bg"
                    >
                        Switch session on Home
                    </Link>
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

            {sessions && activeSessions.length === 0 && (
                <Card>
                    <p className="text-sm text-secondary">
                        No active sessions yet. Upload a CSV on Home to create one.
                    </p>
                </Card>
            )}

            {sessions && activeSessions.length > 0 && (
                <>
                    {!effectiveSessionId && <p>Choose a session on Home to edit its details and manage instructors.</p>}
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
