import { type FormEvent, useEffect, useState } from "react";
import { ActionButton, Card, Notice } from "../../../general-components";
import {
    sessionsApi,
    type SwimmingCentre,
    type SwimmingSession,
    type SwimmingSessionAccess,
    type SwimmingSessionInstructor,
} from "../../../lib/serverApi";
import { useSessionAccessTime } from "../../../shared/session/sessionAccess";
import { formatSessionTermLabel, formatSessionTimeRange } from "../../../shared/session/sessionLabels";
import { instructorLinkConflict } from "../session-management/utils/instructorLinks";
import {
    formatAccessBadge,
    getWeekdayLabel,
    isConflictError,
    normalizeTimeInput,
} from "../session-management/utils/swimmingSessions";
import {
    type TeamOption,
    type SessionDraft,
    type EditableInstructorRow,
    emptyDraft,
    draftFromSession,
    sessionFields,
    instructorDraft,
} from "./sessionDrafts";
import { SessionScheduleFields } from "./SessionScheduleFields";
import { SessionInstructorEditor } from "./SessionInstructorEditor";

type SessionDetail = {
    session: SwimmingSession;
    access: SwimmingSessionAccess;
    instructors: SwimmingSessionInstructor[];
};

export function SessionWorkspace({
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
                setDetail({
                    session: data.session,
                    access: data.access,
                    instructors: activeInstructors,
                });
                setDraft(draftFromSession(data.session));
                setInstructorRows(activeInstructors.map(instructorDraft));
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

    const { session, access, instructors } = detail;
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

    function handleLinked(instructorId: string, accountId: string | null) {
        // Linking is saved immediately. Update the draft too, without replacing
        // unsaved names or additions with the last saved schedule.
        setDetail(current => current && ({
            ...current,
            instructors: current.instructors.map(row =>
                row.id === instructorId ? { ...row, account_id: accountId } : row
            ),
        }));
        setInstructorRows(rows => rows.map(row =>
            row.id === instructorId ? { ...row, account_id: accountId, link_account_id: undefined } : row
        ));
        setStatusMessage(accountId ? "Instructor linked." : "Instructor unlinked.");
    }

    async function handleSaveSession(event: FormEvent) {
        event.preventDefault();
        if (busy || !detail) return;
        setBusy(true);
        setStatusMessage("");
        setErrorMessage("");
        setConflictDetected(false);
        try {
            const fields = sessionFields(draft);
            const response = await sessionsApi.update(session.id, {
                ...fields,
                expected_revision: session.revision,
            });
            const updatedSession: SwimmingSession = response?.session ?? {
                ...session,
                centre_name: centres.find((centre) => centre.id === draft.centre_id)?.name,
                ...fields,
                revision: session.revision + 1,
            };
            setDetail({ ...detail, session: updatedSession });
            setDraft(draftFromSession(updatedSession));
            onSessionUpdated(updatedSession);
            setStatusMessage("Session saved.");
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
                ...(row.link_account_id && { link_account_id: row.link_account_id }),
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
            setInstructorRows(activeInstructors.map(instructorDraft));
            onSessionUpdated(updatedSession);
            setStatusMessage("Instructors saved.");
        } catch (err) {
            const linkConflict = instructorLinkConflict(err);
            if (linkConflict) {
                setErrorMessage(linkConflict);
            } else if (isConflictError(err)) {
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

                    <SessionInstructorEditor
                        sessionId={session.id}
                        savedInstructors={savedInstructors}
                        instructorRows={instructorRows}
                        setInstructorRows={setInstructorRows}
                        busy={busy}
                        linkError={linkError}
                        onLinkError={setLinkError}
                        onLinked={handleLinked}
                        onSave={handleSaveInstructors}
                    />
                </>
            )}
        </div>
    );
}
