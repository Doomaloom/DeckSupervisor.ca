import EditGuard, { canLeave } from "./EditGuard";
import { ClassCountsContext } from "../../../shared/rosters/classCounts";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
    ActionButton,
    Card,
    EmptyState,
    Field,
    Notice,
    PageShell,
    Select,
} from "../../../general-components";
import { showAppNotice } from "../../../lib/browser/appNotice";
import {
    type AccountCapabilities,
    type SchematicLayoutV2,
    type SchematicRecordV2,
    type SchematicSpaceV2,
    schematicsV2Api,
    sessionsApi,
    type SwimmingCentre,
    type SwimmingClass,
    type SwimmingSession,
    type SwimmingSessionAccess,
    type SwimmingSessionInstructor,
} from "../../../lib/serverApi";
import { SLOT_HEIGHT_REM, SLOT_MINUTES } from "../../../shared/schedule/constants";
import { buildTimeLabels } from "../../../shared/schedule/time";
import { useSessionAccessTime } from "../../../shared/session/sessionAccess";
import {
    formatSessionTermLabel,
    formatSessionTimeRange,
} from "../../../shared/session/sessionLabels";
import { type WorkflowCapabilities } from "../../../state/api/accounts/accountCapabilities";
import { useSessionStoreView } from "../../../state/api/sessions/sessionsScope";
import {
    formatAccessBadge,
    getWeekdayLabel,
    isConflictError,
    normalizeTimeInput,
} from "../session-management/utils/swimmingSessions";
import { reviewAssignments } from "./utils/teachingAssignments";
import SchematicBoard from "./SchematicBoard/SchematicBoard.component";
import { useSchematicBoard } from "./hooks/useSchematicBoard";
import {
    buildSchematicLayoutV2,
    canEditSchematicV2,
    coursesFromSwimmingClasses,
    findInstructorOverlaps,
    resolveStoredLayoutFromV2,
} from "./utils/layoutV2";

type Props = {
    sessionId?: string;
    initial?: { detail: LoadedSchematicSession; record: SchematicRecordV2 | null };
    onReload?: () => void;
    onSaved?: (detail: LoadedSchematicSession, record: SchematicRecordV2) => void;
    onDirty?: (dirty: boolean) => void;
    onSaving?: (saving: boolean) => void;
    taskBusy?: boolean;

    userId: string;
    capabilities: AccountCapabilities;
    workflowCapabilities: WorkflowCapabilities;
};

export type LoadedSchematicSession = {
    session: SwimmingSession;
    access: SwimmingSessionAccess;
    instructors: SwimmingSessionInstructor[];
    classes: SwimmingClass[];
};

export function unwrapSchematicRecord(
    raw: SchematicRecordV2 | { schematic?: SchematicRecordV2 | null } | null | undefined,
): SchematicRecordV2 | null {
    if (!raw) return null;
    if ("schematic" in raw) {
        return raw.schematic ?? null;
    }
    if ("data" in raw && typeof raw.revision === "number") {
        return raw;
    }
    return null;
}

function pageWidthForSchematic(columnCount: number) {
    const preferredWidthRem = 8 + columnCount * 8;
    return `min(calc(100% + 1rem), max(min(100%, 72rem), ${preferredWidthRem}rem))`;
}

export default function SwimmingSchematic({
    userId,
    capabilities,
    sessionId, initial, onReload, onSaved, onDirty, onSaving, taskBusy,
}: Props) {
    const [searchParams, setSearchParams] = useSearchParams();
    const storeSession = useSessionStoreView();
    const selectedFromUrl = searchParams.get("session")?.trim() ?? "";
    const selectedFromStore =
        storeSession.ready && storeSession.session.kind === "selected"
            ? storeSession.session.id
            : "";

    const [sessions, setSessions] = useState<SwimmingSession[]>([]);
    const [centres, setCentres] = useState<SwimmingCentre[]>([]);
    const [loadingSessions, setLoadingSessions] = useState(sessionId === undefined);
    const [listError, setListError] = useState("");
    const [localId, setSelectedSessionId] = useState(
        selectedFromUrl || selectedFromStore,
    );

    const selectedSessionId = sessionId ?? localId;
    const [detail, setDetail] = useState<LoadedSchematicSession | null>(initial?.detail ?? null);
    const [schematicLayout, setSchematicLayout] = useState<SchematicLayoutV2 | null>(initial?.record?.data ?? null);
    const [spaces, setSpaces] = useState<SchematicSpaceV2[]>(initial?.record?.data.spaces ?? []);
    const [cover, setCover] = useState(Boolean(initial?.record?.data.cover));
    const [revision, setRevision] = useState(initial?.record?.revision ?? 0);
    const [loadingDetail, setLoadingDetail] = useState(false);
    const [errorMessage, setErrorMessage] = useState("");
    const [statusMessage, setStatusMessage] = useState("");
    const [conflictDetected, setConflictDetected] = useState(false);
    const [reloadTick, setReloadTick] = useState(0);

    const [isSaving, setIsSaving] = useState(false);
    const savingRef = useRef<symbol | null>(null);

    useEffect(() => {
        if (sessionId !== undefined) return;
        if (selectedFromUrl && selectedFromUrl !== selectedSessionId) {
            setSelectedSessionId(selectedFromUrl);
        } else if (!selectedSessionId && selectedFromStore) {
            setSelectedSessionId(selectedFromStore);
        }
    }, [sessionId, selectedFromStore, selectedFromUrl, selectedSessionId]);

    useEffect(() => {
        let active = true;
        if (sessionId !== undefined) {
            setLoadingSessions(false);
            return;
        }
        setLoadingSessions(true);
        setListError("");
        sessionsApi
            .mine()
            .then((response) => {
                if (!active) return;
                const rows = response.sessions ?? [];
                setSessions(rows);
                setCentres(response.centres ?? []);
                setSelectedSessionId((current) => {
                    if (current && rows.some((row) => row.id === current)) {
                        return current;
                    }
                    return rows[0]?.id ?? "";
                });
            })
            .catch(() => {
                if (!active) return;
                setSessions([]);
                setListError("Could not load accessible sessions.");
            })
            .finally(() => {
                if (active) setLoadingSessions(false);
            });
        return () => {
            active = false;
        };
    }, [sessionId, userId, capabilities.accountId]);

    // Setup already holds an authoritative snapshot for the selected session.
    // Using it here keeps the checklist and the editable revision together.
    const preloaded = initial !== undefined;
    useEffect(() => {
        if (preloaded) return () => { savingRef.current = null; };
        setIsSaving(false);
        if (!selectedSessionId) {
            setDetail(null);
            setSchematicLayout(null);
            setSpaces([]);
            setCover(false);
            setRevision(0);
            setLoadingDetail(false);
            return;
        }
        let active = true;
        setLoadingDetail(true);
        setErrorMessage("");
        setStatusMessage("");
        setConflictDetected(false);

        const readSchematic = schematicsV2Api.get(selectedSessionId).catch((err) => {
            const status = (err as { status?: number } | null)?.status;
            if (status === 404) {
                return null;
            }
            throw err;
        });

        Promise.all([sessionsApi.current(selectedSessionId), readSchematic])
            .then(([sessionRes, schematicRes]) => {
                if (!active) return;
                if (sessionRes.session.id !== selectedSessionId) throw new Error("Session changed.");
                setDetail({
                    session: sessionRes.session,
                    access: sessionRes.access,
                    instructors: sessionRes.instructors ?? [],
                    classes: sessionRes.classes ?? [],
                });
                const record = unwrapSchematicRecord(schematicRes);
                if (record) {
                    setSchematicLayout(record.data);
                    setSpaces(record.data.spaces ?? []);
                    setCover(Boolean(record.data.cover));
                    setRevision(record.revision);
                } else {
                    setSchematicLayout(null);
                    setSpaces([]);
                    setCover(false);
                    setRevision(0);
                }
            })
            .catch(() => {
                if (!active) return;
                setDetail(null);
                setErrorMessage("Could not load schematic for this session.");
            })
            .finally(() => {
                if (active) setLoadingDetail(false);
            });

        return () => {
            active = false;
            savingRef.current = null;
        };
    }, [preloaded, selectedSessionId, reloadTick]);

    const courses = useMemo(
        () => coursesFromSwimmingClasses(detail?.classes ?? []),
        [detail?.classes],
    );

    const storedLayout = useMemo(
        () =>
            resolveStoredLayoutFromV2(
                schematicLayout,
                detail?.classes ?? [],
                detail?.instructors ?? [],
            ),
        [detail?.classes, detail?.instructors, schematicLayout],
    );

    const instructorRoster = useMemo(
        () =>
            (detail?.instructors ?? [])
                .filter((row) => row.active !== false)
                .map((row) => ({ id: row.id, name: row.display_name })),
        [detail?.instructors],
    );

    const instructorOptions = useMemo(
        () =>
            instructorRoster.map((row, index) => ({
                id: row.id,
                name: row.name,
                label: !row.name.trim()
                    ? `Instructor ${index + 1}`
                    : instructorRoster.filter((other) => other.name === row.name)
                        .length > 1
                        ? `${row.name} (Instructor ${index + 1})`
                        : row.name,
            })),
        [instructorRoster],
    );

    const {
        layoutVersion,
        instructorIds,
        columns: boardColumns,
        instructors,
        lockedInstructors,
        selectedCourseCodes,
        draggedCourseCodes,
        draggedColumnIndex,
        toggleCourseSelection,
        handleDragStart: startBoardDrag,
        handleDrop,
        handleDropOnCourse,
        addTemporaryColumn: addBoardColumn,
        removeEmptyColumn: removeBoardColumn,
        setInstructorAt: setBoardInstructorAt,
    } = useSchematicBoard({
        courses,
        storedLayout,
        allowStoredEmptyColumns: true,
        instructorRoster,
    });

    // Count changes are display-only. Keep the board inputs stable so a
    // roster refresh cannot rebuild the layout or clear an in-progress drag.
    const counts = useContext(ClassCountsContext);
    const columns = useMemo(() => counts.size ? boardColumns.map(column =>
        column.map(course => ({ ...course, studentCount: counts.get(course.classId ?? "") ?? 0 }))
    ) : boardColumns, [boardColumns, counts]);

    const overlaps = useMemo(
        () => findInstructorOverlaps(columns, instructorIds),
        [columns, instructorIds],
    );

    const boardSnapshot = JSON.stringify([
        columns.map((column) => column.map((course) => course.classId)),
        instructorIds,
        cover,
    ]);
    const [savedBoard, setSavedBoard] = useState({
        version: layoutVersion,
        snapshot: boardSnapshot,
    });
    if (savedBoard.version !== layoutVersion) {
        setSavedBoard({ version: layoutVersion, snapshot: boardSnapshot });
    }
    const hasUnsavedChanges =
        savedBoard.version === layoutVersion && savedBoard.snapshot !== boardSnapshot;

    useEffect(() => onDirty?.(hasUnsavedChanges), [hasUnsavedChanges, onDirty]);
    useEffect(() => onSaving?.(isSaving), [isSaving, onSaving]);

    const review = reviewAssignments(detail?.classes ?? [], detail?.instructors ?? [],
        columns.map((column, index) => ({
            classIds: column.map(course => course.classId ?? ""),
            instructorId: instructorIds[index] ?? undefined,
            lane: index, order: index,
        })),
    );

    const scheduleStartMinutes = useMemo(() => {
        if (courses.length === 0) return 0;
        const earliest = Math.min(...courses.map((course) => course.startMinutes));
        return earliest - (earliest % SLOT_MINUTES);
    }, [courses]);

    const timeLabels = useMemo(() => {
        if (courses.length === 0) return [];
        const sorted = [...courses].sort(
            (left, right) => left.startMinutes - right.startMinutes,
        );
        const earliest = sorted[0]?.startTime ?? "";
        const latest = courses.reduce(
            (latestEnd, course) =>
                course.endTime > latestEnd ? course.endTime : latestEnd,
            "00:00",
        );
        return buildTimeLabels(earliest, latest);
    }, [courses]);

    const scheduleHeightRem = Math.max(
        timeLabels.length * SLOT_HEIGHT_REM,
        SLOT_HEIGHT_REM,
    );

    const accessTime = useSessionAccessTime(
        detail ? [detail.session] : undefined,
    );
    const canEdit = canEditSchematicV2(detail?.access);
    const isReadOnly = !canEdit;
    const isExpiredCoverage =
        detail?.access.mode === "covering" &&
        !(Date.parse(detail.access.windowEnd ?? "") > accessTime);

    const sessionLabel = useMemo(() => {
        if (!detail) return "Schematic";
        const centreName =
            detail.session.centre_name ??
            centres.find((c) => c.id === detail.session.centre_id)?.name ??
            "";
        const title = [
            getWeekdayLabel(detail.session.weekday),
            formatSessionTermLabel(
                detail.session.season,
                detail.session.year,
                detail.session.start_date,
            ),
        ]
            .filter(Boolean)
            .join(" ");
        const timeRange = formatSessionTimeRange(
            normalizeTimeInput(detail.session.start_time),
            normalizeTimeInput(detail.session.end_time),
        );
        return [title, centreName, timeRange].filter(Boolean).join(" · ");
    }, [centres, detail]);

    const blockWhileSavingOrReadOnly = () => {
        if (isReadOnly || taskBusy) return true;
        if (!savingRef.current) return false;
        showAppNotice("Please wait for the schedule to finish saving.", "info");
        return true;
    };

    const handleSaveSchedule = async () => {
        if (taskBusy || savingRef.current || !detail || isReadOnly) return;
        const request = Symbol();
        savingRef.current = request;
        setIsSaving(true);
        setErrorMessage("");
        setStatusMessage("");
        setConflictDetected(false);

        const reassign = sessionId !== undefined && review.changes.length > 0;
        try {
            const nextLayout = buildSchematicLayoutV2({
                columns,
                instructorIds,
                classes: detail.classes,
                instructors: detail.instructors,
                spaces,
                cover,
            });
            const board = { data: nextLayout, expected_revision: revision };
            const saved = await schematicsV2Api.save(detail.session.id, reassign
                ? { ...board, classes: review.rows, expected_session_revision: detail.session.revision }
                : board);
            if (savingRef.current !== request) return;
            let updated = detail;
            if (reassign) {
                if (!saved.classes || saved.session_revision === undefined) {
                    setConflictDetected(true);
                    setErrorMessage("Could not verify the saved assignments. Reload the schedule before editing.");
                    return;
                }
                updated = {
                    ...detail, classes: saved.classes,
                    session: { ...detail.session, revision: saved.session_revision },
                };
                setDetail(updated);
            }
            const record = unwrapSchematicRecord(saved);
            const nextRevision = record?.revision ?? revision + 1;
            const nextData = record?.data ?? nextLayout;
            setRevision(nextRevision);
            setSchematicLayout(nextData);
            setSpaces(nextData.spaces ?? []);
            setCover(Boolean(nextData.cover));
            setSavedBoard({ version: layoutVersion, snapshot: boardSnapshot });
            setStatusMessage("Schematic saved.");
            showAppNotice("Schedule saved successfully!", "success");
            onSaved?.(updated, { session_id: detail.session.id, data: nextData, revision: nextRevision });
        } catch (err) {
            if (savingRef.current !== request) return;
            if (isConflictError(err)) {
                setConflictDetected(true);
                setErrorMessage(
                    reassign ? "The schedule changed elsewhere. No changes were saved. Reload and review the assignments." :
                        "Schematic was updated elsewhere. Reload to get the latest revision.",
                );
            } else {
                const msg =
                    err instanceof Error && err.message
                        ? err.message
                        : "Unable to save schematic.";
                setErrorMessage(msg);
                showAppNotice(`Failed to save schedule: ${msg}`, "error");
            }
        } finally {
            if (savingRef.current === request) {
                savingRef.current = null;
                setIsSaving(false);
            }
        }
    };

    return (
        <div
            id="schematic-page"
            data-component="schematic-page"
            className="relative left-1/2 flex -translate-x-1/2 flex-col gap-6"
            style={{ width: sessionId !== undefined ? "100%" : pageWidthForSchematic(columns.length) }}
        >
            {!preloaded && sessionId !== undefined && <EditGuard dirty={hasUnsavedChanges} saving={isSaving} />}
            <PageShell>
                <header className="flex flex-col gap-1">
                    {!preloaded && <h2 className="text-2xl font-semibold text-secondary">Schematic</h2>}
                    <p className="text-sm text-secondary/75">
                        Drag classes between columns and choose an instructor for each column.
                    </p>
                </header>
                {listError && <Notice tone="danger">{listError}</Notice>}

                {loadingSessions ? (
                    <p role="status">Loading sessions…</p>
                ) : sessionId === undefined && sessions.length === 0 ? (
                    <EmptyState>No accessible sessions found.</EmptyState>
                ) : (
                    <Card className="space-y-4">
                        <div className="flex flex-wrap items-end justify-between gap-4">
                            {preloaded ? null : sessionId !== undefined ? (
                                <Link to="/" className="py-2 text-sm font-semibold underline">
                                    {sessionId ? "Switch session on Home" : "Choose a session on Home"}
                                </Link>
                            ) : <Field
                                label="Session"
                                className="min-w-[260px] flex-1"
                            >
                                <Select
                                    aria-label="Session"
                                    value={selectedSessionId}
                                    onChange={(event) => {
                                        const nextId = event.target.value;
                                        setSelectedSessionId(nextId);
                                        if (nextId) {
                                            setSearchParams({ session: nextId });
                                        } else {
                                            setSearchParams({});
                                        }
                                    }}
                                >
                                    {sessions.map((session) => {
                                        const centre =
                                            session.centre_name ??
                                            centres.find((c) => c.id === session.centre_id)
                                                ?.name ??
                                            session.centre_id;
                                        const label = [
                                            getWeekdayLabel(session.weekday),
                                            formatSessionTermLabel(
                                                session.season,
                                                session.year,
                                                session.start_date,
                                            ),
                                            centre,
                                        ]
                                            .filter(Boolean)
                                            .join(" · ");
                                        return (
                                            <option key={session.id} value={session.id}>
                                                {label}
                                            </option>
                                        );
                                    })}
                                </Select>
                            </Field>}

                            {detail && (
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="rounded-full border border-secondary/30 bg-bg px-3 py-1 text-xs font-semibold">
                                        {formatAccessBadge(detail.access.mode)}
                                    </span>
                                    <span className="rounded-full border border-secondary/20 bg-bg px-3 py-1 text-xs font-medium">
                                        Revision {revision}
                                    </span>
                                    {hasUnsavedChanges && !isReadOnly && (
                                        <span className="rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-900">
                                            Unsaved changes
                                        </span>
                                    )}
                                </div>
                            )}
                        </div>

                        {errorMessage && (
                            <Notice tone="danger" role="alert">
                                {errorMessage}{" "}
                                {conflictDetected && (
                                    <ActionButton
                                        size="sm"
                                        variant="outline"
                                        onClick={() => {
                                            if (sessionId !== undefined && !canLeave({ dirty: hasUnsavedChanges, saving: !!taskBusy || isSaving })) return;
                                            if (onReload) onReload();
                                            else setReloadTick(n => n + 1);
                                        }}
                                    >
                                        Reload schematic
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
                )}

                {loadingDetail ? (
                    <p role="status">Loading schematic…</p>
                ) : detail ? (
                    isExpiredCoverage ? (
                        <Notice tone="info">
                            Coverage access for this session has ended.
                        </Notice>
                    ) : (
                        <>
                            {isReadOnly && (
                                <Notice tone="info">
                                    Read-only view ({formatAccessBadge(detail.access.mode)} access). Editing and saving are disabled.
                                </Notice>
                            )}

                            {overlaps.size > 0 && (
                                <Notice tone="warning" role="status">
                                    An instructor has overlapping classes. Review the highlighted classes
                                    {" "}({Array.from(overlaps, (course) => course.code).join(", ")}).
                                </Notice>
                            )}
                            {sessionId !== undefined && !isReadOnly && review.gaps && (
                                <Notice tone="warning">{review.gaps}. Existing teaching assignments for these classes will stay in place.</Notice>
                            )}
                            {sessionId !== undefined && !isReadOnly && review.changes.length > 0 && (
                                <Notice tone="warning">
                                    Saving will change teaching assignments and linked instructors’ access for {review.changes.join(", ")}.
                                </Notice>
                            )}
                            <SchematicBoard
                                overlaps={overlaps}
                                columns={columns}
                                instructors={instructors}
                                instructorIds={instructorIds}
                                lockedInstructors={lockedInstructors}
                                selectedCourseCodes={selectedCourseCodes}
                                draggedCourseCodes={draggedCourseCodes}
                                draggedColumnIndex={draggedColumnIndex}
                                timeLabels={timeLabels}
                                scheduleHeightRem={scheduleHeightRem}
                                scheduleStartMinutes={scheduleStartMinutes}
                                instructorOptions={instructorOptions}
                                sessionLabel={sessionLabel}
                                readOnly={isReadOnly}
                                onAddColumn={
                                    isReadOnly
                                        ? undefined
                                        : () => {
                                              if (!blockWhileSavingOrReadOnly()) {
                                                  addBoardColumn();
                                              }
                                          }
                                }
                                onRemoveColumn={
                                    isReadOnly
                                        ? undefined
                                        : (index) => {
                                              if (!blockWhileSavingOrReadOnly()) {
                                                  removeBoardColumn(index);
                                              }
                                          }
                                }
                                onInstructorChange={(index, value) => {
                                    if (!blockWhileSavingOrReadOnly()) {
                                        setBoardInstructorAt(index, value);
                                    }
                                }}
                                onCourseSelect={(course, colIndex) => {
                                    if (!isReadOnly) {
                                        toggleCourseSelection(course, colIndex);
                                    }
                                }}
                                onColumnDrop={(colIndex) => {
                                    if (!blockWhileSavingOrReadOnly()) handleDrop(colIndex);
                                }}
                                onCourseDrop={(course, colIndex) => {
                                    if (!blockWhileSavingOrReadOnly()) handleDropOnCourse(course, colIndex);
                                }}
                                onCourseDragStart={(course, colIndex) => {
                                    if (!blockWhileSavingOrReadOnly()) {
                                        startBoardDrag(course, colIndex);
                                    }
                                }}
                            />

                            {!isReadOnly && (
                                <div className="flex flex-wrap items-center justify-center gap-4">
                                    <label className="inline-flex items-center gap-2 text-sm font-semibold text-secondary">
                                        <input
                                            type="checkbox"
                                            checked={cover}
                                            disabled={taskBusy || isSaving}
                                            onChange={(event) =>
                                                setCover(event.target.checked)
                                            }
                                        />
                                        Include cover page
                                    </label>
                                    <button
                                        type="button"
                                        className="rounded-2xl bg-primary px-6 py-3 text-accent transition hover:-translate-y-0.5 hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-60"
                                        onClick={() => void handleSaveSchedule()}
                                        disabled={taskBusy || isSaving || (sessionId !== undefined && (conflictDetected || courses.length === 0))}
                                    >
                                        {isSaving ? "Saving..." : "Save Schedule"}
                                    </button>
                                </div>
                            )}
                        </>
                    )
                ) : null}
            </PageShell>
        </div>
    );
}
