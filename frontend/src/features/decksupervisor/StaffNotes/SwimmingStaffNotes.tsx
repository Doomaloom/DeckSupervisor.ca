import { type FormEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
    ActionButton,
    Card,
    EmptyState,
    Notice,
    PageShell,
    SegmentedTabs,
    Select,
    Textarea,
} from "../../../general-components";
import {
    notesApi,
    reportsApi,
    type ScopedNoteType,
    type ScopedSessionNote,
    type AccountCapabilities,
    sessionsApi,
    staffApi,
    type SwimmingCentre,
    type SwimmingSession,
} from "../../../lib/serverApi";
import {
    getTemplateLatestVersionNo,
    type ReportBuilderPlaceOption,
    ReportSubmissionForm,
    type ReportSubmission,
    type ReportTemplate,
    ReportTemplateBuilder,
    type ReportTemplateVersion,
} from "../../../shared/report-builder";
import { getSessionAccess, useSessionAccessTime } from "../../../shared/session/sessionAccess";
import {
    formatSessionTermLabel,
    formatSessionTimeRange,
} from "../../../shared/session/sessionLabels";
import {
    managesSwimming,
    SWIMMING,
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

type StaffNotesTab = "notes" | "reports";
type NoteFilter = "all" | ScopedNoteType;

const NOTE_TYPE_OPTIONS: Array<{ value: ScopedNoteType; label: string }> = [
    { value: "general", label: "General" },
    { value: "recognition", label: "Recognition" },
    { value: "feedback", label: "Feedback" },
    { value: "coaching", label: "Coaching" },
    { value: "todo", label: "Todo" },
];

const MAX_NOTE_LENGTH = 2000;

function getNoteBody(note: ScopedSessionNote): string {
    return note.body ?? note.text ?? "";
}

function getNoteAuthorId(note: ScopedSessionNote): string {
    return note.author_account_id ?? note.created_by ?? "";
}

function formatNoteAuthorName(note: ScopedSessionNote): string {
    if (!note.author) return "Staff member";
    const full = [note.author.first_name, note.author.last_name]
        .filter(Boolean)
        .join(" ")
        .trim();
    return full || "Staff member";
}

function formatSessionOptionLabel(
    session: SwimmingSession,
    centres: SwimmingCentre[],
): string {
    const centreName =
        session.centre_name ||
        centres.find((c) => c.id === session.centre_id)?.name ||
        session.centre_id;
    const day = getWeekdayLabel(session.weekday);
    const term = formatSessionTermLabel(
        session.season,
        session.year,
        session.start_date,
    );
    const time = formatSessionTimeRange(
        normalizeTimeInput(session.start_time),
        normalizeTimeInput(session.end_time),
    );
    const parts = [day, term, time, centreName].filter(Boolean);
    const base = parts.join(" · ");
    const access = session.access ? ` (${formatAccessBadge(session.access)})` : "";
    const archived = session.archived_at ? " [Archived]" : "";
    return `${base}${access}${archived}`;
}

/**
 * Capability-driven Swimming Staff Notes & Reports page (Modules 13, 14).
 * Keeps session drafts and report selections local to the active account and session.
 */
export default function SwimmingStaffNotes(props: Props) {
    return <SwimmingStaffNotesPage key={props.userId} {...props} />;
}

function SwimmingStaffNotesPage({
    userId,
    capabilities,
    workflowCapabilities,
}: Props) {
    const isSwimmingProgrammer = managesSwimming(capabilities);
    const hasAccess =
        workflowCapabilities.supervisor ||
        workflowCapabilities.instructor ||
        isSwimmingProgrammer;

    const [sessions, setSessions] = useState<SwimmingSession[]>([]);
    const sessionAccessTime = useSessionAccessTime(sessions);
    const [centres, setCentres] = useState<SwimmingCentre[]>([]);
    const [scopedCentres, setScopedCentres] = useState<ReportBuilderPlaceOption[]>([]);
    const [scopedFamilies, setScopedFamilies] = useState<ReportBuilderPlaceOption[]>([]);
    const [loadingSessions, setLoadingSessions] = useState(hasAccess);
    const [sessionsError, setSessionsError] = useState("");
    const [selectedSessionId, setSelectedSessionId] = useState("");

    const [activeTab, setActiveTab] = useState<StaffNotesTab>("notes");

    const [templateChangeCount, setTemplateChangeCount] = useState(0);

    const programmerScopes = useMemo(
        () =>
            capabilities.roles
                .filter((r) => r.role === "programmer" && r.programId === SWIMMING)
                .flatMap((r) => r.scopes),
        [capabilities.roles],
    );

    const resolveScopedPlaces = useCallback(
        (
            mineCentres: SwimmingCentre[],
            appointments: {
                centres?: Array<{ id: string; name: string }>;
                families?: Array<{ id: string; name: string }>;
            } | null,
        ) => {
            const centreNames = new Map<string, string>();
            for (const c of mineCentres) centreNames.set(c.id, c.name);
            for (const c of appointments?.centres ?? []) centreNames.set(c.id, c.name);
            const familyNames = new Map<string, string>();
            for (const f of appointments?.families ?? []) familyNames.set(f.id, f.name);

            const nextCentres = new Map<string, ReportBuilderPlaceOption>();
            const nextFamilies = new Map<string, ReportBuilderPlaceOption>();
            for (const scope of programmerScopes) {
                if (scope.centreId) {
                    nextCentres.set(scope.centreId, {
                        id: scope.centreId,
                        name: centreNames.get(scope.centreId) ?? scope.centreId,
                    });
                }
                if (scope.familyId) {
                    nextFamilies.set(scope.familyId, {
                        id: scope.familyId,
                        name: familyNames.get(scope.familyId) ?? scope.familyId,
                    });
                }
            }
            setScopedCentres([...nextCentres.values()]);
            setScopedFamilies([...nextFamilies.values()]);
        },
        [programmerScopes],
    );

    useEffect(() => {
        if (!hasAccess) {
            setLoadingSessions(false);
            return;
        }
        let active = true;
        setLoadingSessions(true);
        setSessionsError("");

        const load = async () => {
            try {
                const [mineRes, apptRes] = await Promise.all([
                    sessionsApi.mine(),
                    isSwimmingProgrammer
                        ? staffApi.appointments().catch(() => null)
                        : Promise.resolve(null),
                ]);
                if (!active) return;
                const swimmingSessions = (mineRes.sessions ?? []).filter(
                    (s) => !s.program_id || s.program_id === SWIMMING,
                );
                const mineCentres = mineRes.centres ?? [];
                setSessions(swimmingSessions);
                setCentres(mineCentres);
                setSelectedSessionId((prev) =>
                    prev && swimmingSessions.some((s) => s.id === prev)
                        ? prev
                        : (swimmingSessions[0]?.id ?? ""),
                );
                if (isSwimmingProgrammer) {
                    resolveScopedPlaces(mineCentres, apptRes);
                }
            } catch (error) {
                if (!active) return;
                setSessionsError(
                    error instanceof Error
                        ? error.message
                        : "Failed to load accessible sessions.",
                );
            } finally {
                if (active) {
                    setLoadingSessions(false);
                }
            }
        };

        void load();
        return () => {
            active = false;
        };
    }, [hasAccess, isSwimmingProgrammer, resolveScopedPlaces, userId]);

    const accessibleSessions = sessions.flatMap((session) => {
        const permissions = getSessionAccess(session, sessionAccessTime);
        return permissions.mode ? [{ session, permissions }] : [];
    });
    const selected = accessibleSessions.find(({ session }) => session.id === selectedSessionId)
        ?? accessibleSessions[0];
    const selectedSession = selected?.session ?? null;
    const permissions = selected?.permissions;
    const canAccessSessionReports = permissions?.canReadReports ?? false;
    const canSeeReportsTab = isSwimmingProgrammer || canAccessSessionReports;
    const sessionScope = selectedSession
        ? JSON.stringify([selectedSession.id, permissions?.mode, permissions?.canWriteNotes,
            permissions?.canSubmitReports, selectedSession.archived_at])
        : "no-session";
    const visibleTab = activeTab === "reports" && !isSwimmingProgrammer && !canAccessSessionReports
        ? "notes"
        : activeTab;

    if (!hasAccess) {
        return (
            <PageShell id="staff-notes-page" data-component="swimming-staff-notes" maxWidth="5xl">
                <h2 className="text-2xl font-semibold text-secondary">
                    Notes &amp; Reports
                </h2>
                <Notice tone="info">
                    No Swimming sessions or staff note permissions are active for this account.
                </Notice>
            </PageShell>
        );
    }

    return (
        <PageShell
            id="staff-notes-page"
            data-component="swimming-staff-notes"
            maxWidth="5xl"
            className="min-w-0"
        >
            <header className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h2 className="text-2xl font-semibold text-secondary">
                        Notes &amp; Reports
                    </h2>
                    <p className="text-xs text-secondary/75">
                        Scoped to your assigned Swimming sessions and management scopes.
                    </p>
                </div>
            </header>

            {sessionsError && (
                <Notice tone="danger" role="alert">
                    {sessionsError}
                </Notice>
            )}

            <Card className="flex flex-col gap-4">
                {loadingSessions ? (
                    <p role="status" className="text-sm text-secondary/75">
                        Loading accessible sessions…
                    </p>
                ) : accessibleSessions.length === 0 ? (
                    <EmptyState>No accessible Swimming sessions found.</EmptyState>
                ) : (
                    <label className="flex flex-col gap-1 text-sm font-semibold text-secondary">
                        Session
                        <Select
                            aria-label="Session"
                            value={selectedSession?.id ?? ""}
                            onChange={(e) => setSelectedSessionId(e.target.value)}
                        >
                            {accessibleSessions.map(({ session, permissions }) => (
                                <option key={session.id} value={session.id}>
                                    {formatSessionOptionLabel({ ...session, access: permissions.mode }, centres)}
                                </option>
                            ))}
                        </Select>
                    </label>
                )}

                {canSeeReportsTab && (
                    <SegmentedTabs
                        activeKey={visibleTab}
                        onChange={(next) => setActiveTab(next)}
                        items={[
                            { key: "notes", label: "Session Notes" },
                            { key: "reports", label: "Session Reports" },
                        ]}
                    />
                )}
            </Card>

            <SessionNotes
                key={sessionScope}
                selectedSession={selectedSession}
                userId={userId}
                visible={visibleTab === "notes"}
            />

            {visibleTab === "reports" && canSeeReportsTab && (
                <div className="flex flex-col gap-6">
                    {selectedSession && canAccessSessionReports && (
                        <SessionReports
                            key={sessionScope}
                            selectedSession={selectedSession}
                            userId={userId}
                            templateChangeCount={templateChangeCount}
                        />
                    )}

                    {isSwimmingProgrammer && (
                        <ReportTemplateBuilder
                            programId={SWIMMING}
                            programLabel="Swimming"
                            centres={scopedCentres}
                            families={scopedFamilies}
                            onTemplatesChanged={() => setTemplateChangeCount((count) => count + 1)}
                        />
                    )}
                </div>
            )}
        </PageShell>
    );
}

type SessionNotesProps = {
    selectedSession: SwimmingSession | null;
    userId: string;
    visible: boolean;
};

function SessionNotes({ selectedSession, userId, visible }: SessionNotesProps) {
    // Notes state
    const [notes, setNotes] = useState<ScopedSessionNote[]>([]);
    const [loadingNotes, setLoadingNotes] = useState(Boolean(selectedSession));
    const [notesError, setNotesError] = useState("");
    const [noteActionError, setNoteActionError] = useState("");
    const [noteFilter, setNoteFilter] = useState<NoteFilter>("all");
    const [newNoteType, setNewNoteType] = useState<ScopedNoteType>("general");
    const [newNoteBody, setNewNoteBody] = useState("");
    const [savingNote, setSavingNote] = useState(false);
    const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
    const [editingNoteBody, setEditingNoteBody] = useState("");

    const sessionId = selectedSession?.id;
    useEffect(() => {
        if (!sessionId) return;
        let active = true;
        setLoadingNotes(true);
        notesApi.list(sessionId).then(
            ({ notes }) => {
                if (active && selectedSession && getSessionAccess(selectedSession).mode) setNotes(notes);
            },
            (error: unknown) => {
                if (active) {
                    setNotes([]);
                    setNotesError(error instanceof Error ? error.message : "Failed to load session notes.");
                }
            },
        ).finally(() => {
            if (active) setLoadingNotes(false);
        });
        return () => {
            active = false;
        };
    }, [sessionId, selectedSession]);

    const permissions = selectedSession && getSessionAccess(selectedSession);
    const sessionAccess = permissions ? permissions.mode : "";
    const isSessionArchived = Boolean(selectedSession?.archived_at);
    const isSessionManager =
        sessionAccess === "responsible" || sessionAccess === "oversight";
    const canWriteNotes = !isSessionArchived && Boolean(permissions && permissions.canWriteNotes);
    const visibleNotes =
        noteFilter === "all"
            ? notes
            : notes.filter((n) => n.note_type === noteFilter);

    const handleCreateNote = async (event: FormEvent) => {
        event.preventDefault();
        if (!selectedSession || loadingNotes || !canWriteNotes || !getSessionAccess(selectedSession).canWriteNotes) return;
        setNoteActionError("");
        const trimmed = newNoteBody.trim();
        if (!trimmed) {
            setNoteActionError("Enter note text before saving.");
            return;
        }
        if (newNoteBody.length > MAX_NOTE_LENGTH) {
            setNoteActionError(`Notes must be at most ${MAX_NOTE_LENGTH} characters.`);
            return;
        }
        setSavingNote(true);
        try {
            const res = await notesApi.create({
                session_id: selectedSession.id,
                note_type: newNoteType,
                body: trimmed,
            });
            if (!getSessionAccess(selectedSession).canWriteNotes) return;
            setNotes((prev) => [res.note, ...prev.filter((note) => note.id !== res.note.id)]);
            setNewNoteBody("");
        } catch (error) {
            setNoteActionError(
                error instanceof Error ? error.message : "Failed to save note.",
            );
        } finally {
            setSavingNote(false);
        }
    };

    const handleToggleTodo = async (note: ScopedSessionNote) => {
        if (getNoteAuthorId(note) !== userId || !canWriteNotes || !selectedSession || !getSessionAccess(selectedSession).canWriteNotes) return;
        setNoteActionError("");
        try {
            const res = await notesApi.update(note.id, { done: !note.done });
            setNotes((prev) =>
                prev.map((item) =>
                    item.id === note.id ? res.note : item,
                ),
            );
        } catch (error) {
            setNoteActionError(
                error instanceof Error ? error.message : "Failed to update todo.",
            );
        }
    };

    const handleSaveEditedNote = async (noteId: string) => {
        if (!canWriteNotes || !selectedSession || !getSessionAccess(selectedSession).canWriteNotes) return;
        setNoteActionError("");
        const trimmed = editingNoteBody.trim();
        if (!trimmed) {
            setNoteActionError("Note text cannot be empty.");
            return;
        }
        if (editingNoteBody.length > MAX_NOTE_LENGTH) {
            setNoteActionError(`Notes must be at most ${MAX_NOTE_LENGTH} characters.`);
            return;
        }
        try {
            const res = await notesApi.update(noteId, { body: trimmed });
            setNotes((prev) =>
                prev.map((item) =>
                    item.id === noteId ? res.note : item,
                ),
            );
            setEditingNoteId(null);
            setEditingNoteBody("");
        } catch (error) {
            setNoteActionError(
                error instanceof Error ? error.message : "Failed to update note.",
            );
        }
    };

    const handleDeleteNote = async (noteId: string) => {
        setNoteActionError("");
        try {
            await notesApi.remove(noteId);
            setNotes((prev) => prev.filter((item) => item.id !== noteId));
        } catch (error) {
            setNoteActionError(
                error instanceof Error ? error.message : "Failed to delete note.",
            );
        }
    };

    if (!visible) return null;
    return (
        <Card className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-lg font-semibold text-secondary">
                    Session Notes
                </h3>
                <label className="flex items-center gap-2 text-xs font-semibold text-secondary">
                    <span>Filter</span>
                    <Select
                        aria-label="Filter notes"
                        value={noteFilter}
                        onChange={(e) =>
                            setNoteFilter(e.target.value as NoteFilter)
                        }
                    >
                        <option value="all">All types</option>
                        {NOTE_TYPE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                                {opt.label}
                            </option>
                        ))}
                    </Select>
                </label>
            </div>

            {notesError && (
                <Notice tone="danger" role="alert">
                    {notesError}
                </Notice>
            )}
            {noteActionError && (
                <Notice tone="danger" role="alert">
                    {noteActionError}
                </Notice>
            )}

            {selectedSession && isSessionArchived && (
                <Notice tone="warning">
                    This session is archived. Creating and editing notes are disabled.
                </Notice>
            )}

            {selectedSession && sessionAccess === "oversight" && !canWriteNotes && !isSessionArchived && (
                <Notice tone="info">
                    Overseeing programmers can review and remove notes, while session supervisors and instructors author notes.
                </Notice>
            )}

            {selectedSession && canWriteNotes && (
                <form
                    onSubmit={handleCreateNote}
                    className="flex flex-col gap-3 rounded-2xl border border-secondary/20 bg-bg p-4"
                >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <label className="flex items-center gap-2 text-xs font-semibold text-secondary">
                            <span>Note Type</span>
                            <Select
                                aria-label="Note Type"
                                value={newNoteType}
                                onChange={(e) =>
                                    setNewNoteType(e.target.value as ScopedNoteType)
                                }
                            >
                                {NOTE_TYPE_OPTIONS.map((opt) => (
                                    <option key={opt.value} value={opt.value}>
                                        {opt.label}
                                    </option>
                                ))}
                            </Select>
                        </label>
                        <span className="text-xs text-secondary/70">
                            {newNoteBody.length}/{MAX_NOTE_LENGTH}
                        </span>
                    </div>

                    <Textarea
                        aria-label="Note body"
                        maxLength={MAX_NOTE_LENGTH}
                        placeholder="Write a session note (do not include participant names, emails, or phone numbers)"
                        value={newNoteBody}
                        onChange={(e) => setNewNoteBody(e.target.value)}
                    />

                    <div className="flex justify-end">
                        <ActionButton
                            type="submit"
                            variant="secondary"
                            disabled={savingNote || loadingNotes}
                        >
                            {savingNote ? "Saving…" : "Add Note"}
                        </ActionButton>
                    </div>
                </form>
            )}

            {!selectedSession ? (
                <EmptyState>Select a session to view notes.</EmptyState>
            ) : loadingNotes ? (
                <p role="status" className="text-sm text-secondary/75">
                    Loading notes…
                </p>
            ) : visibleNotes.length === 0 ? (
                <EmptyState>No notes recorded for this view.</EmptyState>
            ) : (
                <div className="flex flex-col gap-3">
                    {visibleNotes.map((note) => {
                        const isOwn = getNoteAuthorId(note) === userId;
                        const canEdit =
                            isOwn &&
                            canWriteNotes;
                        const canDelete = canEdit || isSessionManager;
                        const isEditing = editingNoteId === note.id;
                        const body = getNoteBody(note);

                        return (
                            <div
                                key={note.id}
                                className="flex flex-col gap-2 rounded-2xl border border-secondary/20 bg-bg p-4"
                            >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-secondary/75">
                                        <span className="rounded-full border border-secondary/30 px-2 py-0.5 uppercase">
                                            {note.note_type}
                                        </span>
                                        <span>{formatNoteAuthorName(note)}</span>
                                        <span>
                                            {new Date(note.created_at).toLocaleString()}
                                        </span>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2">
                                        {note.note_type === "todo" && (
                                            <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-secondary">
                                                <input
                                                    type="checkbox"
                                                    aria-label={`Mark todo done: ${body.slice(0, 30)}`}
                                                    checked={Boolean(note.done)}
                                                    disabled={!canEdit}
                                                    onChange={() => void handleToggleTodo(note)}
                                                />
                                                Done
                                            </label>
                                        )}
                                        {canEdit && !isEditing && (
                                            <ActionButton
                                                size="sm"
                                                variant="outline"
                                                onClick={() => {
                                                    setEditingNoteId(note.id);
                                                    setEditingNoteBody(body);
                                                }}
                                            >
                                                Edit
                                            </ActionButton>
                                        )}
                                        {canDelete && (
                                            <ActionButton
                                                size="sm"
                                                variant="danger"
                                                onClick={() => void handleDeleteNote(note.id)}
                                            >
                                                Delete
                                            </ActionButton>
                                        )}
                                    </div>
                                </div>

                                {isEditing ? (
                                    <div className="flex flex-col gap-2">
                                        <Textarea
                                            aria-label="Edit note body"
                                            maxLength={MAX_NOTE_LENGTH}
                                            value={editingNoteBody}
                                            onChange={(e) =>
                                                setEditingNoteBody(e.target.value)
                                            }
                                        />
                                        <div className="flex items-center justify-between text-xs text-secondary/70">
                                            <span>
                                                {editingNoteBody.length}/{MAX_NOTE_LENGTH}
                                            </span>
                                            <div className="flex gap-2">
                                                <ActionButton
                                                    size="sm"
                                                    variant="ghost"
                                                    onClick={() => {
                                                        setEditingNoteId(null);
                                                        setEditingNoteBody("");
                                                    }}
                                                >
                                                    Cancel
                                                </ActionButton>
                                                <ActionButton
                                                    size="sm"
                                                    variant="secondary"
                                                    onClick={() =>
                                                        void handleSaveEditedNote(note.id)
                                                    }
                                                >
                                                    Save
                                                </ActionButton>
                                            </div>
                                        </div>
                                    </div>
                                ) : (
                                    <p
                                        className={`whitespace-pre-wrap text-sm text-secondary ${
                                            note.note_type === "todo" && note.done
                                                ? "line-through opacity-60"
                                                : ""
                                        }`}
                                    >
                                        {body}
                                    </p>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}
        </Card>
    );
}

type SessionReportsProps = {
    selectedSession: SwimmingSession;
    userId: string;
    templateChangeCount: number;
};

function getSubmissionVersion(submission: ReportSubmission): ReportTemplateVersion | null {
    if (submission.title && submission.fields) {
        return {
            template_id: submission.template_id,
            version_no: submission.version_no,
            title: submission.title,
            fields: submission.fields,
        };
    }
    return submission.version ?? null;
}

function SessionReports({ selectedSession, userId, templateChangeCount }: SessionReportsProps) {
    const sessionId = selectedSession.id;
    const [templates, setTemplates] = useState<ReportTemplate[]>([]);
    const [submissions, setSubmissions] = useState<ReportSubmission[]>([]);
    const [loadingReports, setLoadingReports] = useState(true);
    const [reportsError, setReportsError] = useState("");
    const [selectedTemplateId, setSelectedTemplateId] = useState("");
    const [selectedSubmissionId, setSelectedSubmissionId] = useState("");
    const active = useRef(false);
    const requestNumber = useRef(0);

    useLayoutEffect(() => {
        active.current = true;
        return () => {
            active.current = false;
            ++requestNumber.current;
        };
    }, []);

    const loadSessionReportsData = useCallback(async () => {
        if (!active.current) return;
        const request = ++requestNumber.current;
        setLoadingReports(true);
        setReportsError("");
        try {
            const [subRes, tplRes] = await Promise.all([
                reportsApi.submissions(sessionId),
                reportsApi.templates(SWIMMING, { sessionId }),
            ]);
            if (requestNumber.current !== request || !getSessionAccess(selectedSession).canReadReports) return;
            const subs = subRes.submissions.filter((sub) => sub.session_id === sessionId);
            setSubmissions(subs);
            setSelectedSubmissionId((prev) =>
                subs.some((sub) => sub.id === prev) ? prev : (subs[0]?.id ?? ""),
            );

            const published = tplRes.templates.filter((template) => getTemplateLatestVersionNo(template) > 0);
            setTemplates(published);
            setSelectedTemplateId((prev) =>
                published.some((template) => template.id === prev) ? prev : (published[0]?.id ?? ""),
            );
        } catch (error) {
            if (requestNumber.current !== request) return;
            setSubmissions([]);
            setTemplates([]);
            setReportsError(error instanceof Error ? error.message : "Failed to load session reports.");
        } finally {
            if (requestNumber.current === request) setLoadingReports(false);
        }
    }, [sessionId, selectedSession]);

    useEffect(() => {
        void loadSessionReportsData();
    }, [loadSessionReportsData, templateChangeCount]);

    const permissions = getSessionAccess(selectedSession);
    const isSessionArchived = Boolean(selectedSession.archived_at);
    const isSessionManager = permissions.mode === "responsible" || permissions.mode === "oversight";
    const canSubmitReports = !isSessionArchived && permissions.canSubmitReports;
    const selectedTemplate = templates.find((template) => template.id === selectedTemplateId);
    const selectedTemplateVersion = selectedTemplate?.versions?.find(
        (version) => version.version_no === getTemplateLatestVersionNo(selectedTemplate),
    ) ?? null;
    const selectedSubmission = submissions.find((submission) => submission.id === selectedSubmissionId);
    const authorDeadline = selectedSubmission && !isSessionManager && canSubmitReports &&
        selectedSubmission.author_account_id === userId
        ? Date.parse(selectedSubmission.created_at) + 24 * 60 * 60 * 1000
        : NaN;
    const canDeleteAsAuthor = Date.now() < authorDeadline;
    const [, refreshDeadline] = useState(0);
    useEffect(() => {
        if (!canDeleteAsAuthor) return;
        const delay = authorDeadline - Date.now();
        const timer = window.setTimeout(() => refreshDeadline((tick) => tick + 1), delay);
        return () => window.clearTimeout(timer);
    }, [authorDeadline, canDeleteAsAuthor]);
    const selectedSubmissionVersion = selectedSubmission ? getSubmissionVersion(selectedSubmission) : null;

    return (
        <Card className="flex flex-col gap-4">
            <h3 className="text-lg font-semibold text-secondary">
                Session Reports
            </h3>

            {reportsError && (
                <Notice tone="danger" role="alert">
                    {reportsError}
                </Notice>
            )}

            {loadingReports ? (
                <p role="status" className="text-sm text-secondary/75">
                    Loading reports…
                </p>
            ) : (
                <>
                    {canSubmitReports && (
                        <div className="flex flex-col gap-3 rounded-2xl border border-secondary/20 bg-bg p-4">
                            <h4 className="text-sm font-semibold text-secondary">
                                New Report Submission
                            </h4>
                            {templates.length === 0 ? (
                                <p className="text-xs text-secondary/75">
                                    No published report templates are available for this session&apos;s centre.
                                </p>
                            ) : (
                                <>
                                    <label className="flex flex-col gap-1 text-xs font-semibold text-secondary">
                                        Report Template
                                        <Select
                                            aria-label="Report Template"
                                            value={selectedTemplateId}
                                            onChange={(e) =>
                                                setSelectedTemplateId(
                                                    e.target.value,
                                                )
                                            }
                                        >
                                            {templates.map((tpl) => (
                                                <option key={tpl.id} value={tpl.id}>
                                                    {tpl.title} (V
                                                    {getTemplateLatestVersionNo(tpl)})
                                                </option>
                                            ))}
                                        </Select>
                                    </label>

                                    {selectedTemplate && (
                                        <ReportSubmissionForm
                                            sessionId={selectedSession.id}
                                            templateId={selectedTemplate.id}
                                            version={selectedTemplateVersion}
                                            onSubmit={async (body) => {
                                                await reportsApi.submit(body);
                                                await loadSessionReportsData();
                                            }}
                                            onReloadConflict={loadSessionReportsData}
                                        />
                                    )}
                                </>
                            )}
                        </div>
                    )}

                    <div className="flex flex-col gap-3">
                        <h4 className="text-sm font-semibold text-secondary">
                            Submitted Reports ({submissions.length})
                        </h4>
                        {submissions.length === 0 ? (
                            <EmptyState>
                                No reports submitted for this session yet.
                            </EmptyState>
                        ) : (
                            <>
                                <div className="flex flex-wrap gap-2">
                                    {submissions.map((sub) => {
                                        const active =
                                            sub.id === selectedSubmissionId;
                                        return (
                                            <ActionButton
                                                key={sub.id}
                                                size="sm"
                                                variant={
                                                    active
                                                        ? "secondary"
                                                        : "outline"
                                                }
                                                onClick={() =>
                                                    setSelectedSubmissionId(sub.id)
                                                }
                                            >
                                                {getSubmissionVersion(sub)?.title ?? sub.template_title ?? "Report"}{" "}
                                                · V{sub.version_no} (Rev{" "}
                                                {sub.revision})
                                            </ActionButton>
                                        );
                                    })}
                                </div>

                                {selectedSubmission && (
                                    <ReportSubmissionForm
                                        sessionId={selectedSession.id}
                                        submission={selectedSubmission}
                                        version={selectedSubmissionVersion}
                                        readOnly={
                                            selectedSubmission.author_account_id !==
                                                userId ||
                                            !canSubmitReports
                                        }
                                        canDelete={isSessionManager || canDeleteAsAuthor}
                                        onUpdate={async (id, body) => {
                                            await reportsApi.updateSubmission(id, body);
                                            await loadSessionReportsData();
                                        }}
                                        onDelete={async (sub) => {
                                            await reportsApi.removeSubmission(sub.id, sub.revision);
                                            await loadSessionReportsData();
                                        }}
                                        onReloadConflict={loadSessionReportsData}
                                        onPrint={async () => {
                                            const result = await reportsApi.submissions(sessionId, selectedSubmission.id);
                                            const submission = result.submissions.find(
                                                (sub) => sub.id === selectedSubmission.id && sub.session_id === sessionId,
                                            );
                                            const version = submission && getSessionAccess(selectedSession).canReadReports
                                                ? getSubmissionVersion(submission)
                                                : null;
                                            if (!submission || !version) {
                                                throw new Error("The submitted report is unavailable.");
                                            }
                                            return { submission, version };
                                        }}
                                    />
                                )}
                            </>
                        )}
                    </div>
                </>
            )}
        </Card>
    );
}
