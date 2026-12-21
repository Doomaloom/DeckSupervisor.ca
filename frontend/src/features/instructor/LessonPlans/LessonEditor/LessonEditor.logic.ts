import { exceedsActivityLimit } from "../../../../shared/workouts/workout";
import { DRAFT_DISCARD_EVENT, draftKey } from "../draftDiscard";
import type { KeyboardEvent, PointerEvent } from "react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useBlocker } from "react-router-dom";
import { getStorageScope } from "../../../../lib/storage/storageScope";
import { fetchFreshLessonPlan, fetchLessonPlan, type LessonRow, saveLessonPlan, } from "../../../../lib/serverApi";
import { rowActivities, rowsForSave, planContent, withDefaultWorkout } from "./lessonRows";
import { curriculumLevels, defaultWorkoutText, findCurriculumLevel, isWorkoutSkill, } from "../../../../workflows/swimming/curriculum/planning/lessonSkills";
type RowDrag = {
    from: number;
    to: number;
    startY: number;
    offsetY: number;
    height: number;
    positions: { top: number; bottom: number }[];
    settling: boolean;
};

export { rowActivities, rowsForSave };

export type LessonEditorProps = {
    sessionId: string;
    classId: string;
    week: string;
    level: string;
    lessonDuration: number;
    loadPlan?: typeof fetchLessonPlan;
};

export function useLessonEditorLogic({ sessionId, classId, week, level, lessonDuration, loadPlan = fetchLessonPlan }: LessonEditorProps) {
    const [workoutRow, setWorkoutRow] = useState<number | null>(null);
    const [libraryRow, setLibraryRow] = useState<number | null>(null);
    const dragHelpId = useId();
    const tableRef = useRef<HTMLTableElement>(null);
    const [drag, setDrag] = useState<RowDrag | null>(null);
    const dragTimer = useRef<number | null>(null);
    const dropPending = useRef(false);
    const [reorderNotice, setReorderNotice] = useState("");
    const [rows, setRows] = useState<LessonRow[]>([]);
    const totalDuration = rows.reduce((total, row) =>
        total + (Number.isFinite(row.duration) ? Math.max(0, row.duration) : 0), 0);
    const [savedContent, setSavedContent] = useState(() => planContent([], null));
    const assignedLevel = findCurriculumLevel(level);
    const [curriculumLevel, setCurriculumLevel] = useState("");
    const selectedLevel = assignedLevel ||
        curriculumLevels.find((l) => l.id === curriculumLevel);
    const skills = selectedLevel?.skills || [];
    const [missing, setMissing] = useState(true);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const [conflict, setConflict] = useState<"loading" | "failed" | {
        revision: number;
        rows: LessonRow[];
        level: string;
        missing: boolean;
    } | null>(null);
    const [retry, setRetry] = useState(0);
    const generation = useRef(0);
    const revision = useRef<number | undefined>(undefined);
    const contextKey = draftKey(sessionId, classId, week);
    const pending = useRef<{ key: string; dirty: boolean; content: string; error: string; discard: boolean; revision?: number; inflight?: Promise<number | undefined>; sent?: string } | null>(null);
    const persistableRows = useMemo(() => rowsForSave(rows), [rows]);
    const content = useMemo(() =>
        planContent(persistableRows, assignedLevel ? null : curriculumLevel || null),
        [persistableRows, assignedLevel, curriculumLevel]
    );
    const changedDuringSave = saving && pending.current?.key === contextKey && pending.current.sent !== content;
    const dirty = !loading && (content !== savedContent || changedDuringSave || conflict !== null);
    const latestContent = useRef(content);
    latestContent.current = content;
    if (pending.current?.key === contextKey) {
        pending.current.dirty = dirty;
        pending.current.content = content;
        pending.current.error = conflict ? "Revision conflict" : error;
    }
    const blocker = useBlocker(dirty);
    useEffect(() => {
        if (blocker.state === "blocked") {
            if (window.confirm("Discard unsaved lesson plan changes?")) {
                if (pending.current) pending.current.discard = true;
                blocker.proceed();
            } else blocker.reset();
        }
    }, [blocker]);
    useEffect(() => {
        const currentGeneration = ++generation.current;
        const ownerScope = getStorageScope();
        const context = { key: contextKey, dirty: false, content: "", error: "", discard: false } as NonNullable<typeof pending.current>;
        pending.current = context;
        const discard = (event: Event) => {
            if ((event as CustomEvent<string>).detail === context.key) context.discard = true;
        };
        window.addEventListener(DRAFT_DISCARD_EVENT, discard);
        let current = true;
        setConflict(null);
        setSaving(false);
        setLoading(true);
        setError("");
        loadPlan(sessionId, classId, week).then((r) => {
            if (current) {
                const loadedRows = (r.plan?.rows || []).map(withDefaultWorkout);
                const loadedLevel = r.plan?.curriculum_level || "";
                revision.current = r.revision ?? r.plan?.revision;
                context.revision = revision.current;
                setRows(loadedRows);
                setCurriculumLevel(loadedLevel);
                setSavedContent(planContent(rowsForSave(loadedRows), assignedLevel ? null : loadedLevel || null));
                setMissing(!r.plan);
                setLoading(false);
            }
        }).catch((e) => {
            if (current) {
                setError(e.message);
                setLoading(false);
            }
        });
        return () => {
            current = false;
            window.removeEventListener(DRAFT_DISCARD_EVENT, discard);
            if (getStorageScope() === ownerScope && !context.discard && context.dirty && !context.error && context.content !== context.sent) {
                const snapshot = JSON.parse(context.content) as { rows: LessonRow[]; curriculum_level: string | null };
                const flush = async () => {
                    try {
                        const expected = context.inflight ? await context.inflight : context.revision;
                        if (getStorageScope() !== ownerScope) return;
                        await saveLessonPlan(sessionId, classId, week, snapshot.rows, snapshot.curriculum_level,
                            ...(expected === undefined ? [] : [expected]));
                    } catch { /* Keep the originating context isolated; the server rejected or lost this write. */ }
                };
                void flush();
            }
            if (generation.current === currentGeneration) generation.current++;
        };
    }, [sessionId, classId, week, retry, assignedLevel, loadPlan]);
    useEffect(() => {
        window.dispatchEvent(
            new CustomEvent("instructor-draft", { detail: dirty }),
        );
        const unload = (e: BeforeUnloadEvent) => {
            if (dirty) {
                e.preventDefault();
                e.returnValue = "";
            }
        };
        window.addEventListener("beforeunload", unload);
        return () => {
            window.removeEventListener("beforeunload", unload);
            window.dispatchEvent(
                new CustomEvent("instructor-draft", { detail: false }),
            );
        };
    }, [dirty]);
    useEffect(() => {
        if (conflict !== "loading") return;
        let current = true;
        fetchFreshLessonPlan(sessionId, classId, week).then(({ plan, revision }) => {
            if (!current) return;
            const latest = revision ?? plan?.revision;
            if (latest === undefined) {
                setConflict("failed");
                return;
            }
            setConflict({
                revision: latest,
                rows: (plan?.rows ?? []).map(withDefaultWorkout),
                level: plan?.curriculum_level ?? "",
                missing: !plan,
            });
        }).catch(() => {
            if (current) setConflict("failed");
        });
        return () => { current = false; };
    }, [conflict, sessionId, classId, week]);
    function resolveConflict(choice: "draft" | "saved") {
        if (!conflict || typeof conflict === "string") return;
        revision.current = conflict.revision;
        if (pending.current) {
            pending.current.revision = conflict.revision;
            pending.current.sent = undefined;
            pending.current.inflight = undefined;
        }
        setSavedContent(planContent(rowsForSave(conflict.rows), assignedLevel ? null : conflict.level || null));
        setMissing(conflict.missing);
        if (choice === "saved") {
            setRows(conflict.rows);
            setCurriculumLevel(conflict.level);
            setError("");
        }
        setConflict(null);
    }
    useEffect(() => {
        if (loading || saving || error || conflict || !dirty) return;
        const saveGeneration = generation.current;
        const timer = window.setTimeout(async () => {
            setSaving(true);
            try {
                const snapshot = JSON.parse(content) as {
                    rows: LessonRow[];
                    curriculum_level: string | null;
                };
                const context = pending.current;
                const operation = saveLessonPlan(
                    sessionId,
                    classId,
                    week,
                    snapshot.rows,
                    snapshot.curriculum_level,
                    ...(revision.current === undefined ? [] : [revision.current]),
                );
                if (context && context.key === contextKey) {
                    context.sent = content;
                    context.inflight = operation.then(result => result?.plan?.revision);
                    void context.inflight.catch(() => {});
                }
                const result = await operation;
                if (generation.current === saveGeneration) {
                    revision.current = result?.plan?.revision;
                    if (context) context.revision = revision.current;
                    setSavedContent(content);
                    setMissing(false);
                }
            } catch (e) {
                if (generation.current !== saveGeneration) return;
                // A stale revision affects every edit based on it, including newer keystrokes.
                if ((e as { status?: number } | null)?.status === 409) {
                    setConflict("loading");
                } else if (latestContent.current === content) {
                    setError(e instanceof Error
                        ? e.message
                        : "Autosave failed.");
                }
            } finally {
                if (generation.current === saveGeneration) setSaving(false);
            }
        }, 100);
        return () => window.clearTimeout(timer);
    }, [sessionId, classId, week, loading, saving, error, conflict, dirty,
        content]);
    useEffect(() => () => {
        if (dragTimer.current !== null) window.clearTimeout(dragTimer.current);
    }, []);
    function edit(i: number, patch: Partial<LessonRow>) {
        setError("");
        setRows((current) =>
            current.map((r, index) => index === i ? { ...r, ...patch } : r)
        );
    }
    function editActivities(i: number, activities: NonNullable<LessonRow["activities"]>) {
        const activity = activities.filter((entry) => entry.text.trim())
            .map((entry) => entry.text).join("\n\n");
        if (exceedsActivityLimit(activity)) {
            setError("Activities in one row cannot exceed 10,000 bytes.");
            return;
        }
        edit(i, { activities, activity });
    }
    function changeSkill(i: number, skill: string) {
        const activity = defaultWorkoutText(skill);
        if (activity) {
            if (
                (rows[i].workout || rowActivities(rows[i]).some((entry) => entry.text.trim())) &&
                !window.confirm(
                    "This skill has a set workout. Choosing it will remove the activities in this row. Continue?",
                )
            ) return;
            edit(i, { skill, activity, workout: undefined, activities: undefined });
            return;
        }
        if (rows[i].workout && !isWorkoutSkill(skill)) {
            if (
                !window.confirm(
                    "Changing to this skill will convert the workout to text. Continue?",
                )
            ) return;
            edit(i, { skill, workout: undefined });
        } else edit(i, { skill });
    }
    function move(from: number, to: number) {
        if (from === to || to < 0 || to >= rows.length) return;
        setError("");
        setRows((current) => {
            const next = [...current];
            const [row] = next.splice(from, 1);
            next.splice(to, 0, row);
            return next;
        });
        setReorderNotice(`Row ${from + 1} moved to position ${to + 1}.`);
        tableRef.current?.querySelector<HTMLButtonElement>(
            `[data-row-index="${to}"] button`,
        )?.focus();
    }
    function dragTarget(current: RowDrag, y: number) {
        const center = (current.positions[current.from].top +
            current.positions[current.from].bottom) / 2 +
            y - current.startY;
        return current.positions.reduce(
            (to, position, index) =>
                to +
                (index !== current.from &&
                    center > (position.top + position.bottom) / 2
                    ? 1
                    : 0),
            0,
        );
    }
    function cancelDrag() {
        if (dragTimer.current !== null) window.clearTimeout(dragTimer.current);
        dragTimer.current = null;
        dropPending.current = false;
        setDrag(null);
    }
    const handleRowPointerUp = (i: number, e: PointerEvent<HTMLButtonElement>) => {
        if (
            !drag ||
            drag.from !== i ||
            drag.settling
        ) return;
        const to = dragTarget(
            drag,
            e.clientY,
        );
        const destination =
            to > drag.from
                ? drag.positions[to]
                    .bottom -
                drag.height
                : drag.positions[to]
                    .top;
        dropPending.current = true;
        setDrag({
            ...drag,
            to,
            offsetY: destination -
                drag.positions[
                    drag.from
                ].top,
            settling: true,
        });
        e.currentTarget
            .releasePointerCapture(
                e.pointerId,
            );
        dragTimer.current = window
            .setTimeout(
                () => {
                    if (
                        to !==
                        drag.from
                    ) {
                        move(
                            drag.from,
                            to,
                        );
                    }
                    setDrag(null);
                    dropPending
                        .current =
                        false;
                    dragTimer
                        .current =
                        null;
                },
                window.matchMedia?.(
                    "(prefers-reduced-motion: reduce)",
                ).matches
                    ? 0
                    : 200,
            );
    };
    const handleRowPointerMove = (i: number, e: PointerEvent<HTMLButtonElement>) => {
        if (
            !drag ||
            drag.from !== i ||
            drag.settling
        ) return;
        setDrag((current) =>
            current &&
                !current.settling
                ? {
                    ...current,
                    to: dragTarget(
                        current,
                        e.clientY,
                    ),
                    offsetY:
                        e.clientY -
                        current
                            .startY,
                }
                : current
        );
    };
    const handleRowPointerDown = (i: number, e: PointerEvent<HTMLButtonElement>) => {
        if (
            e.button !== 0 ||
            saving || drag
        ) return;
        const positions = Array
            .from(
                tableRef.current
                    ?.querySelectorAll<
                        HTMLTableRowElement
                    >("tr[data-row-index]") ||
                [],
                (row) => {
                    const rect = row
                        .getBoundingClientRect();
                    return {
                        top: rect
                            .top,
                        bottom:
                            rect.bottom,
                    };
                },
            );
        if (
            positions.length !==
            rows.length
        ) return;
        dropPending.current = false;
        e.currentTarget
            .setPointerCapture(
                e.pointerId,
            );
        setDrag({
            from: i,
            to: i,
            startY: e.clientY,
            offsetY: 0,
            height: positions[i]
                .bottom -
                positions[i].top,
            positions,
            settling: false,
        });
    };
    const handleRowKeyDown = (i: number, e: KeyboardEvent<HTMLButtonElement>) => {
        if (
            e.key === "ArrowUp" ||
            e.key === "ArrowDown"
        ) {
            e.preventDefault();
            move(
                i,
                i + (e.key ===
                    "ArrowUp"
                    ? -1
                    : 1),
            );
        }
    };
    if (loading) return { view: "loading" as const };
    if (error && !dirty && !rows.length) {
        return { view: "loadError" as const, error, setRetry };
    }
    return {
        view: "ready" as const,
        conflict,
        resolveConflict,
        retryConflict: () => setConflict("loading"),
        handleRowPointerUp,
        handleRowPointerMove,
        handleRowPointerDown,
        handleRowKeyDown,
        error,
        assignedLevel,
        curriculumLevel,
        setError,
        setCurriculumLevel,
        dragHelpId,
        reorderNotice,
        tableRef,
        totalDuration,
        lessonDuration,
        missing,
        rows,
        drag,
        move,
        saving,
        dropPending,
        setDrag,
        dragTarget,
        dragTimer,
        cancelDrag,
        selectedLevel,
        changeSkill,
        skills,
        setWorkoutRow,
        edit,
        editActivities,
        setLibraryRow,
        setRows,
        libraryRow,
        workoutRow,
    };

}

