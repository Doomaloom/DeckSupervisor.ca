import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../../../../app/providers/AuthContext";
import { usePrivateWorkspace } from "../../../../app/providers/PrivateWorkspaceContext";
import { applyPersistedLevelEdits, hashStudentNames } from "../../../../lib/api/rosters/rosterEdits";
import { rosterEditsV2Api, sessionsApi, type RosterEditsV2, type SwimmingSessionAccess, type SwimmingSessionDetail } from "../../../../lib/serverApi";
import { loadRosterEdits } from "../../../../state/api/rosters/rosterEdits";
import { isSupersededRead } from "../../../../state/api/sessions/sessionsLoader";
import { loadSchematic as readSchematic } from "../../../../state/api/planning/schematicsLoader";
import { useSessionGeneration, useSessionLoaderScope } from "../../../../state/api/sessions/sessionsScope";
import {
    getInstructorsForDay,
    getStudentsForDay,
    onStudentsUpdated,
    setInstructorsForDay,
    setStudentsForDay,
} from "../../../../lib/storage/storage";
import { normalizeEventId } from "../../../../shared/csv/csvUtils";
import type { Student } from "../../../../types/app";
import type { EnrolmentReviewBannerItem, V2RosterStudent } from "../types";
import { buildRosterGroups } from "../utils";
import {
    applyV2LevelEditsToStudents,
    loadRostersFromWorkspace,
    type V2ServerClassMeta,
} from "../v2RosterSync";

type RemoteSchematicData = {
    codes?: string[];
    instructors?: string[];
};

function useOptionalAuth() {
    try {
        return useAuth();
    } catch {
        return undefined;
    }
}

function buildInstructorMap(
    data: RemoteSchematicData | null,
): Map<string, string> {
    const byCode = new Map<string, string>();
    if (!data?.codes?.length) {
        return byCode;
    }
    const instructors = data.instructors ?? [];
    data.codes.forEach((encodedCodes, index) => {
        const instructor = (instructors[index] ?? "").trim();
        if (!instructor) {
            return;
        }
        encodedCodes
            .split(",")
            .map((code) => code.trim())
            .filter(Boolean)
            .forEach((code) => byCode.set(code, instructor));
    });
    return byCode;
}

function applyInstructorAssignments(
    students: Student[],
    byCode: Map<string, string>,
): Student[] {
    if (students.length === 0 || byCode.size === 0) {
        return students;
    }
    let changed = false;
    const next = students.map((student) => {
        const assigned = byCode.get(student.code);
        if (!assigned || assigned === student.instructor) {
            return student;
        }
        changed = true;
        return { ...student, instructor: assigned };
    });
    return changed ? next : students;
}

export function useRosterData(
    selectedDay: string,
    sessionId?: string,
    isGuest?: boolean,
    selectedDetail?: SwimmingSessionDetail | null,
) {
    const auth = useOptionalAuth();
    const useNewSchema = auth?.capabilities !== undefined;
    const workspace = usePrivateWorkspace();
    const scopeOf = useSessionLoaderScope();
    const generation = useSessionGeneration();
    const [students, setStudents] = useState<Student[]>([]);
    const [reviewItems, setReviewItems] = useState<EnrolmentReviewBannerItem[]>([]);
    const [serverClasses, setServerClasses] = useState<V2ServerClassMeta[]>([]);
    const [metadataSessionId, setMetadataSessionId] = useState<string | null>(null);
    const [v2Instructors, setV2Instructors] = useState<
        Array<{ id: string; display_name: string }>
    >([]);
    const [v2Access, setV2Access] = useState<SwimmingSessionAccess | null>(null);
    const [remoteSchematic, setRemoteSchematic] = useState<
        RemoteSchematicData | null
    >(null);
    const appliedEditsKey = useRef("");
    const usedEdits = useRef(new WeakSet<RosterEditsV2>());
    const openedWithStudents = useRef(false);
    // Wait for the verified detail and the class IDs used by enrolment edits.
    // Standalone readers and bare details retain the dedicated list request.
    const locked = useNewSchema && workspace.isLocked;
    const waitingForDetail = useNewSchema && selectedDetail !== undefined &&
        (!selectedDetail || selectedDetail.session.id !== sessionId || metadataSessionId !== sessionId);
    const openingEdits = useNewSchema ? selectedDetail?.edits : undefined;

    // Legacy localStorage loading (only when capabilities === undefined)
    useEffect(() => {
        if (useNewSchema) {
            return;
        }
        setStudents(getStudentsForDay(selectedDay, sessionId));
    }, [selectedDay, sessionId, useNewSchema]);

    useEffect(() => {
        if (useNewSchema) {
            return;
        }
        return onStudentsUpdated((day) => {
            if (day === selectedDay) {
                setStudents(getStudentsForDay(selectedDay, sessionId));
            }
        });
    }, [selectedDay, sessionId, useNewSchema]);

    // New-schema PrivateWorkspace loading & lock clearing
    useEffect(() => {
        if (!useNewSchema) {
            return;
        }
        openedWithStudents.current = false;
        if (workspace.isLocked || !sessionId) {
            setStudents([]);
            setReviewItems([]);
            return;
        }
        setStudents([]);
        setReviewItems([]);
        let active = true;
        void loadRostersFromWorkspace({ sessionId, workspace })
            .then((payload) => {
                if (!active) return;
                // An initially empty workspace can receive a newer CSV or
                // handoff later. Its levels must not come from the old page.
                openedWithStudents.current = !!payload?.students.length;
                setStudents(payload?.students ?? []);
                setReviewItems(payload?.reviewItems ?? []);
            })
            .catch(() => {
                if (active) {
                    setStudents([]);
                    setReviewItems([]);
                }
            });
        return () => {
            active = false;
        };
    }, [sessionId, useNewSchema, workspace.isLocked, workspace.state, workspace.listRosterHandles, workspace.loadRoster]);

    // New-schema session classes & instructors metadata
    useEffect(() => {
        setMetadataSessionId(null);
        setServerClasses([]);
        setV2Instructors([]);
        setV2Access(null);
        if (!useNewSchema || !sessionId || isGuest || selectedDetail === null) return;
        let active = true;
        // A standalone reader can fetch its own metadata. On Rosters, null
        // means the parent is still verifying the selection or access failed.
        void (selectedDetail ? Promise.resolve(selectedDetail) : sessionsApi.current(sessionId))
            .then((detail) => {
                if (!active || detail.session.id !== sessionId) return;
                const instructors = (detail.instructors ?? []).map((inst) => ({
                    id: inst.id,
                    display_name: inst.display_name,
                }));
                const classes: V2ServerClassMeta[] = (detail.classes ?? [])
                    .filter((cls) => cls.active !== false && Boolean(cls.id))
                    .map((cls) => ({
                        id: cls.id!,
                        code: cls.code,
                        level: cls.level,
                        start_time: cls.start_time,
                        end_time: cls.end_time,
                        pool_id: cls.pool_id,
                        session_instructor_id: cls.session_instructor_id,
                    }));
                setServerClasses(classes);
                setMetadataSessionId(sessionId);
                setV2Instructors(instructors);
                setV2Access(detail.access ?? null);
            })
            .catch(() => {
                if (active) {
                    setServerClasses([]);
                    setV2Instructors([]);
                    setV2Access(null);
                }
            });
        return () => {
            active = false;
        };
    }, [generation, isGuest, sessionId, useNewSchema, selectedDetail]);

    // Metadata and the private roster load independently. Reconcile after either
    // arrives, including later CSV replacements and handoffs in the same session.
    useEffect(() => {
        if (!useNewSchema || isGuest || !sessionId || metadataSessionId !== sessionId ||
            !students.length || !serverClasses.length) return;

        const names = new Map(v2Instructors.map((i) => [i.id, i.display_name.trim()]));
        const byId = new Map(serverClasses.map((cls) => [cls.id, cls]));
        const byCode = new Map(serverClasses.map((cls) => [normalizeEventId(cls.code), cls]));
        let changed = false;
        const resolved = students.map((student: V2RosterStudent) => {
            const cls = student.class_id
                ? byId.get(student.class_id)
                : byCode.get(normalizeEventId(student.code));
            if (!cls) return student;
            const assigned = cls.session_instructor_id && names.get(cls.session_instructor_id);
            const instructor = assigned || student.instructor;
            if (student.class_id === cls.id && student.instructor === instructor) return student;
            changed = true;
            return { ...student, class_id: cls.id, instructor };
        });
        // A more recent edit or scope change will trigger its own reconciliation.
        if (changed) setStudents((current) => current === students ? resolved : current);
    }, [isGuest, metadataSessionId, serverClasses, sessionId, students, useNewSchema, v2Instructors]);

    // Legacy schematic loading
    useEffect(() => {
        if (useNewSchema) {
            setRemoteSchematic(null);
            return;
        }
        if (!sessionId || isGuest) {
            setRemoteSchematic(null);
            return;
        }
        let active = true;
        const loadSchematic = async () => {
            let response: Awaited<ReturnType<typeof readSchematic>>;
            try {
                response = await readSchematic(scopeOf(), sessionId);
            } catch (error) {
                if (isSupersededRead(error)) {
                    if (active) setRemoteSchematic(null);
                    return;
                }
                throw error;
            }
            if (!active) {
                return;
            }
            const value = (response.schematic?.data ?? null) as
                | RemoteSchematicData
                | null;
            setRemoteSchematic(value);
            if (selectedDay) {
                setInstructorsForDay(selectedDay, {
                    names: value?.instructors ?? [],
                    codes: value?.codes ?? [],
                });
            }
        };
        void loadSchematic();
        return () => {
            active = false;
        };
    }, [generation, isGuest, selectedDay, sessionId, useNewSchema]);

    useEffect(() => {
        if (useNewSchema || !sessionId || isGuest || students.length === 0) {
            return;
        }
        const byCode = buildInstructorMap(remoteSchematic);
        const next = applyInstructorAssignments(students, byCode);
        if (next === students) {
            return;
        }
        setStudents(next);
        setStudentsForDay(
            selectedDay,
            applyInstructorAssignments(
                getStudentsForDay(selectedDay, sessionId),
                byCode,
            ),
            sessionId,
            { silent: true },
        );
    }, [isGuest, remoteSchematic, selectedDay, sessionId, students, useNewSchema]);

    const studentsRef = useRef(students);
    studentsRef.current = students;
    const rosterKey = useMemo(
        () => students.map((student) => student.id).join("|"),
        [students],
    );
    useEffect(() => {
        appliedEditsKey.current = "";
    }, [generation, isGuest, useNewSchema]);

    // Apply persisted level edits (enrolment-ID in v2 mode, SHA-256 name hash in legacy mode)
    useEffect(() => {
        if (!sessionId || isGuest || rosterKey === "" || waitingForDetail || locked) {
            if (locked && openingEdits) usedEdits.current.add(openingEdits);
            if (useNewSchema) appliedEditsKey.current = "";
            return;
        }
        let active = true;
        const levelKey = (student: Student) =>
            `${student.level}\u0000${student.class_level ?? ""}`;
        const atStart = new Map(
            studentsRef.current.map((student) => [
                student.id,
                levelKey(student),
            ]),
        );
        const keepNewerChanges = (before: Student[], after: Student[]) =>
            after.map((student, index) => {
                const original = before[index];
                if (!original) return student;
                const started = atStart.get(original.id);
                return started !== undefined && started !== levelKey(original)
                    ? original
                    : student;
            });

        if (useNewSchema) {
            const applyV2Edits = async () => {
                try {
                    const loaded = openingEdits && openedWithStudents.current && !usedEdits.current.has(openingEdits)
                        ? openingEdits : await rosterEditsV2Api.list(sessionId);
                    if (!active) return;
                    if (openingEdits) usedEdits.current.add(openingEdits);
                    const classEdits = loaded.classes ?? [];
                    const enrolmentEdits = loaded.enrolments ?? [];
                    const editsKey = JSON.stringify({
                        v: 2,
                        generation,
                        sessionId,
                        rosterKey,
                        classEdits,
                        enrolmentEdits,
                    });
                    if (editsKey === appliedEditsKey.current) return;
                    appliedEditsKey.current = editsKey;
                    setStudents((current) =>
                        keepNewerChanges(
                            current,
                            applyV2LevelEditsToStudents(
                                current as V2RosterStudent[],
                                classEdits,
                                enrolmentEdits,
                            ),
                        )
                    );
                } catch {
                    // Fail silently on transient load error; edits remain on screen.
                }
            };
            void applyV2Edits();
            return () => {
                active = false;
            };
        }

        const applyEdits = async () => {
            let rosterEdits: Awaited<ReturnType<typeof loadRosterEdits>>["rosterEdits"];
            let studentEdits: Awaited<ReturnType<typeof loadRosterEdits>>["studentEdits"];
            try {
                const loaded = await loadRosterEdits(scopeOf(), sessionId);
                rosterEdits = loaded.rosterEdits ?? [];
                studentEdits = loaded.studentEdits ?? [];
            } catch (error) {
                if (isSupersededRead(error)) {
                    return;
                }
                throw error;
            }
            if (!active) {
                return;
            }
            const editsKey = JSON.stringify({
                generation,
                sessionId,
                rosterKey,
                rosterEdits,
                studentEdits,
            });
            if (editsKey === appliedEditsKey.current) {
                return;
            }
            appliedEditsKey.current = editsKey;

            const nameHashMap = await hashStudentNames(
                studentsRef.current.map((student) => student.name),
            );
            if (!active) {
                return;
            }
            setStudents((current) =>
                keepNewerChanges(
                    current,
                    applyPersistedLevelEdits(
                        current,
                        rosterEdits,
                        studentEdits,
                        nameHashMap,
                    ),
                )
            );
            const cached = getStudentsForDay(selectedDay, sessionId);
            if (cached.length === 0) {
                return;
            }
            setStudentsForDay(
                selectedDay,
                keepNewerChanges(
                    cached,
                    applyPersistedLevelEdits(
                        cached,
                        rosterEdits,
                        studentEdits,
                        nameHashMap,
                    ),
                ),
                sessionId,
                { silent: true },
            );
        };
        void applyEdits();
        return () => {
            active = false;
        };
    }, [generation, isGuest, locked, openingEdits, rosterKey, scopeOf, selectedDay, sessionId, useNewSchema, waitingForDetail]);

    // The local read may complete first. Keep names and review details hidden
    // until the parent has verified access to this specific session.
    const verified = !waitingForDetail && !locked;
    const rosters = useMemo(() => verified ? buildRosterGroups(students) : [], [students, verified]);
    const instructorOptions = useMemo(() => {
        if (useNewSchema) {
            return Array.from(
                new Set(
                    v2Instructors
                        .map((inst) => inst.display_name.trim())
                        .filter(Boolean),
                ),
            );
        }
        const names = remoteSchematic?.instructors?.length
            ? remoteSchematic.instructors
            : getInstructorsForDay(selectedDay)?.names ?? [];
        return Array.from(
            new Set(names.map((name) => name.trim()).filter(Boolean)),
        );
    }, [remoteSchematic, selectedDay, useNewSchema, v2Instructors]);

    return {
        students: verified ? students : [],
        setStudents,
        rosters,
        instructorOptions,
        reviewItems: verified ? reviewItems : [],
        setReviewItems,
        serverClasses: metadataSessionId === sessionId ? serverClasses : [],
        metadataSessionId,
        v2Instructors: metadataSessionId === sessionId ? v2Instructors : [],
        v2Access: metadataSessionId === sessionId ? v2Access : null,
    };
}
