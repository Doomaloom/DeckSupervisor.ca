import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ReactReduxContext } from "react-redux";
import { useAuth } from "../../../../app/providers/AuthContext";
import { showAppNotice } from "../../../../lib/browser/appNotice";
import { deleteCustomRoster, saveCustomRoster } from "../../../../lib/api/rosters/customRosters";
import {
    customRostersV2Api,
    type CustomRosterGroupV2,
} from "../../../../lib/serverApi";
import type { RequestError } from "../../../../lib/http/request";
import {
    getCustomRosterDayKey,
    getCustomRostersForDay,
    setCustomRostersForDay,
} from "../../../../lib/storage/storage";
import {
    currentCustomRosterIdentityEpoch,
    invalidateCustomRosters,
    isSupersededCustomRosterRead,
    loadCustomRosters,
    selectCustomRosterGate,
} from "../../../../state/api/rosters/customRosters";
import { SESSION_DAY_ORDER } from "../../../../shared/session/sessionDays";
import type { RootState } from "../../../../state/types";
import type { CustomRoster, Student } from "../../../../types/app";
import type { V2CustomRoster, V2RosterStudent } from "../types";
import { isValidCustomRosterLabel } from "../v2RosterSync";

const NO_SUBSCRIBE = () => () => {};

function useOptionalAuth() {
    try {
        return useAuth();
    } catch {
        return undefined;
    }
}

function rosterChanged(
    previous: CustomRoster | undefined,
    next: CustomRoster | undefined,
) {
    if (!previous || !next) {
        return true;
    }
    return (
        previous.serviceName !== next.serviceName ||
        (previous.instructor ?? "") !== (next.instructor ?? "") ||
        previous.sourceCodes.join(",") !== next.sourceCodes.join(",") ||
        previous.studentIds.join(",") !== next.studentIds.join(",")
    );
}

function isRevisionConflict(error: unknown): boolean {
    const status = (error as RequestError | undefined)?.status;
    if (status === 409) return true;
    const message = error instanceof Error ? error.message.toLowerCase() : "";
    return message.includes("revision") || message.includes("409");
}

function mapGroupV2ToCustomRoster(
    group: CustomRosterGroupV2,
    students: Student[],
    instructorsById: Map<string, string>,
): V2CustomRoster {
    const v2Students = students as V2RosterStudent[];
    const codeByClassId = new Map<string, string>();
    const studentIdByEnrolmentId = new Map<string, string>();
    for (const s of v2Students) {
        if (s.class_id && s.code) codeByClassId.set(s.class_id, s.code);
        if (s.enrolment_id) studentIdByEnrolmentId.set(s.enrolment_id, s.id);
    }
    return {
        id: group.id,
        serviceName: group.label,
        instructor: group.session_instructor_id
            ? instructorsById.get(group.session_instructor_id) ?? undefined
            : undefined,
        sourceCodes: group.class_ids
            .map((cid) => codeByClassId.get(cid))
            .filter((code): code is string => Boolean(code)),
        studentIds: group.enrolment_ids.map(
            (eid) => studentIdByEnrolmentId.get(eid) ?? eid,
        ),
        createdAt: group.created_at ?? new Date().toISOString(),
        revision: group.revision,
        weekday: group.weekday ?? null,
        class_ids: group.class_ids,
        enrolment_ids: group.enrolment_ids,
        session_instructor_id: group.session_instructor_id ?? null,
    };
}

export function useCustomRosters(
    selectedDay: string,
    students: Student[],
    sessionId?: string,
    onInstructorPdfDirty?: (instructors: string[]) => void,
    v2Meta?: {
        instructors?: Array<{ id: string; display_name: string }>;
        groups?: CustomRosterGroupV2[] | null;
    },
) {
    const auth = useOptionalAuth();
    const user = auth?.user ?? null;
    const useNewSchema = auth?.capabilities !== undefined;
    const store = useContext(ReactReduxContext)?.store;
    const hasStore = Boolean(store);
    const gateSnapshot = useSyncExternalStore(
        store ? store.subscribe : NO_SUBSCRIBE,
        () => (store ? JSON.stringify(selectCustomRosterGate(store.getState() as RootState)) : ""),
    );
    const gate = gateSnapshot
        ? (JSON.parse(gateSnapshot) as ReturnType<typeof selectCustomRosterGate>)
        : null;

    const [customRosters, setCustomRosters] = useState<CustomRoster[]>([]);
    const customRostersRef = useRef<CustomRoster[]>([]);
    // FD-39: guards against stale background loads overlapping newer saves
    const saveEpochRef = useRef(0);
    const userId = user?.id ?? "";
    const studentsRef = useRef(students);
    studentsRef.current = students;
    const instructorsByIdRef = useRef(new Map<string, string>());
    instructorsByIdRef.current = new Map(
        (v2Meta?.instructors ?? []).map((i) => [i.id, i.display_name]),
    );
    const instructorIdByNameRef = useRef(new Map<string, string>());
    instructorIdByNameRef.current = new Map(
        (v2Meta?.instructors ?? []).map((i) => [i.display_name.trim().toLowerCase(), i.id]),
    );
    // A v2 group contains only IDs. Its local display names and course
    // codes can arrive after the response, without invalidating the read.
    const loadedGroups = useRef<CustomRosterGroupV2[] | null>(null);
    const openingGroups = v2Meta?.groups;
    const usedGroups = useRef(new WeakSet<CustomRosterGroupV2[]>());
    const referenceKey = useMemo(() => useNewSchema ? JSON.stringify([
        (students as V2RosterStudent[]).map(s => [s.id, s.class_id, s.code, s.enrolment_id]),
        v2Meta?.instructors?.map(i => [i.id, i.display_name]),
    ]) : "", [useNewSchema, students, v2Meta?.instructors]);
    const studentsKey = useNewSchema ? "" : students
        .map((student) => `${student.id}\0${student.name}`)
        .join("\u0001");
    const identityKey = hasStore
        ? `${gate?.generation ?? 0}:${userId}`
        : `${userId}`;
    const scopeKey = useNewSchema
        ? JSON.stringify([identityKey, gateSnapshot, sessionId, selectedDay, openingGroups === null])
        : identityKey;
    const activeScopeRef = useRef<string | null>(scopeKey);
    useLayoutEffect(() => {
        activeScopeRef.current = scopeKey;
        loadedGroups.current = null;
        customRostersRef.current = [];
        setCustomRosters([]);
        return () => {
            activeScopeRef.current = null;
            saveEpochRef.current += 1;
        };
    }, [scopeKey]);

    const weekday = SESSION_DAY_ORDER.slice(0, 7).findIndex((day) => day === selectedDay) + 1 || null;
    const mapVisibleGroups = useCallback((groups: CustomRosterGroupV2[]) =>
        groups
            .filter((group) => group.weekday == null || group.weekday === weekday)
            .map((group) => mapGroupV2ToCustomRoster(
                group, studentsRef.current, instructorsByIdRef.current,
            )), [weekday]);

    useLayoutEffect(() => {
        if (!useNewSchema || !loadedGroups.current?.length) return;
        const mapped = mapVisibleGroups(loadedGroups.current);
        setCustomRosters(mapped);
        customRostersRef.current = mapped;
    }, [useNewSchema, mapVisibleGroups, referenceKey]);

    useEffect(() => {
        if (!selectedDay) {
            setCustomRosters([]);
            customRostersRef.current = [];
            return;
        }
        if (hasStore && gate && !gate.ready) {
            return;
        }
        const isGuestMode = hasStore && gate ? (!gate.authenticated || !userId) : !userId;
        if (
            !isGuestMode &&
            sessionId &&
            hasStore &&
            gate?.ready &&
            gate.session.kind === "selected" &&
            gate.session.id.toLowerCase() !== sessionId.toLowerCase()
        ) {
            setCustomRosters([]);
            customRostersRef.current = [];
            return;
        }

        let active = true;
        const startedSaveEpoch = saveEpochRef.current;

        if (useNewSchema) {
            if (isGuestMode || !sessionId || openingGroups === null) {
                // New-schema guests never persist custom rosters to localStorage.
                return;
            }
            const identityEpoch = currentCustomRosterIdentityEpoch();
            const current = () => active && saveEpochRef.current === startedSaveEpoch &&
                identityEpoch === currentCustomRosterIdentityEpoch();
            const loadV2 = async () => {
                try {
                    // Consume each session response once. A day change or a
                    // conflict must not restore the original group revisions.
                    const groups = openingGroups && !usedGroups.current.has(openingGroups)
                        ? await Promise.resolve(openingGroups)
                        : (await customRostersV2Api.list(sessionId)).groups;
                    if (!current()) {
                        return;
                    }
                    if (openingGroups) usedGroups.current.add(openingGroups);
                    loadedGroups.current = groups ?? [];
                    const mapped = mapVisibleGroups(loadedGroups.current);
                    setCustomRosters(mapped);
                    customRostersRef.current = mapped;
                } catch (error) {
                    if (!current()) {
                        return;
                    }
                    console.error("Failed to sync v2 custom rosters", error);
                }
            };
            void loadV2();
            return () => {
                active = false;
            };
        }

        const load = async () => {
            const localKey = getCustomRosterDayKey(
                selectedDay,
                sessionId,
                isGuestMode,
            );
            if (isGuestMode || !sessionId) {
                const stored = getCustomRostersForDay(localKey);
                if (active) {
                    setCustomRosters(stored);
                    customRostersRef.current = stored;
                }
                return;
            }
            const scope = {
                generation: hasStore && gate ? gate.generation : 0,
                userId,
            };
            try {
                const resolved = await loadCustomRosters(
                    scope,
                    selectedDay,
                    sessionId,
                    studentsRef.current,
                );
                if (active) {
                    setCustomRosters(resolved);
                    customRostersRef.current = resolved;
                    setCustomRostersForDay(localKey, resolved);
                }
            } catch (error) {
                if (isSupersededCustomRosterRead(error)) {
                    if (active) {
                        setCustomRosters([]);
                        customRostersRef.current = [];
                    }
                    return;
                }
                console.error("Failed to sync custom rosters", error);
                const fallback = getCustomRostersForDay(localKey);
                if (active) {
                    setCustomRosters(fallback);
                    customRostersRef.current = fallback;
                }
            }
        };
        void load();
        return () => {
            active = false;
        };
    }, [
        gate?.authenticated,
        gate?.generation,
        gate?.ready,
        gate?.session.kind,
        gate?.session.kind === "selected" ? gate.session.id : "",
        hasStore,
        mapVisibleGroups,
        openingGroups,
        selectedDay,
        sessionId,
        studentsKey,
        useNewSchema,
        userId,
    ]);

    const saveCustomRosters = async (next: CustomRoster[]) => {
        if (activeScopeRef.current !== scopeKey) return;
        for (const roster of next) {
            if (!isValidCustomRosterLabel(roster.serviceName)) {
                showAppNotice(
                    "Enter a valid custom roster name containing letters or numbers.",
                    "error",
                );
                return;
            }
        }

        const operation = ++saveEpochRef.current;
        loadedGroups.current = null;
        const previous = customRostersRef.current;
        const previousById = new Map(
            previous.map((roster) => [roster.id, roster as V2CustomRoster]),
        );
        if (useNewSchema) {
            next = next.map((roster) => ({
                ...roster,
                weekday: previousById.has(roster.id)
                    ? previousById.get(roster.id)?.weekday ?? null
                    : weekday,
            }));
        }
        setCustomRosters(next);
        customRostersRef.current = next;
        if (!selectedDay) {
            return;
        }

        const nextById = new Map(next.map((roster) => [roster.id, roster]));
        const changedIds = new Set([
            ...previousById.keys(),
            ...nextById.keys(),
        ]);
        const dirtyInstructors = Array.from(changedIds)
            .flatMap((id) => {
                const previousRoster = previousById.get(id);
                const nextRoster = nextById.get(id);
                if (!rosterChanged(previousRoster, nextRoster)) {
                    return [];
                }
                return [
                    previousRoster?.instructor ?? "",
                    nextRoster?.instructor ?? "",
                ];
            })
            .map((name) => name.trim())
            .filter(Boolean);
        if (dirtyInstructors.length > 0) {
            onInstructorPdfDirty?.(Array.from(new Set(dirtyInstructors)));
        }

        if (useNewSchema) {
            if (!user || !sessionId) {
                return;
            }
            const startedEpoch = currentCustomRosterIdentityEpoch();
            const current = () => activeScopeRef.current === scopeKey &&
                saveEpochRef.current === operation &&
                startedEpoch === currentCustomRosterIdentityEpoch();
            const v2Students = students as V2RosterStudent[];
            const classIdByCode = new Map<string, string>();
            const enrolmentIdByStudentId = new Map<string, string>();
            for (const s of v2Students) {
                if (s.code && s.class_id) classIdByCode.set(s.code, s.class_id);
                if (s.enrolment_id) enrolmentIdByStudentId.set(s.id, s.enrolment_id);
            }
            const nextIds = new Set(next.map((r) => r.id));
            const deleted = previous.filter((r) => !nextIds.has(r.id)) as V2CustomRoster[];
            const updatedGroups = new Map<string, V2CustomRoster>();

            try {
                await Promise.all([
                    ...deleted.map((roster) =>
                        customRostersV2Api.remove(
                            roster.id,
                            roster.revision ?? 0,
                        )
                    ),
                    ...next.map(async (roster) => {
                        const prev = previousById.get(roster.id);
                        if (prev && !rosterChanged(prev, roster)) {
                            updatedGroups.set(roster.id, prev);
                            return;
                        }
                        const v2Roster = roster as V2CustomRoster;
                        const computedClassIds = Array.from(
                            new Set(
                                roster.sourceCodes
                                    .map((c) => classIdByCode.get(c))
                                    .filter((id): id is string => Boolean(id)),
                            ),
                        );
                        const classIds =
                            computedClassIds.length > 0
                                ? computedClassIds
                                : (v2Roster.class_ids ?? []);
                        const enrolmentIds = Array.from(
                            new Set(
                                roster.studentIds
                                    .map((id) => enrolmentIdByStudentId.get(id) ?? id)
                                    .filter((id): id is string => Boolean(id)),
                            ),
                        );
                        const instructorId = roster.instructor
                            ? instructorIdByNameRef.current.get(
                                roster.instructor.trim().toLowerCase(),
                            ) ?? null
                            : null;
                        const saved = await customRostersV2Api.save({
                            id: roster.id,
                            session_id: sessionId,
                            label: roster.serviceName.trim(),
                            weekday: v2Roster.weekday,
                            session_instructor_id: instructorId,
                            class_ids: classIds,
                            enrolment_ids: enrolmentIds,
                            expected_revision: prev?.revision ?? v2Roster.revision ?? 0,
                        });
                        if (current() && saved.group) {
                            updatedGroups.set(
                                roster.id,
                                mapGroupV2ToCustomRoster(
                                    saved.group,
                                    students,
                                    instructorsByIdRef.current,
                                ),
                            );
                        }
                    }),
                ]);
                if (!current()) {
                    return;
                }
                if (updatedGroups.size > 0) {
                    const reconciled = next.map((r) => updatedGroups.get(r.id) ?? r);
                    setCustomRosters(reconciled);
                    customRostersRef.current = reconciled;
                }
            } catch (error) {
                if (!current()) {
                    return;
                }
                if (isRevisionConflict(error)) {
                    showAppNotice(
                        "Custom roster was updated in another session. Reloading latest groups.",
                        "error",
                    );
                    try {
                        const refreshed = await customRostersV2Api.list(sessionId);
                        if (!current()) return;
                        loadedGroups.current = refreshed.groups ?? [];
                        const mapped = mapVisibleGroups(loadedGroups.current);
                        setCustomRosters(mapped);
                        customRostersRef.current = mapped;
                    } catch {
                        // ignore refresh failure
                    }
                    return;
                }
                setCustomRosters(previous);
                customRostersRef.current = previous;
                console.error("Failed to save v2 custom rosters", error);
                showAppNotice(
                    "Your custom roster was not saved. Check your connection and try again.",
                    "error",
                );
            }
            return;
        }

        const isGuestMode = !user;
        const localKey = getCustomRosterDayKey(
            selectedDay,
            sessionId,
            isGuestMode,
        );
        setCustomRostersForDay(localKey, next);
        if (!user || !sessionId) {
            return;
        }
        const startedEpoch = currentCustomRosterIdentityEpoch();
        const startedUserId = user.id;
        const nextIds = new Set(next.map((roster) => roster.id));
        const deleted = previous.filter((roster) => !nextIds.has(roster.id));
        try {
            await Promise.all([
                ...deleted.map((roster) =>
                    deleteCustomRoster(roster.id, sessionId)
                ),
                ...next.map((roster) =>
                    saveCustomRoster(selectedDay, sessionId, roster, students)
                ),
            ]);
            invalidateCustomRosters(startedUserId);
        } catch (error) {
            if (startedEpoch !== currentCustomRosterIdentityEpoch()) {
                return;
            }
            console.error("Failed to save custom rosters", error);
            showAppNotice(
                "Your custom roster was not saved. Check your connection and try again.",
                "error",
            );
        }
    };

    const updateCustomRosterLevel = (id: string, level: string) => {
        const next = customRosters.map(
            (
                roster,
            ) => (roster.id === id
                ? { ...roster, serviceName: level }
                : roster),
        );
        void saveCustomRosters(next);
    };

    return {
        customRosters,
        saveCustomRosters,
        updateCustomRosterLevel,
    };
}
