import {
    useCallback,
    useContext,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    useSyncExternalStore,
} from "react";
import { ReactReduxContext } from "react-redux";
import { useRosterIdentity } from "./useRosterIdentity";
import { showAppNotice } from "../../../../lib/browser/appNotice";
import { customRostersApi, type CustomRosterGroup } from "../../../../lib/serverApi";
import type { RequestError } from "../../../../lib/http/request";
import { getCustomRostersForDay, setCustomRostersForDay } from "../../../../lib/storage/storage";
import {
    currentCustomRosterIdentityEpoch,
    selectCustomRosterGate,
} from "../../../../state/api/rosters/customRosters";
import { SESSION_DAY_ORDER } from "../../../../shared/session/sessionDays";
import type { RootState } from "../../../../state/types";
import type { CustomRoster } from "../../../../types/app";
import type { SessionCustomRoster, RosterStudent } from "../types";
import { isValidCustomRosterLabel } from "../rosterSync";

const NO_SUBSCRIBE = () => () => {};

function rosterChanged(previous: CustomRoster | undefined, next: CustomRoster | undefined) {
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

function mapCustomRoster(
    group: CustomRosterGroup,
    students: RosterStudent[],
    instructorsById: Map<string, string>,
): SessionCustomRoster {
    const codeByClassId = new Map<string, string>();
    const studentIdByEnrolmentId = new Map<string, string>();
    for (const s of students) {
        if (s.class_id && s.code) codeByClassId.set(s.class_id, s.code);
        if (s.enrolment_id) studentIdByEnrolmentId.set(s.enrolment_id, s.id);
    }
    return {
        id: group.id,
        serviceName: group.label,
        instructor: group.session_instructor_id
            ? (instructorsById.get(group.session_instructor_id) ?? undefined)
            : undefined,
        sourceCodes: group.class_ids
            .map((cid) => codeByClassId.get(cid))
            .filter((code): code is string => Boolean(code)),
        studentIds: group.enrolment_ids.map((eid) => studentIdByEnrolmentId.get(eid) ?? eid),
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
    students: RosterStudent[],
    sessionId?: string,
    onInstructorPdfDirty?: (instructors: string[]) => void,
    sessionMeta?: {
        instructors?: Array<{ id: string; display_name: string }>;
        groups?: CustomRosterGroup[] | null;
    },
) {
    const { accountId, isGuest, locked } = useRosterIdentity();
    const store = useContext(ReactReduxContext)?.store;
    const gateSnapshot = useSyncExternalStore(store ? store.subscribe : NO_SUBSCRIBE, () =>
        store ? JSON.stringify(selectCustomRosterGate(store.getState() as RootState)) : "",
    );
    const gate = gateSnapshot
        ? (JSON.parse(gateSnapshot) as ReturnType<typeof selectCustomRosterGate>)
        : null;

    const [customRosters, setCustomRosters] = useState<SessionCustomRoster[]>([]);
    const customRostersRef = useRef<SessionCustomRoster[]>([]);
    // FD-39: guards against stale background loads overlapping newer saves
    const saveEpochRef = useRef(0);
    const studentsRef = useRef(students);
    studentsRef.current = students;
    const instructorsByIdRef = useRef(new Map<string, string>());
    instructorsByIdRef.current = new Map((sessionMeta?.instructors ?? []).map((i) => [i.id, i.display_name]));
    const instructorIdByNameRef = useRef(new Map<string, string>());
    instructorIdByNameRef.current = new Map(
        (sessionMeta?.instructors ?? []).map((i) => [i.display_name.trim().toLowerCase(), i.id]),
    );
    // A session group contains only IDs. Its local display names and course
    // codes can arrive after the response, without invalidating the read.
    const loadedGroups = useRef<CustomRosterGroup[] | null>(null);
    const openingGroups = sessionMeta?.groups;
    const usedGroups = useRef(new WeakSet<CustomRosterGroup[]>());
    const referenceKey = useMemo(
        () =>
            accountId
                ? JSON.stringify([
                      students.map((s) => [s.id, s.class_id, s.code, s.enrolment_id]),
                      sessionMeta?.instructors?.map((i) => [i.id, i.display_name]),
                  ])
                : "",
        [accountId, students, sessionMeta?.instructors],
    );

    // An unresolved store or a different selection cannot authorize either
    // a read or a write. A guest always works directly with the local day.
    const guest = isGuest && !locked && (!gate || (gate.ready && !gate.authenticated));
    const sessionReady =
        accountId &&
        !locked &&
        openingGroups !== null &&
        (!gate ||
            (gate.ready &&
                gate.authenticated &&
                (gate.session.kind !== "selected" ||
                    gate.session.id.toLowerCase() === sessionId?.toLowerCase())));
    const scopeKey = JSON.stringify([
        accountId,
        guest,
        gateSnapshot,
        sessionId,
        selectedDay,
        locked,
        openingGroups === null,
    ]);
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
    const mapVisibleGroups = useCallback(
        (groups: CustomRosterGroup[]) =>
            groups
                .filter((group) => group.weekday == null || group.weekday === weekday)
                .map((group) => mapCustomRoster(group, studentsRef.current, instructorsByIdRef.current)),
        [weekday],
    );

    useLayoutEffect(() => {
        if (!accountId || !loadedGroups.current?.length) return;
        const mapped = mapVisibleGroups(loadedGroups.current);
        setCustomRosters(mapped);
        customRostersRef.current = mapped;
    }, [accountId, mapVisibleGroups, referenceKey]);

    useEffect(() => {
        if (!selectedDay) return;
        if (guest) {
            const stored = getCustomRostersForDay(selectedDay);
            setCustomRosters(stored);
            customRostersRef.current = stored;
            return;
        }
        if (!sessionReady || !sessionId) return;

        let active = true;
        const startedSaveEpoch = saveEpochRef.current;
        const identityEpoch = currentCustomRosterIdentityEpoch();
        const current = () =>
            active &&
            saveEpochRef.current === startedSaveEpoch &&
            identityEpoch === currentCustomRosterIdentityEpoch();
        const loadGroups = async () => {
            try {
                // Allow cleanup to cancel a superseded mount before the fallback read.
                await Promise.resolve();
                if (!current()) return;
                // Consume each session response once. A day change or a
                // conflict must not restore the original group revisions.
                const groups =
                    openingGroups && !usedGroups.current.has(openingGroups)
                        ? openingGroups
                        : (await customRostersApi.list(sessionId)).groups;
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
                console.error("Failed to sync custom rosters", error);
            }
        };
        void loadGroups();
        return () => {
            active = false;
        };
    }, [guest, sessionReady, scopeKey, mapVisibleGroups, openingGroups, selectedDay, sessionId]);

    const saveCustomRosters = async (next: SessionCustomRoster[]) => {
        if (activeScopeRef.current !== scopeKey || !selectedDay || (!guest && (!sessionReady || !sessionId)))
            return;
        for (const roster of next) {
            if (!isValidCustomRosterLabel(roster.serviceName)) {
                showAppNotice("Enter a valid custom roster name containing letters or numbers.", "error");
                return;
            }
        }

        const operation = ++saveEpochRef.current;
        loadedGroups.current = null;
        const previous = customRostersRef.current;
        const previousById = new Map(previous.map((roster) => [roster.id, roster]));
        if (!guest) {
            next = next.map((roster) => ({
                ...roster,
                weekday: previousById.has(roster.id)
                    ? (previousById.get(roster.id)?.weekday ?? null)
                    : weekday,
            }));
        }
        setCustomRosters(next);
        customRostersRef.current = next;

        const nextById = new Map(next.map((roster) => [roster.id, roster]));
        const changedIds = new Set([...previousById.keys(), ...nextById.keys()]);
        const dirtyInstructors = Array.from(changedIds)
            .flatMap((id) => {
                const previousRoster = previousById.get(id);
                const nextRoster = nextById.get(id);
                if (!rosterChanged(previousRoster, nextRoster)) {
                    return [];
                }
                return [previousRoster?.instructor ?? "", nextRoster?.instructor ?? ""];
            })
            .map((name) => name.trim())
            .filter(Boolean);
        if (dirtyInstructors.length > 0) {
            onInstructorPdfDirty?.(Array.from(new Set(dirtyInstructors)));
        }

        if (guest) {
            setCustomRostersForDay(selectedDay, next);
            return;
        }
        if (!sessionId) return;
        const startedEpoch = currentCustomRosterIdentityEpoch();
        const current = () =>
            activeScopeRef.current === scopeKey &&
            saveEpochRef.current === operation &&
            startedEpoch === currentCustomRosterIdentityEpoch();
        const classIdByCode = new Map<string, string>();
        const enrolmentIdByStudentId = new Map<string, string>();
        for (const s of students) {
            if (s.code && s.class_id) classIdByCode.set(s.code, s.class_id);
            if (s.enrolment_id) enrolmentIdByStudentId.set(s.id, s.enrolment_id);
        }
        const nextIds = new Set(next.map((r) => r.id));
        const deleted = previous.filter((r) => !nextIds.has(r.id));
        const updatedGroups = new Map<string, SessionCustomRoster>();

        try {
            await Promise.all([
                ...deleted.map((roster) => customRostersApi.remove(roster.id, roster.revision ?? 0)),
                ...next.map(async (roster) => {
                    const prev = previousById.get(roster.id);
                    if (prev && !rosterChanged(prev, roster)) {
                        updatedGroups.set(roster.id, prev);
                        return;
                    }

                    const computedClassIds = Array.from(
                        new Set(
                            roster.sourceCodes
                                .map((c) => classIdByCode.get(c))
                                .filter((id): id is string => Boolean(id)),
                        ),
                    );
                    const classIds =
                        computedClassIds.length > 0 ? computedClassIds : (roster.class_ids ?? []);
                    const enrolmentIds = Array.from(
                        new Set(
                            roster.studentIds
                                .map((id) => enrolmentIdByStudentId.get(id) ?? id)
                                .filter((id): id is string => Boolean(id)),
                        ),
                    );
                    const instructorId = roster.instructor
                        ? (instructorIdByNameRef.current.get(roster.instructor.trim().toLowerCase()) ?? null)
                        : null;
                    const saved = await customRostersApi.save({
                        id: roster.id,
                        session_id: sessionId,
                        label: roster.serviceName.trim(),
                        weekday: roster.weekday,
                        session_instructor_id: instructorId,
                        class_ids: classIds,
                        enrolment_ids: enrolmentIds,
                        expected_revision: prev?.revision ?? roster.revision ?? 0,
                    });
                    if (current() && saved.group) {
                        updatedGroups.set(
                            roster.id,
                            mapCustomRoster(saved.group, students, instructorsByIdRef.current),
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
                    const refreshed = await customRostersApi.list(sessionId);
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
            console.error("Failed to save custom rosters", error);
            showAppNotice("Your custom roster was not saved. Check your connection and try again.", "error");
        }
    };

    const updateCustomRosterLevel = (id: string, level: string) => {
        const next = customRosters.map((roster) =>
            roster.id === id ? { ...roster, serviceName: level } : roster,
        );
        void saveCustomRosters(next);
    };

    return {
        customRosters,
        saveCustomRosters,
        updateCustomRosterLevel,
    };
}
