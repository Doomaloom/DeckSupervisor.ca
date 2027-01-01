import { type FormEvent, useEffect, useState } from "react";
import { ActionButton, Card, Notice } from "../../../general-components";
import {
    sessionsApi,
    type SwimmingCentre,
    type SwimmingClass,
    type SwimmingSessionInstructor,
    type SwimmingSession,
    type SwimmingSessionAccess,
} from "../../../lib/serverApi";
import { useSessionAccessTime } from "../../../shared/session/sessionAccess";
import { formatSessionTermLabel } from "../../../shared/session/sessionLabels";
import { rosterLockError } from "../Schematic/utils/confirmedLocks";
import { instructorLinkConflict } from "../session-management/utils/instructorLinks";
import {
    formatAccessBadge,
    getWeekdayLabel,
    isConflictError,
} from "../session-management/utils/swimmingSessions";
import {
    type TeamOption,
    type SessionDraft,
    type EditableInstructorRow,
    emptyDraft,
    draftFromSession,
    sessionFields,
    instructorDrafts,
} from "./sessionDrafts";
import { SessionScheduleFields } from "./SessionScheduleFields";
import { SessionInstructorEditor } from "./SessionInstructorEditor";

type SessionDetail = {
    session: SwimmingSession;
    classes: SwimmingClass[];
    instructors: SwimmingSessionInstructor[];
    access: SwimmingSessionAccess;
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

    useEffect(() => {
        const controller = new AbortController();
        setDetail(undefined);
        setLoadError("");
        setStatusMessage("");
        setErrorMessage("");
        setConflictDetected(false);
        sessionsApi
            .current(sessionId, controller.signal)
            .then((data) => {
                if (controller.signal.aborted) return;
                if (data.session.id !== sessionId) throw new Error("Session changed.");
                setDetail({ session: data.session, access: data.access, classes: data.classes ?? [], instructors: data.instructors ?? [] });
                setDraft(draftFromSession(data.session));
                setInstructorRows(instructorDrafts(data.instructors ?? []));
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

    const { session, access } = detail;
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

    async function handleLink(instructorId: string, accountId: string | null) {
        if (busy) return;
        setBusy(true);
        setStatusMessage("");
        try {
            await sessionsApi.linkInstructor(session.id, instructorId, accountId);
        } finally {
            setBusy(false);
        }
        // Keep unsaved roster edits, clearing any selection superseded by this link.
        setInstructorRows(rows => rows.map(row =>
            row.id === instructorId ? { ...row, account_id: accountId, link_account_id: undefined, choice: undefined } : row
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
            if (session.centre_id !== updatedSession.centre_id || session.season !== updatedSession.season ||
                session.year !== updatedSession.year) {
                // Refresh scoped request labels without discarding pending instructor edits.
                try {
                    const snapshot = await sessionsApi.current(session.id);
                    if (snapshot.session.id !== session.id || snapshot.session.revision !== updatedSession.revision) {
                        throw new Error("Session changed");
                    }
                    setDetail({ ...detail, session: updatedSession, classes: snapshot.classes ?? [] });
                } catch {
                    setLoadError("Session saved. Reload to check the instructor requests for this session.");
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
                ...(row.link_account_id && { link_account_id: row.link_account_id }),
                position: idx,
            }));
            const response = await sessionsApi.replaceInstructors(
                session.id,
                roster,
                session.revision,
            );
            const nextRevision = response.revision ?? session.revision + 1;
            const updatedSession = { ...session, revision: nextRevision };
            setDetail({ ...detail, session: updatedSession, instructors: response.instructors ?? [] });
            setInstructorRows(instructorDrafts(response.instructors ?? []));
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
                <h3 className="text-xl font-semibold">{title} - {centreName}</h3>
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
                        {instructorRows.length === 0 ? (
                            <p className="text-sm text-secondary/75">No instructors scheduled.</p>
                        ) : (
                            <ul className="space-y-1 text-sm">
                                {instructorRows.map((inst) => (
                                    <li key={inst.clientKey}>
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
                        instructorRows={instructorRows}
                        lockError={rosterLockError(detail.classes, detail.instructors, instructorRows)}
                        setInstructorRows={setInstructorRows}
                        busy={busy}
                        onLink={handleLink}
                        onSave={handleSaveInstructors}
                    />
                </>
            )}
        </div>
    );
}
