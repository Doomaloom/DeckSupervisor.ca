import { useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ReactReduxContext } from "react-redux";
import { useAuth } from "../../../../app/AuthContext";
import { showAppNotice } from "../../../../lib/browser/appNotice";
import { deleteCustomRoster, saveCustomRoster } from "../../../../lib/api/customRosters";
import { getCustomRosterDayKey, getCustomRostersForDay, setCustomRostersForDay } from "../../../../lib/storage/storage";
import {
    currentCustomRosterIdentityEpoch,
    invalidateCustomRosters,
    isSupersededCustomRosterRead,
    loadCustomRosters,
    selectCustomRosterGate,
} from "../../../../state/api/customRosters";
import type { RootState } from "../../../../state/types";
import type { CustomRoster, Student } from "../../../../types/app";

const NO_SUBSCRIBE = () => () => {};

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

export function useCustomRosters(
    selectedDay: string,
    students: Student[],
    sessionId?: string,
    onInstructorPdfDirty?: (instructors: string[]) => void,
) {
    const { user } = useAuth();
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
    const userId = user?.id ?? "";
    const studentsRef = useRef(students);
    studentsRef.current = students;
    const studentsKey = students.map((student) => `${student.id}\0${student.name}`).join("\u0001");
    const identityKey = hasStore
        ? `${gate?.generation ?? 0}:${userId}`
        : `${userId}`;
    const lastIdentityRef = useRef(identityKey);

    useEffect(() => {
        if (lastIdentityRef.current !== identityKey) {
            lastIdentityRef.current = identityKey;
            setCustomRosters([]);
            customRostersRef.current = [];
        }
    }, [identityKey]);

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
            // The store already points at a newer session (e.g. account switch); wait for the facade to catch up.
            setCustomRosters([]);
            customRostersRef.current = [];
            return;
        }

        let active = true;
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
        selectedDay,
        sessionId,
        studentsKey,
        userId,
    ]);

    const saveCustomRosters = async (next: CustomRoster[]) => {
        const previous = customRostersRef.current;
        setCustomRosters(next);
        customRostersRef.current = next;
        if (!selectedDay) {
            return;
        }
        const isGuestMode = !user;
        const localKey = getCustomRosterDayKey(
            selectedDay,
            sessionId,
            isGuestMode,
        );
        setCustomRostersForDay(localKey, next);
        const previousById = new Map(
            previous.map((roster) => [roster.id, roster]),
        );
        const nextById = new Map(next.map((roster) => [roster.id, roster]));
        const changedIds = new Set([
            ...previousById.keys(),
            ...nextById.keys(),
        ]);
        const dirtyInstructors = Array.from(changedIds).flatMap((id) => {
            const previousRoster = previousById.get(id);
            const nextRoster = nextById.get(id);
            if (!rosterChanged(previousRoster, nextRoster)) {
                return [];
            }
            return [
                previousRoster?.instructor ?? "",
                nextRoster?.instructor ?? "",
            ];
        }).map((name) => name.trim()).filter(Boolean);
        if (dirtyInstructors.length > 0) {
            onInstructorPdfDirty?.(Array.from(new Set(dirtyInstructors)));
        }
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
