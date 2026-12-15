import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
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
} from "../../../lib/api/reports";
import {
    type AccountCapabilities,
    sessionsApi,
    staffApi,
    type SwimmingCentre,
    type SwimmingSession,
} from "../../../lib/serverApi";
import {
    getTemplateCentreId,
    getTemplateLatestVersionNo,
    type ReportAnswers,
    type ReportBuilderPlaceOption,
    ReportSubmissionForm,
    type ReportSubmission,
    type ReportTemplate,
    ReportTemplateBuilder,
    type ReportTemplateTransport,
    type ReportTemplateVersion,
} from "../../../shared/report-builder";
import {
    formatSessionTermLabel,
    formatSessionTimeRange,
} from "../../../shared/session/sessionLabels";
import {
    managesSwimming,
    SWIMMING,
    type WorkflowCapabilities,
} from "../../../state/api/accountCapabilities";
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
 * Keeps all notes, templates, drafts, and submissions out of Redux, scoped strictly by userId.
 */
export default function SwimmingStaffNotes({
    userId,
    capabilities,
    workflowCapabilities,
}: Props) {
    const activeUserRef = useRef(userId);
    activeUserRef.current = userId;

    const isSwimmingProgrammer = managesSwimming(capabilities);
    const hasAccess =
        workflowCapabilities.supervisor ||
        workflowCapabilities.instructor ||
        isSwimmingProgrammer;

    const [sessions, setSessions] = useState<SwimmingSession[]>([]);
    const [centres, setCentres] = useState<SwimmingCentre[]>([]);
    const [scopedCentres, setScopedCentres] = useState<ReportBuilderPlaceOption[]>([]);
    const [scopedFamilies, setScopedFamilies] = useState<ReportBuilderPlaceOption[]>([]);
    const [loadingSessions, setLoadingSessions] = useState(hasAccess);
    const [sessionsError, setSessionsError] = useState("");
    const [selectedSessionId, setSelectedSessionId] = useState("");

    const [activeTab, setActiveTab] = useState<StaffNotesTab>("notes");

    // Notes state
    const [notes, setNotes] = useState<ScopedSessionNote[]>([]);
    const [loadingNotes, setLoadingNotes] = useState(false);
    const [notesError, setNotesError] = useState("");
    const [noteActionError, setNoteActionError] = useState("");
    const [noteFilter, setNoteFilter] = useState<NoteFilter>("all");
    const [newNoteType, setNewNoteType] = useState<ScopedNoteType>("general");
    const [newNoteBody, setNewNoteBody] = useState("");
    const [savingNote, setSavingNote] = useState(false);
    const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
    const [editingNoteBody, setEditingNoteBody] = useState("");

    // Reports state
    const [templates, setTemplates] = useState<ReportTemplate[]>([]);
    const [submissions, setSubmissions] = useState<ReportSubmission[]>([]);
    const [loadingReports, setLoadingReports] = useState(false);
    const [reportsError, setReportsError] = useState("");
    const [selectedTemplateId, setSelectedTemplateId] = useState("");
    const [selectedSubmissionId, setSelectedSubmissionId] = useState("");
    const [versionCache, setVersionCache] = useState<Record<string, ReportTemplateVersion>>({});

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
                if (!active || activeUserRef.current !== userId) return;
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
                if (!active || activeUserRef.current !== userId) return;
                setSessionsError(
                    error instanceof Error
                        ? error.message
                        : "Failed to load accessible sessions.",
                );
            } finally {
                if (active && activeUserRef.current === userId) {
                    setLoadingSessions(false);
                }
            }
        };

        void load();
        return () => {
            active = false;
        };
    }, [hasAccess, isSwimmingProgrammer, resolveScopedPlaces, userId]);

    const selectedSession = useMemo(
        () => sessions.find((s) => s.id === selectedSessionId) ?? null,
        [sessions, selectedSessionId],
    );

    const loadNotes = useCallback(
        async (sessionId: string, signal?: { cancelled: boolean }) => {
            if (!sessionId) {
                setNotes([]);
                return;
            }
            setLoadingNotes(true);
            setNotesError("");
            try {
                const res = await notesApi.list(sessionId);
                if (signal?.cancelled || activeUserRef.current !== userId) return;
                setNotes(res.notes ?? []);
            } catch (error) {
                if (signal?.cancelled || activeUserRef.current !== userId) return;
                setNotes([]);
                setNotesError(
                    error instanceof Error ? error.message : "Failed to load session notes.",
                );
            } finally {
                if (!signal?.cancelled && activeUserRef.current === userId) {
                    setLoadingNotes(false);
                }
            }
        },
        [userId],
    );

    useEffect(() => {
        if (!selectedSessionId) {
            setNotes([]);
            return;
        }
        const signal = { cancelled: false };
        setNoteActionError("");
        setEditingNoteId(null);
        void loadNotes(selectedSessionId, signal);
        return () => {
            signal.cancelled = true;
        };
    }, [loadNotes, selectedSessionId]);

    const canAccessSessionReports = Boolean(
        selectedSession && selectedSession.access !== "linked",
    );
    const canSeeReportsTab = isSwimmingProgrammer || workflowCapabilities.supervisor || canAccessSessionReports;

    const loadSessionReportsData = useCallback(
        async (session: SwimmingSession | null, signal?: { cancelled: boolean }) => {
            if (!session || session.access === "linked") {
                setSubmissions([]);
                return;
            }
            setLoadingReports(true);
            setReportsError("");
            try {
                const [subRes, tplRes] = await Promise.all([
                    reportsApi.submissions(session.id),
                    reportsApi.templates(SWIMMING).catch(() => ({ templates: [] })),
                ]);
                if (signal?.cancelled || activeUserRef.current !== userId) return;

                const subs = subRes.submissions ?? [];
                setSubmissions(subs);
                setSelectedSubmissionId((prev) =>
                    prev && subs.some((s) => s.id === prev) ? prev : (subs[0]?.id ?? ""),
                );

                const published = (tplRes.templates ?? []).filter(
                    (tpl) =>
                        tpl.program_id === SWIMMING &&
                        getTemplateLatestVersionNo(tpl) >= 1 &&
                        (!getTemplateCentreId(tpl) ||
                            getTemplateCentreId(tpl) === session.centre_id),
                );
                setTemplates(published);
                setSelectedTemplateId((prev) =>
                    prev && published.some((t) => t.id === prev)
                        ? prev
                        : (published[0]?.id ?? ""),
                );
            } catch (error) {
                if (signal?.cancelled || activeUserRef.current !== userId) return;
                setReportsError(
                    error instanceof Error
                        ? error.message
                        : "Failed to load session reports.",
                );
            } finally {
                if (!signal?.cancelled && activeUserRef.current === userId) {
                    setLoadingReports(false);
                }
            }
        },
        [userId],
    );

    useEffect(() => {
        if (activeTab !== "reports") return;
        const signal = { cancelled: false };
        void loadSessionReportsData(selectedSession, signal);
        return () => {
            signal.cancelled = true;
        };
    }, [activeTab, loadSessionReportsData, selectedSession]);

    // Ensure published version fields are loaded for the selected creation template or selected submission.
    const selectedTemplate = useMemo(
        () => templates.find((t) => t.id === selectedTemplateId) ?? null,
        [templates, selectedTemplateId],
    );
    const selectedSubmission = useMemo(
        () => submissions.find((s) => s.id === selectedSubmissionId) ?? null,
        [submissions, selectedSubmissionId],
    );

    useEffect(() => {
        if (activeTab !== "reports") return;
        let active = true;
        const ensureVersion = async (templateId: string, versionNo: number) => {
            const cacheKey = `${templateId}:${versionNo}`;
            if (versionCache[cacheKey]) return;
            try {
                const ver = await reportsApi.getVersion(templateId, versionNo);
                if (!active || activeUserRef.current !== userId) return;
                setVersionCache((prev) => ({ ...prev, [cacheKey]: ver }));
            } catch {
                // Handled gracefully by ReportSubmissionForm fallback notice
            }
        };

        if (selectedTemplate) {
            const verNo = getTemplateLatestVersionNo(selectedTemplate);
            if (verNo >= 1 && !selectedTemplate.published_version) {
                void ensureVersion(selectedTemplate.id, verNo);
            }
        }
        if (selectedSubmission && !selectedSubmission.version) {
            void ensureVersion(
                selectedSubmission.template_id,
                selectedSubmission.version_no,
            );
        }
        return () => {
            active = false;
        };
    }, [activeTab, selectedSubmission, selectedTemplate, userId, versionCache]);

    const builderTransport = useMemo<ReportTemplateTransport>(
        () => ({
            listTemplates: (programId) => reportsApi.templates(programId),
            createTemplate: (body) => reportsApi.createTemplate(body),
            getDraft: (id) => reportsApi.getDraft(id),
            saveDraft: (id, expectedRevision, fields) =>
                reportsApi.saveDraft(id, expectedRevision, fields),
            publish: (id, expectedRevision) => reportsApi.publish(id, expectedRevision),
            getVersion: (id, versionNo) => reportsApi.getVersion(id, versionNo),
        }),
        [],
    );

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

    const sessionAccess = selectedSession?.access ?? "";
    const isSessionArchived = Boolean(selectedSession?.archived_at);
    const isSessionManager =
        sessionAccess === "responsible" || sessionAccess === "oversight";
    const canWriteNotes = Boolean(
        selectedSession && !isSessionArchived && sessionAccess !== "oversight",
    );
    const canSubmitReports = Boolean(
        selectedSession &&
            !isSessionArchived &&
            (sessionAccess === "responsible" || sessionAccess === "covering"),
    );

    const visibleNotes =
        noteFilter === "all"
            ? notes
            : notes.filter((n) => n.note_type === noteFilter);

    const handleCreateNote = async (event: FormEvent) => {
        event.preventDefault();
        if (!selectedSession || !canWriteNotes) return;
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
            if (activeUserRef.current !== userId) return;
            setNotes((prev) => [res.note, ...prev]);
            setNewNoteBody("");
        } catch (error) {
            if (activeUserRef.current !== userId) return;
            setNoteActionError(
                error instanceof Error ? error.message : "Failed to save note.",
            );
        } finally {
            if (activeUserRef.current === userId) setSavingNote(false);
        }
    };

    const handleToggleTodo = async (note: ScopedSessionNote) => {
        if (getNoteAuthorId(note) !== userId || isSessionArchived) return;
        setNoteActionError("");
        try {
            const res = await notesApi.update(note.id, { done: !note.done });
            if (activeUserRef.current !== userId) return;
            setNotes((prev) =>
                prev.map((item) =>
                    item.id === note.id ? { ...item, ...res.note, done: !note.done } : item,
                ),
            );
        } catch (error) {
            if (activeUserRef.current !== userId) return;
            setNoteActionError(
                error instanceof Error ? error.message : "Failed to update todo.",
            );
        }
    };

    const handleSaveEditedNote = async (noteId: string) => {
        if (isSessionArchived) return;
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
            if (activeUserRef.current !== userId) return;
            setNotes((prev) =>
                prev.map((item) =>
                    item.id === noteId ? { ...item, ...res.note, body: trimmed } : item,
                ),
            );
            setEditingNoteId(null);
            setEditingNoteBody("");
        } catch (error) {
            if (activeUserRef.current !== userId) return;
            setNoteActionError(
                error instanceof Error ? error.message : "Failed to update note.",
            );
        }
    };

    const handleDeleteNote = async (noteId: string) => {
        setNoteActionError("");
        try {
            await notesApi.remove(noteId);
            if (activeUserRef.current !== userId) return;
            setNotes((prev) => prev.filter((item) => item.id !== noteId));
        } catch (error) {
            if (activeUserRef.current !== userId) return;
            setNoteActionError(
                error instanceof Error ? error.message : "Failed to delete note.",
            );
        }
    };

    const selectedTemplateVersion: ReportTemplateVersion | null = selectedTemplate
        ? (selectedTemplate.published_version ??
            versionCache[
                `${selectedTemplate.id}:${getTemplateLatestVersionNo(selectedTemplate)}`
            ] ??
            null)
        : null;

    const selectedSubmissionVersion: ReportTemplateVersion | null = selectedSubmission
        ? (selectedSubmission.version ??
            versionCache[
                `${selectedSubmission.template_id}:${selectedSubmission.version_no}`
            ] ??
            null)
        : null;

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
                ) : sessions.length === 0 ? (
                    <EmptyState>No accessible Swimming sessions found.</EmptyState>
                ) : (
                    <label className="flex flex-col gap-1 text-sm font-semibold text-secondary">
                        Session
                        <Select
                            aria-label="Session"
                            value={selectedSessionId}
                            onChange={(e) => setSelectedSessionId(e.target.value)}
                        >
                            {sessions.map((sess) => (
                                <option key={sess.id} value={sess.id}>
                                    {formatSessionOptionLabel(sess, centres)}
                                </option>
                            ))}
                        </Select>
                    </label>
                )}

                {canSeeReportsTab && (
                    <SegmentedTabs
                        activeKey={activeTab}
                        onChange={(next) => setActiveTab(next)}
                        items={[
                            { key: "notes", label: "Session Notes" },
                            { key: "reports", label: "Session Reports" },
                        ]}
                    />
                )}
            </Card>

            {activeTab === "notes" && (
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

                    {selectedSession && sessionAccess === "oversight" && !isSessionArchived && (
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
                                    disabled={savingNote}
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
                                    !isSessionArchived &&
                                    sessionAccess !== "oversight";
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
            )}

            {activeTab === "reports" && canSeeReportsTab && (
                <div className="flex flex-col gap-6">
                    {selectedSession && selectedSession.access !== "linked" && (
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
                                                            onSubmit={async (body: {
                                                                session_id: string;
                                                                template_id: string;
                                                                answers: ReportAnswers;
                                                            }) => {
                                                                await reportsApi.submit(body);
                                                                if (
                                                                    activeUserRef.current === userId
                                                                ) {
                                                                    await loadSessionReportsData(
                                                                        selectedSession,
                                                                    );
                                                                }
                                                            }}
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
                                                                {sub.version?.title ??
                                                                    sub.template_title ??
                                                                    "Report"}{" "}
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
                                                            isSessionArchived ||
                                                            (sessionAccess !== "responsible" &&
                                                                sessionAccess !== "covering")
                                                        }
                                                        canDelete={
                                                            (selectedSubmission.author_account_id ===
                                                                userId &&
                                                                !isSessionArchived) ||
                                                            isSessionManager
                                                        }
                                                        onUpdate={async (id, body) => {
                                                            await reportsApi.updateSubmission(
                                                                id,
                                                                body,
                                                            );
                                                            if (activeUserRef.current === userId) {
                                                                await loadSessionReportsData(
                                                                    selectedSession,
                                                                );
                                                            }
                                                        }}
                                                        onDelete={async (sub) => {
                                                            await reportsApi.removeSubmission(
                                                                sub.id,
                                                                sub.revision,
                                                            );
                                                            if (activeUserRef.current === userId) {
                                                                await loadSessionReportsData(
                                                                    selectedSession,
                                                                );
                                                            }
                                                        }}
                                                        onReloadConflict={async () => {
                                                            if (activeUserRef.current === userId) {
                                                                await loadSessionReportsData(
                                                                    selectedSession,
                                                                );
                                                            }
                                                        }}
                                                    />
                                                )}
                                            </>
                                        )}
                                    </div>
                                </>
                            )}
                        </Card>
                    )}

                    {isSwimmingProgrammer && (
                        <ReportTemplateBuilder
                            programId={SWIMMING}
                            programLabel="Swimming"
                            centres={scopedCentres}
                            families={scopedFamilies}
                            transport={builderTransport}
                            onTemplatesChanged={() => {
                                void loadSessionReportsData(selectedSession);
                            }}
                        />
                    )}
                </div>
            )}
        </PageShell>
    );
}
