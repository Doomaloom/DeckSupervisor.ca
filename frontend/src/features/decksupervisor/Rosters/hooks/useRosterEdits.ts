import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../../../../app/AuthContext";
import { usePrivateWorkspace } from "../../../../app/PrivateWorkspaceContext";
import {
    applySavedLevelEditsToStoredRoster,
    deleteRosterStudentLevelEdit,
    setRosterClassLevel,
    upsertRosterStudentLevelEdit,
} from "../../../../lib/api/rosterEdits";
import { rosterEditsV2Api } from "../../../../lib/api/rosters";
import { getStudentsForDay, setStudentsForDay } from "../../../../lib/storage/storage";
import { formatLevelName } from "../../../../shared/levels/formatLevelName";
import { invalidateRosterEdits, withRosterEditsLoaderScope } from "../../../../state/api/rosterEdits";
import { isSupersededRead } from "../../../../state/api/sessionsLoader";
import { useSessionGeneration, useSessionLoaderScope } from "../../../../state/api/sessionsScope";
import type { Student } from "../../../../types/app";
import type { V2RosterStudent } from "../types";
import {
    applyV2LevelEditsToStudents,
    loadRostersFromWorkspace,
} from "../v2RosterSync";

type UseRosterEditsParams = {
    selectedDay: string;
    students: Student[];
    setStudents: React.Dispatch<React.SetStateAction<Student[]>>;
    sessionId?: string;
    currentUserId?: string;
    canEdit?: boolean;
    onInstructorPdfDirty?: (instructors: string[]) => void;
};

type SaveFailure = {
    target: string;
    message: string;
};

export type CardSaveState = {
    status: "" | "saving" | "saved";
    failures: SaveFailure[];
};

export const emptyCardSaveState: CardSaveState = {
    status: "",
    failures: [],
};

const SAVED_SHOWN_MS = 1500;

type EditPlan = {
    code: string;
    target: string;
    failureMessage: string;
    apply: (students: Student[]) => Student[];
    persist: (() => Promise<unknown> | null) | null;
    instructors: string[];
};

const keyOf = (code: string, target: string) => `${code}\u0000${target}`;

function cleanName(name: string) {
    return name.replace(/"/g, "");
}

function useOptionalAuth() {
    try {
        return useAuth();
    } catch {
        return undefined;
    }
}

export function useRosterEdits({
    selectedDay,
    students,
    setStudents,
    sessionId,
    currentUserId,
    canEdit,
    onInstructorPdfDirty,
}: UseRosterEditsParams) {
    const auth = useOptionalAuth();
    const useNewSchema = auth?.capabilities !== undefined;
    const workspace = usePrivateWorkspace();
    const scopeOf = useSessionLoaderScope(currentUserId);
    const generation = useSessionGeneration();
    const generationRef = useRef(generation);
    generationRef.current = generation;
    const [saveStates, setSaveStates] = useState<Record<string, CardSaveState>>(
        {},
    );
    const studentsRef = useRef(students);
    studentsRef.current = students;
    const inFlight = useRef(new Map<string, number>());
    const savedTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
    const retries = useRef(new Map<string, () => void>());
    const queues = useRef(new Map<string, Promise<void>>());
    const afterFailedClass = useRef(new Map<string, Map<string, EditPlan>>());
    const mounted = useRef(true);

    useEffect(() => {
        inFlight.current.clear();
        retries.current.clear();
        afterFailedClass.current.clear();
        queues.current.clear();
        savedTimers.current.forEach((timer) => clearTimeout(timer));
        savedTimers.current.clear();
        setSaveStates({});
    }, [generation]);

    useEffect(() => {
        mounted.current = true;
        const timers = savedTimers.current;
        return () => {
            mounted.current = false;
            timers.forEach((timer) => clearTimeout(timer));
        };
    }, []);

    const notifyDirtyInstructors = (instructors: string[]) => {
        const names = Array.from(
            new Set(instructors.map((name) => name.trim()).filter(Boolean)),
        );
        if (names.length === 0) {
            return;
        }
        onInstructorPdfDirty?.(names);
    };

    const updateCard = (
        code: string,
        change: (current: CardSaveState) => CardSaveState,
    ) => {
        if (!mounted.current) {
            return;
        }
        setSaveStates((all) => ({
            ...all,
            [code]: change(all[code] ?? emptyCardSaveState),
        }));
    };

    const finish = (code: string, target: string, failure?: SaveFailure) => {
        const left = Math.max((inFlight.current.get(code) ?? 1) - 1, 0);
        inFlight.current.set(code, left);
        const clearOld = (failures: SaveFailure[]) =>
            failures.filter((item) =>
                item.target !== target &&
                !(target === "class" && !failure)
            );
        updateCard(code, (current) => {
            const failures = failure
                ? [...clearOld(current.failures), failure]
                : clearOld(current.failures);
            if (failure) {
                return {
                    status: left > 0 ? "saving" : "",
                    failures,
                };
            }
            return { status: left > 0 ? "saving" : "saved", failures };
        });
        if (!failure && left === 0) {
            clearTimeout(savedTimers.current.get(code));
            savedTimers.current.set(
                code,
                setTimeout(() => {
                    updateCard(code, (current) =>
                        current.status === "saved"
                            ? { ...current, status: "" }
                            : current
                    );
                }, SAVED_SHOWN_MS),
            );
        }
    };

    const writeCache = (plan: EditPlan) => {
        if (useNewSchema) {
            if (!workspace.isLocked && sessionId) {
                void loadRostersFromWorkspace({ sessionId, workspace })
                    .then((existing) => {
                        const baseStudents = existing?.students ?? studentsRef.current;
                        const nextStudents = plan.apply(baseStudents);
                        return workspace.putRoster(sessionId, {
                            sessionId,
                            updatedAt: Date.now(),
                            students: nextStudents,
                            reviewItems: existing?.reviewItems,
                        });
                    })
                    .catch(() => undefined);
            }
            return;
        }
        setStudentsForDay(
            selectedDay,
            plan.apply(getStudentsForDay(selectedDay, sessionId)),
            sessionId,
            { silent: true },
        );
    };

    const save = (plan: EditPlan) => {
        const scheduledGeneration = generationRef.current;
        clearTimeout(savedTimers.current.get(plan.code));
        inFlight.current.set(
            plan.code,
            (inFlight.current.get(plan.code) ?? 0) + 1,
        );
        updateCard(plan.code, (current) => ({ ...current, status: "saving" }));
        const queued = (queues.current.get(plan.code) ?? Promise.resolve())
            .then(() => saveNow(plan, scheduledGeneration));
        queues.current.set(plan.code, queued);
        return queued;
    };

    const reloadCacheFromServer = async (startedGeneration: number) => {
        if (!sessionId) {
            return;
        }
        if (useNewSchema) {
            try {
                const edits = await rosterEditsV2Api.list(sessionId);
                if (!mounted.current || startedGeneration !== generationRef.current) {
                    return;
                }
                setStudents((current) =>
                    applyV2LevelEditsToStudents(
                        current as V2RosterStudent[],
                        edits.classes ?? [],
                        edits.enrolments ?? [],
                    )
                );
            } catch (error) {
                console.error("Failed to reload v2 saved levels", error);
            }
            return;
        }
        try {
            await withRosterEditsLoaderScope(scopeOf(), () =>
                applySavedLevelEditsToStoredRoster(
                    selectedDay,
                    sessionId,
                    () => mounted.current && startedGeneration === generationRef.current,
                    { silent: true },
                )
            );
        } catch (error) {
            if (isSupersededRead(error)) {
                return;
            }
            console.error("Failed to reload saved levels", error);
        }
    };

    const clearPendingEditsForTarget = async (code: string, target: string) => {
        if (!useNewSchema || !sessionId || workspace.isLocked) {
            return;
        }
        const items = workspace.pendingEditsSummary.items;
        for (const item of items) {
            if (item.workId !== sessionId) continue;
            if (target === "class" || item.editId === target) {
                await workspace.discardRecord(item.handle).catch(() => undefined);
            }
        }
        if (target === "class") {
            afterFailedClass.current.delete(code);
        }
    };

    const saveNow = async (plan: EditPlan, startedGeneration: number) => {
        if (startedGeneration !== generationRef.current) {
            return;
        }
        const key = keyOf(plan.code, plan.target);
        invalidateRosterEdits();
        try {
            await plan.persist?.();
        } catch (error) {
            invalidateRosterEdits();
            if (startedGeneration !== generationRef.current) {
                return;
            }
            console.error("Failed to save roster level edit", error);
            if (
                useNewSchema &&
                sessionId &&
                !workspace.isLocked &&
                /^[0-9a-f-]{36}$/i.test(sessionId)
            ) {
                const editId =
                    plan.target !== "class" && /^[0-9a-f-]{36}$/i.test(plan.target)
                        ? plan.target
                        : undefined;
                if (editId) {
                    void workspace
                        .putPendingEdit({
                            workId: sessionId,
                            editId,
                            revision: 1,
                            value: {
                                code: plan.code,
                                target: plan.target,
                            },
                        })
                        .catch(() => undefined);
                }
            }
            retries.current.set(key, () => {
                void save(plan);
                afterFailedClass.current.get(plan.code)?.forEach((later) =>
                    void save(later)
                );
            });
            finish(plan.code, plan.target, {
                target: plan.target,
                message: plan.failureMessage,
            });
            if (plan.target === "class") {
                await reloadCacheFromServer(startedGeneration);
            }
            return;
        }
        invalidateRosterEdits();
        if (startedGeneration !== generationRef.current) {
            return;
        }
        retries.current.delete(key);
        if (plan.target === "class") {
            afterFailedClass.current.delete(plan.code);
        }
        void clearPendingEditsForTarget(plan.code, plan.target);
        writeCache(plan);
        finish(plan.code, plan.target);
    };

    const run = (plan: EditPlan) => {
        setStudents((current) => plan.apply(current));
        notifyDirtyInstructors(plan.instructors);
        const signedIn = Boolean(sessionId && currentUserId);
        if (!signedIn) {
            writeCache(plan);
            return;
        }
        const key = keyOf(plan.code, plan.target);
        if (plan.target === "class") {
            retries.current.delete(key);
            afterFailedClass.current.delete(plan.code);
            retries.current.forEach((_retry, other) => {
                if (other.startsWith(`${plan.code}\u0000`)) {
                    retries.current.delete(other);
                }
            });
        } else {
            const classKey = keyOf(plan.code, "class");
            const pending = retries.current.get(classKey);
            if (pending) {
                pending();
                const later = afterFailedClass.current.get(plan.code) ??
                    new Map<string, EditPlan>();
                later.set(plan.target, plan);
                afterFailedClass.current.set(plan.code, later);
            }
            retries.current.delete(key);
        }
        void save(plan);
    };

    const classContext = (code: string) => {
        const classStudents = studentsRef.current.filter((student) =>
            student.code === code
        );
        const first = classStudents[0];
        const registered = formatLevelName(first?.service_name ?? "");
        const classEdit = classStudents.find((student) => student.class_level)
            ?.class_level;
        const mixedInFile = classStudents.some((student) =>
            formatLevelName(student.registered_level || student.service_name) !==
                registered
        );
        return {
            classStudents,
            registered,
            hasClassEdit: Boolean(classEdit),
            classLevel: classEdit ? formatLevelName(classEdit) : registered,
            mixedInFile,
        };
    };

    const applyClassLevel = (
        code: string,
        level: string,
        failureMessage: string,
    ) => {
        if (canEdit === false) {
            return;
        }
        const { classStudents, registered, mixedInFile } = classContext(code);
        const stored = formatLevelName(level) === registered && !mixedInFile
            ? ""
            : level;
        const classId = (classStudents as V2RosterStudent[]).find(
            (s) => s.class_id,
        )?.class_id;

        run({
            code,
            target: "class",
            failureMessage,
            apply: (list) =>
                list.map((student) => {
                    if (student.code !== code) {
                        return student;
                    }
                    const { class_level: _previous, ...rest } = student;
                    return stored
                        ? { ...rest, level, class_level: stored }
                        : { ...rest, level };
                }),
            persist: () => {
                if (useNewSchema) {
                    if (!classId) {
                        return Promise.reject(
                            new Error("Class is not linked to the current session."),
                        );
                    }
                    return stored
                        ? rosterEditsV2Api.setClassLevel(classId, stored)
                        : rosterEditsV2Api.clearClass(classId);
                }
                return setRosterClassLevel(sessionId!, code, stored);
            },
            instructors: classStudents.map((student) => student.instructor),
        });
    };

    const handleClassLevelChange = (code: string, level: string) =>
        applyClassLevel(
            code,
            level,
            `Couldn't save the class level (${level}). Check your connection, then press Retry.`,
        );

    const handleSetAllToLevel = (code: string, level: string) =>
        applyClassLevel(
            code,
            level,
            `Couldn't set all swimmers to ${level}. Check your connection, then press Retry.`,
        );

    const handleStudentLevelChange = (studentId: string, level: string) => {
        if (canEdit === false) {
            return;
        }
        const student = studentsRef.current.find((item) =>
            item.id === studentId
        ) as V2RosterStudent | undefined;
        if (!student) {
            return;
        }
        const code = student.code;
        const { classLevel, hasClassEdit } = classContext(code);
        const onClassLevel = formatLevelName(level) === classLevel;
        const fileLevel = formatLevelName(
            student.registered_level || student.service_name,
        );
        const landsOnClass = hasClassEdit || fileLevel === classLevel;
        const removeEdit = onClassLevel && landsOnClass;

        run({
            code,
            target: studentId,
            failureMessage:
                `Couldn't save ${cleanName(student.name)}'s level (${level}). Check your connection, then press Retry.`,
            apply: (list) =>
                list.map((item) =>
                    item.id === studentId ? { ...item, level } : item
                ),
            persist: () => {
                if (useNewSchema) {
                    if (!student.class_id || !student.enrolment_id) {
                        return Promise.reject(
                            new Error(
                                "Swimmer enrolment is not registered yet.",
                            ),
                        );
                    }
                    return removeEdit
                        ? rosterEditsV2Api.clearStudent(
                            student.class_id,
                            student.enrolment_id,
                        )
                        : rosterEditsV2Api.setStudentLevel(
                            student.class_id,
                            student.enrolment_id,
                            level,
                        );
                }
                return removeEdit
                    ? deleteRosterStudentLevelEdit(
                        sessionId!,
                        code,
                        student.name,
                    )
                    : upsertRosterStudentLevelEdit(
                        sessionId!,
                        currentUserId!,
                        code,
                        student.name,
                        level,
                    );
            },
            instructors: [student.instructor],
        });
    };

    const retrySave = useCallback((code: string, target: string) => {
        retries.current.get(keyOf(code, target))?.();
    }, []);

    return {
        handleClassLevelChange,
        handleSetAllToLevel,
        handleStudentLevelChange,
        saveStates,
        retrySave,
    };
}
