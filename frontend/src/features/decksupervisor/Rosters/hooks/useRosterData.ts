import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../../../../app/providers/AuthContext";
import { usePrivateWorkspace } from "../../../../app/providers/PrivateWorkspaceContext";
import { applyPersistedLevelEdits, hashStudentNames } from "../../../../lib/api/rosters/rosterEdits";
import { rosterEditsV2Api, sessionsApi, type RosterEditsV2, type SwimmingSessionDetail } from "../../../../lib/serverApi";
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

// A user may edit a level while the saved levels are loading. Compare
// with the values at request time before applying the response to each row.
function protectLocalLevelEdits(students: Student[]) {
    const levelKey = (student: Student) =>
        `${student.level}\u0000${student.class_level ?? ""}`;
    const atStart = new Map(students.map(student => [student.id, levelKey(student)]));
    return (current: Student[], withSavedLevels: Student[]) =>
        withSavedLevels.map((student, index) => {
            const local = current[index];
            if (!local) return student;
            const original = atStart.get(local.id);
            const edited = original !== undefined && original !== levelKey(local);
            return edited ? local : student;
        });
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
    const [storedStudents, setStudents] = useState<Student[]>([]);
    const [reviewItems, setReviewItems] = useState<EnrolmentReviewBannerItem[]>([]);
    const [standalone, setStandalone] = useState<SwimmingSessionDetail | null>(null);
    const [loadedSession, setLoadedSession] = useState<string | null>();
    const [prepared, setPrepared] = useState<{ detail: SwimmingSessionDetail; failed?: boolean }>();
    const [remoteSchematic, setRemoteSchematic] = useState<
        RemoteSchematicData | null
    >(null);
    const appliedEditsKey = useRef("");
    const usedEdits = useRef(new WeakSet<RosterEditsV2>());
    const openedWithStudents = useRef(false);
    // Wait for the verified detail and the class IDs used by enrolment edits.
    // Standalone readers and bare details retain the dedicated list request.
    const locked = useNewSchema && workspace.isLocked;
    const detail = selectedDetail === undefined ? standalone : selectedDetail;
    const verifiedDetail = useNewSchema && !isGuest && sessionId && detail?.session.id === sessionId ? detail : null;
    const metadataSessionId = verifiedDetail?.session.id ?? null;
    const v2Access = verifiedDetail?.access ?? null;
    const opening = !!selectedDetail && selectedDetail !== prepared?.detail;
    const openingFailed = !!selectedDetail && (loadedSession === null || (!opening && !!prepared?.failed));
    const coveringSupervisor = selectedDetail?.access.mode === "covering" && !!selectedDetail.access.supervisorWindowEnd;
    const waitingForDetail = useNewSchema && selectedDetail !== undefined &&
        (!verifiedDetail || loadedSession !== sessionId);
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

    // Clear the previous names immediately on session changes and workspace locks.
    useEffect(() => {
        if (!useNewSchema) {
            return;
        }
        openedWithStudents.current = false;
        setLoadedSession(undefined);
        setPrepared(undefined);
        setStudents([]);
        setReviewItems([]);
        if (workspace.isLocked || !sessionId) return;
        let active = true;
        void loadRostersFromWorkspace({ sessionId, workspace })
            .then((payload) => {
                if (!active) return;
                // An initially empty workspace can receive a newer CSV or
                // handoff later. Its levels must not come from the old page.
                openedWithStudents.current = !!payload?.students.length;
                setStudents(payload?.students ?? []);
                setReviewItems(payload?.reviewItems ?? []);
                setLoadedSession(sessionId);
            })
            .catch(() => {
                if (active) {
                    setStudents([]);
                    setReviewItems([]);
                    setLoadedSession(null);
                }
            });
        return () => {
            active = false;
        };
    }, [sessionId, useNewSchema, workspace.isLocked, workspace.state, workspace.listRosterHandles, workspace.loadRoster]);

    // The page already has the verified detail. Only standalone consumers
    // need their own request. Derive the page metadata in the same render.
    useEffect(() => {
        setStandalone(null);
        if (!useNewSchema || !sessionId || isGuest || selectedDetail !== undefined) return;
        let active = true;
        void sessionsApi.current(sessionId).then(data => {
            if (active && data.session.id === sessionId) setStandalone(data);
        }, () => {});
        return () => {
            active = false;
        };
    }, [generation, isGuest, sessionId, useNewSchema, selectedDetail]);

    const metadata = useMemo(() => {
        const instructors = (verifiedDetail?.instructors ?? []).map(({ id, display_name }) => ({ id, display_name }));
        const classes: V2ServerClassMeta[] = (verifiedDetail?.classes ?? [])
            .filter(cls => cls.active !== false && !!cls.id && (!cls.session_id || cls.session_id === sessionId) &&
                (!coveringSupervisor || cls.supervisor_covered === true))
            .map(cls => ({ ...cls, id: cls.id! }));
        return {
            instructors, classes,
            names: new Map(instructors.map(i => [i.id, i.display_name.trim()])),
            byId: new Map(classes.map(cls => [cls.id, cls])),
            byCode: new Map(classes.map(cls => [normalizeEventId(cls.code), cls])),
        };
    }, [verifiedDetail, sessionId, coveringSupervisor]);
    const { instructors: v2Instructors, classes: serverClasses } = metadata;
    // Resolve assignments before applying enrolment edits. A local record can
    // outlive a class. A subsequent authorized CSV can also add new classes.
    const restrictClasses = opening || coveringSupervisor;
    const students = useMemo(() => {
        if (!verifiedDetail || !storedStudents.length) return storedStudents;
        const { byId, byCode, names } = metadata;
        let changed = false;
        const resolved: V2RosterStudent[] = [];
        for (const student of storedStudents as V2RosterStudent[]) {
            const cls = student.class_id
                ? byId.get(student.class_id)
                : byCode.get(normalizeEventId(student.code));
            if (!cls) {
                if (restrictClasses) changed = true;
                else resolved.push(student);
                continue;
            }
            const assigned = cls.session_instructor_id && names.get(cls.session_instructor_id);
            const instructor = assigned || student.instructor;
            if (student.class_id === cls.id && student.instructor === instructor) resolved.push(student);
            else {
                changed = true;
                resolved.push({ ...student, class_id: cls.id, instructor });
            }
        }
        return changed ? resolved : storedStudents;
    }, [metadata, verifiedDetail, restrictClasses, storedStudents]);
    useEffect(() => {
        // A more recent edit or scope change will trigger its own reconciliation.
        if (students !== storedStudents) setStudents(current => current === storedStudents ? students : current);
    }, [students, storedStudents]);
    useEffect(() => {
        if (restrictClasses && !waitingForDetail) {
            setReviewItems(items => items.length ? items.filter(item => metadata.byId.has(item.classId)) : items);
        }
    }, [restrictClasses, waitingForDetail, metadata]);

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
            if (selectedDetail && !waitingForDetail && !locked && !rosterKey) setPrepared({ detail: selectedDetail });
            return;
        }
        let active = true;
        const keepNewerChanges = protectLocalLevelEdits(studentsRef.current);

        if (useNewSchema) {
            const applyEnrolmentEdits = async () => {
                try {
                    // The opening response describes only the roster present
                    // at entry. A later import or unlock needs fresh edits.
                    const useOpeningEdits = openingEdits && openedWithStudents.current &&
                        !usedEdits.current.has(openingEdits);
                    const loaded = useOpeningEdits ? openingEdits : await rosterEditsV2Api.list(sessionId);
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
                    if (selectedDetail) setPrepared({ detail: selectedDetail });
                    if (editsKey === appliedEditsKey.current) return;
                    appliedEditsKey.current = editsKey;
                    setStudents(current => {
                        const updated = applyV2LevelEditsToStudents(current, classEdits, enrolmentEdits);
                        return keepNewerChanges(current, updated);
                    });
                } catch {
                    // A later refresh may leave verified edits on screen. Never
                    // publish the raw CSV if the initial edits read failed.
                    if (active && selectedDetail) setPrepared(last =>
                        last?.detail === selectedDetail ? last : { detail: selectedDetail, failed: true });
                }
            };
            void applyEnrolmentEdits();
            return () => {
                active = false;
            };
        }

        const applyLegacyEdits = async () => {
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
        void applyLegacyEdits();
        return () => {
            active = false;
        };
    }, [generation, isGuest, locked, openingEdits, rosterKey, scopeOf, selectedDay, selectedDetail, sessionId, useNewSchema, waitingForDetail]);

    // The local read may complete first. Keep names and review details hidden
    // until the parent has verified access to this specific session.
    const verified = !waitingForDetail && !opening && !locked && !openingFailed;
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
        verified,
        openingFailed,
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
