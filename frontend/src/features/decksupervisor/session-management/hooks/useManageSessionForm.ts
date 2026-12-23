import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { getCsvImportDatasetForSession } from "../../../../lib/storage/csvImportDatasetStorage";
import { getExtractedClassesForSession } from "../../../../lib/storage/extractedClassesStorage";
import {
    clearCurrentSessionId, getCurrentSessionId, loadSessions, saveSessions, type StoredSessionEntry,
} from "../../../../lib/storage/sessionStorage";
import {
    getScheduleForDay, getStudentsForDay, setInstructorCoursesForDay, setInstructorsForDay,
    setScheduleForDay, setStudentsForDay,
} from "../../../../lib/storage/storage";
import { getStorageScope } from "../../../../lib/storage/storageScope";
import { type CsvReconcileTarget, deriveCsvDataForSession } from "../../../../shared/rosters/csvImportReconcile";
import { getYearFromDate, resolveSessionYear } from "../../../../shared/session/sessionLabels";
import {
    getEffectiveSourceLocations, normalizeSessionLocationKey, normalizeSessionLocations,
} from "../../../../shared/session/sourceLocations";
import { inferSingleSessionWindowFromClasses } from "../sessionTimeInference";
import { findDuplicateInstructorName } from "../utils/duplicateInstructorName";
import { reconcileGuestInstructorRoster } from "../utils/guestInstructorRoster";
import { guestSessionDraft, type GuestSessionDraft, resolveGuestSessionDraft } from "../utils/guestSessionDraft";
import { buildSessionIdentityCriteria } from "../utils/sessionIdentity";
import { getRemovedCodeDependencyMessage, refreshImportedSessionDataForSession } from "../utils/manageSessionRosterSync";
import { useSessionAutosave } from "./useSessionAutosave";

type GuestInstructor = { id: string; name: string };

type EditorProps = {
    session: StoredSessionEntry;
    scope: {
        refreshScope: () => void;
        selectSessionAndSyncDay: (id: string, day: string) => void;
    };
};

function isCurrentGuestSession(id: string) {
    return getStorageScope() === "guest" && getCurrentSessionId() === id;
}

function checkLocationRemoval(session: StoredSessionEntry, next: CsvReconcileTarget) {
    const dataset = getCsvImportDatasetForSession(session.id);
    if (!dataset) return "";
    const sourceLocations = guestSessionDraft(session).sourceLocations;
    const remaining = new Set(next.sourceLocations.map(normalizeSessionLocationKey));
    if (sourceLocations.every((location) => remaining.has(normalizeSessionLocationKey(location)))) return "";

    // A course can occur at several locations. Block removal only if the new selection
    // actually loses a course that the schedule or a custom roster still uses.
    const previous = deriveCsvDataForSession({ ...session, sourceLocations }, dataset);
    const after = new Set(deriveCsvDataForSession(next, dataset).courseCodes);
    const removed = previous.courseCodes.filter((code) => !after.has(code));
    return getRemovedCodeDependencyMessage(next.sessionDay, removed);
}

function saveGuestAssignments(
    session: StoredSessionEntry,
    day: string,
    previous: GuestInstructor[],
    instructors: GuestInstructor[],
) {
    const oldSchedule = getScheduleForDay(session.sessionDay);
    if (!oldSchedule) return;
    // A renamed instructor keeps their classes by row ID. Mirror the result into the
    // day-based schedule and the session-specific student lists used for printing.
    const schedule = reconcileGuestInstructorRoster(oldSchedule, previous, instructors);
    const assignments = schedule.codes.map((codes, index) => ({
        name: schedule.instructors[index] ?? "",
        codes: codes.split(",").filter(Boolean),
    }));
    const namesByCode = new Map(
        assignments.flatMap((row) => row.codes.map((code) => [code, row.name] as const)),
    );
    setScheduleForDay(day, schedule);
    setInstructorCoursesForDay(day, { instructors: assignments });
    setInstructorsForDay(day, { names: assignments.map((row) => row.name), codes: schedule.codes });
    setStudentsForDay(
        day,
        getStudentsForDay(session.sessionDay, session.id).map((student) => ({
            ...student,
            instructor: namesByCode.get(student.code) ?? student.instructor,
        })),
        session.id,
    );
}

function hasOverlap(sessionId: string, draft: GuestSessionDraft) {
    const year = resolveSessionYear(draft.sessionYear, draft.startDate, draft.endDate);
    const locations = normalizeSessionLocations(
        draft.sourceLocations.length ? draft.sourceLocations : [draft.location],
    ).map(normalizeSessionLocationKey);
    if (!draft.sessionDay || !draft.sessionSeason || !year || !draft.sessionStartTime24 ||
        !draft.sessionEndTime24 || !locations.length) return false;

    return loadSessions().some((other) => {
        if (other.id === sessionId || other.sessionDay !== draft.sessionDay ||
            other.sessionSeason?.trim().toLowerCase() !== draft.sessionSeason.trim().toLowerCase() ||
            (other.sessionYear ?? getYearFromDate(other.startDate)) !== year ||
            other.sessionStartTime24 !== draft.sessionStartTime24 ||
            other.sessionEndTime24 !== draft.sessionEndTime24) return false;
        const otherLocations = getEffectiveSourceLocations({
            location: other.location,
            source_locations: other.sourceLocations,
        });
        return otherLocations.some((name) => locations.includes(normalizeSessionLocationKey(name)));
    });
}

export function useManageSessionForm({ session, scope }: EditorProps) {
    const navigate = useNavigate();
    const [draft, setDraft] = useState(() => guestSessionDraft(session));
    const [instructors, setInstructors] = useState<GuestInstructor[]>(() =>
        session.instructors.map(({ name, id }) => ({ id: id ?? crypto.randomUUID(), name })),
    );
    const persistedInstructors = useRef(instructors);
    const [message, setMessage] = useState("");
    const [error, setError] = useState("");
    const [deleting, setDeleting] = useState(false);
    const inferred = useRef(false);
    const { refreshScope, selectSessionAndSyncDay } = scope;

    useEffect(() => {
        if (inferred.current || session.sessionStartTime24 || session.sessionEndTime24 ||
            !isCurrentGuestSession(session.id)) return;
        const classes = getExtractedClassesForSession(session.id);
        if (!classes.length) return;
        const window = inferSingleSessionWindowFromClasses(classes, buildSessionIdentityCriteria({
            sessionDay: session.sessionDay,
            sessionSeason: session.sessionSeason,
            sessionYear: session.sessionYear,
            locations: guestSessionDraft(session).sourceLocations,
        }));
        if (!window) return;
        inferred.current = true;
        const { sessionStartTime24, sessionEndTime24 } = window;
        setDraft((current) => ({ ...current, sessionStartTime24, sessionEndTime24 }));
        saveSessions(loadSessions().map((row) =>
            row.id === session.id ? { ...row, sessionStartTime24, sessionEndTime24 } : row
        ));
        refreshScope();
        setMessage("Session times autofilled from stored roster data.");
    }, [session, refreshScope]);

    function setInstructorCount(count: number) {
        if (!Number.isSafeInteger(count) || count < 0) return false;
        const removed = instructors.slice(count);
        if (removed.some((row) => row.name.trim()) && !window.confirm(
            `Remove ${removed.length} instructor row(s)? Their scheduled classes will stay in unnamed columns.`,
        )) return false;
        setInstructors((current) =>
            count <= current.length ? current.slice(0, count) : [
                ...current,
                ...Array.from({ length: count - current.length }, () => ({ id: crypto.randomUUID(), name: "" })),
            ]
        );
        return true;
    }

    function updateInstructor(index: number, name: string) {
        setInstructors((current) => current.map((row, i) => i === index ? { ...row, name } : row));
    }

    async function saveChanges() {
        if (!isCurrentGuestSession(session.id)) return false;
        const resolved = resolveGuestSessionDraft(draft);
        if (!resolved.fields) {
            setError(resolved.error);
            return false;
        }
        const duplicate = findDuplicateInstructorName(instructors);
        if (duplicate) {
            setError(`Two instructors are named "${duplicate}". Give each instructor a different name before saving.`);
            return false;
        }
        const next = resolved.fields;
        const dependency = checkLocationRemoval(session, next);
        if (dependency) {
            setError(dependency);
            return false;
        }
        saveGuestAssignments(session, next.sessionDay, persistedInstructors.current, instructors);
        saveSessions(loadSessions().map((row) =>
            row.id === session.id ? { ...row, ...next, instructors } : row
        ));
        persistedInstructors.current = instructors;
        refreshImportedSessionDataForSession(session.id, next);
        refreshScope();
        selectSessionAndSyncDay(session.id, next.sessionDay);
        setError("");
        setMessage("Session updated.");
        return true;
    }

    const autosave = useSessionAutosave({
        sessionId: session.id,
        enabled: !deleting,
        snapshot: JSON.stringify({ draft, instructors }),
        save: saveChanges,
    });

    function handleUpdateSession(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        void autosave.flush();
    }

    function handleDeleteSession() {
        if (!isCurrentGuestSession(session.id)) return;
        if (!window.confirm("Delete this session? This action cannot be undone.")) return;
        setDeleting(true);
        saveSessions(loadSessions().filter((row) => row.id !== session.id));
        clearCurrentSessionId();
        refreshScope();
        navigate("/");
    }

    const sourceLocationOptions = useMemo(() => {
        const dataset = getCsvImportDatasetForSession(session.id);
        if (!dataset) return [];
        const selected = new Set(draft.sourceLocations.map(normalizeSessionLocationKey));
        const available = Object.values(dataset.classesBySession ?? {}).flat()
            .map((entry) => entry.location.trim())
            .filter((name) => name && !selected.has(normalizeSessionLocationKey(name)));
        return [...new Set(available)].sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" }));
    }, [session.id, draft.sourceLocations]);

    return {
        draft,
        setDraft,
        sourceLocationOptions,
        instructors,
        setInstructorCount,
        updateInstructor,
        isSaving: autosave.saving || deleting,
        saveStatus: autosave.status,
        message,
        error,
        showOverlapWarning: hasOverlap(session.id, draft),
        handleUpdateSession,
        handleDeleteSession,
    };
}
