import { useEffect, useMemo, useRef, useState } from "react";
import { useRosterIdentity } from "./useRosterIdentity";
import { rosterEditsApi, type RosterEdits, type SwimmingSessionDetail } from "../../../../lib/serverApi";
import { useSessionGeneration } from "../../../../state/api/sessions/sessionsScope";
import { getInstructorsForDay, getStudentsForDay, onStudentsUpdated } from "../../../../lib/storage/storage";
import { normalizeEventId } from "../../../../shared/csv/csvUtils";
import type { Student } from "../../../../types/app";
import type { EnrolmentReviewBannerItem, RosterStudent } from "../types";
import { buildRosterGroups } from "../utils";
import { applyLevelEditsToStudents, loadRostersFromWorkspace, type ServerClassMeta } from "../rosterSync";

// A user may edit a level while the saved levels are loading. Compare
// with the values at request time before applying the response to each row.
function protectLocalLevelEdits(students: Student[]) {
    const levelKey = (student: Student) => `${student.level}\u0000${student.class_level ?? ""}`;
    const atStart = new Map(students.map((student) => [student.id, levelKey(student)]));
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
    sessionId: string | undefined,
    selectedDetail: SwimmingSessionDetail | null,
) {
    const { accountId, isGuest: guest, workspace, locked } = useRosterIdentity();
    const generation = useSessionGeneration();
    const [storedStudents, setStudents] = useState<RosterStudent[]>([]);
    const [reviewItems, setReviewItems] = useState<EnrolmentReviewBannerItem[]>([]);
    const [prepared, setPrepared] = useState<{ detail: SwimmingSessionDetail; failed?: boolean }>();
    const appliedEditsKey = useRef("");
    const usedEdits = useRef(new WeakSet<RosterEdits>());
    const openedWithStudents = useRef(false);
    // Scope the ready marker to this activation. An account switch can keep
    // the same session ID, including when switching into the guest workspace.
    const guestDay = guest ? selectedDay : null;
    const loadScope = useMemo(
        () => ({ sessionId, accountId, generation, guestDay, locked }),
        [sessionId, accountId, generation, guestDay, locked, workspace.state],
    );
    const [loadedScope, setLoadedScope] = useState<typeof loadScope | null>();
    // The page owns the session request. Bare details still need the edits list.
    const verifiedDetail =
        accountId && !locked && sessionId && selectedDetail?.session.id === sessionId ? selectedDetail : null;
    const metadataSessionId = verifiedDetail?.session.id ?? null;
    const sessionAccess = verifiedDetail?.access ?? null;
    const opening = !!selectedDetail && selectedDetail !== prepared?.detail;
    const openingFailed = !!selectedDetail && (loadedScope === null || (!opening && !!prepared?.failed));
    const coveringSupervisor =
        selectedDetail?.access.mode === "covering" && !!selectedDetail.access.supervisorWindowEnd;
    const waitingForDetail = !guest && (!verifiedDetail || loadedScope !== loadScope);
    const openingEdits = selectedDetail?.edits;

    // Guest CSVs are scoped to the local session and day. Signed-in users
    // can only load names from the unlocked private workspace.
    useEffect(() => {
        if (!guest || locked) return;
        const loadGuestStudents = () => setStudents(getStudentsForDay(selectedDay, sessionId));
        loadGuestStudents();
        setLoadedScope(loadScope);
        return onStudentsUpdated((day) => {
            if (day === selectedDay) loadGuestStudents();
        });
    }, [guest, locked, selectedDay, sessionId, loadScope]);

    // Clear the previous names immediately on session changes and workspace locks.
    useEffect(() => {
        if (guest && !locked) {
            setReviewItems([]);
            return;
        }
        openedWithStudents.current = false;
        setLoadedScope(undefined);
        setPrepared(undefined);
        setStudents([]);
        setReviewItems([]);
        if (locked || !sessionId || !accountId) return;
        let active = true;
        void loadRostersFromWorkspace({ sessionId, workspace })
            .then((payload) => {
                if (!active) return;
                // An initially empty workspace can receive a newer CSV or
                // handoff later. Its levels must not come from the old page.
                openedWithStudents.current = !!payload?.students.length;
                setStudents(payload?.students ?? []);
                setReviewItems(payload?.reviewItems ?? []);
                setLoadedScope(loadScope);
            })
            .catch(() => {
                if (active) {
                    setStudents([]);
                    setReviewItems([]);
                    setLoadedScope(null);
                }
            });
        return () => {
            active = false;
        };
    }, [loadScope, sessionId, accountId, guest, locked, workspace.listRosterHandles, workspace.loadRoster]);

    const metadata = useMemo(() => {
        const instructors = (verifiedDetail?.instructors ?? []).map(({ id, display_name }) => ({
            id,
            display_name,
        }));
        const classes: ServerClassMeta[] = (verifiedDetail?.classes ?? [])
            .filter(
                (cls) =>
                    cls.active !== false &&
                    !!cls.id &&
                    (!cls.session_id || cls.session_id === sessionId) &&
                    (!coveringSupervisor || cls.supervisor_covered === true),
            )
            .map((cls) => ({ ...cls, id: cls.id! }));
        return {
            instructors,
            classes,
            names: new Map(instructors.map((i) => [i.id, i.display_name.trim()])),
            byId: new Map(classes.map((cls) => [cls.id, cls])),
            byCode: new Map(classes.map((cls) => [normalizeEventId(cls.code), cls])),
        };
    }, [verifiedDetail, sessionId, coveringSupervisor]);
    const { instructors: sessionInstructors, classes: serverClasses } = metadata;
    // Resolve assignments before applying enrolment edits. A local record can
    // outlive a class. A subsequent authorized CSV can also add new classes.
    const restrictClasses = opening || coveringSupervisor;
    const students = useMemo(() => {
        if (!verifiedDetail || !storedStudents.length) return storedStudents;
        const { byId, byCode, names } = metadata;
        let changed = false;
        const resolved: RosterStudent[] = [];
        for (const student of storedStudents) {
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
        if (students !== storedStudents)
            setStudents((current) => (current === storedStudents ? students : current));
    }, [students, storedStudents]);
    useEffect(() => {
        if (restrictClasses && !waitingForDetail) {
            setReviewItems((items) =>
                items.length ? items.filter((item) => metadata.byId.has(item.classId)) : items,
            );
        }
    }, [restrictClasses, waitingForDetail, metadata]);

    const studentsRef = useRef(students);
    studentsRef.current = students;
    // Reimporting the same bookings can replace saved working levels with
    // raw CSV values even when every swimmer ID, including additions, survives.
    const [importVersion, setImportVersion] = useState(0);
    const replaceImportedStudents = (rows: RosterStudent[]) => {
        setStudents(rows);
        setImportVersion(version => version + 1);
    };
    const rosterKey = useMemo(() => students.length
        ? importVersion + ":" + students.map(student => student.id).join("|") : "", [students, importVersion]);
    useEffect(() => {
        appliedEditsKey.current = "";
    }, [generation, guest, accountId]);

    // Apply server edits by class and enrolment ID, independently of a swimmer’s name.
    useEffect(() => {
        if (!sessionId || !accountId || rosterKey === "" || waitingForDetail || locked) {
            if (locked && openingEdits) usedEdits.current.add(openingEdits);
            appliedEditsKey.current = "";
            if (selectedDetail && !waitingForDetail && !locked && !rosterKey)
                setPrepared({ detail: selectedDetail });
            return;
        }
        let active = true;
        const keepNewerChanges = protectLocalLevelEdits(studentsRef.current);

        const applyEnrolmentEdits = async () => {
            try {
                // The opening response describes only the roster present
                // at entry. A later import or unlock needs fresh edits.
                const useOpeningEdits =
                    openingEdits && openedWithStudents.current && !usedEdits.current.has(openingEdits);
                const loaded = useOpeningEdits ? openingEdits : await rosterEditsApi.list(sessionId);
                if (!active) return;
                if (openingEdits) usedEdits.current.add(openingEdits);
                const classEdits = loaded.classes ?? [];
                const enrolmentEdits = loaded.enrolments ?? [];
                const editsKey = JSON.stringify({
                    generation,
                    sessionId,
                    rosterKey,
                    classEdits,
                    enrolmentEdits,
                });
                if (selectedDetail) setPrepared({ detail: selectedDetail });
                if (editsKey === appliedEditsKey.current) return;
                appliedEditsKey.current = editsKey;
                setStudents((current) => {
                    const updated = applyLevelEditsToStudents(current, classEdits, enrolmentEdits);
                    return keepNewerChanges(current, updated);
                });
            } catch {
                // A later refresh may leave verified edits on screen. Never
                // publish the raw CSV if the initial edits read failed.
                if (active && selectedDetail)
                    setPrepared((last) =>
                        last?.detail === selectedDetail ? last : { detail: selectedDetail, failed: true },
                    );
            }
        };
        void applyEnrolmentEdits();
        return () => {
            active = false;
        };
    }, [
        generation,
        accountId,
        locked,
        openingEdits,
        rosterKey,
        selectedDay,
        selectedDetail,
        sessionId,
        waitingForDetail,
    ]);

    // The local read may complete first. Keep names and review details hidden
    // until the parent has verified access to this specific session.
    const verified = loadedScope === loadScope && !waitingForDetail && !opening && !locked && !openingFailed;
    const rosters = useMemo(() => (verified ? buildRosterGroups(students) : []), [students, verified]);
    const instructorOptions = useMemo(() => {
        const names = guest
            ? (getInstructorsForDay(selectedDay)?.names ?? [])
            : sessionInstructors.map((instructor) => instructor.display_name);
        return Array.from(new Set(names.map((name) => name.trim()).filter(Boolean)));
    }, [guest, selectedDay, sessionInstructors]);

    return {
        verified,
        openingFailed,
        students: verified ? students : [],
        setStudents,
        replaceImportedStudents,
        rosters,
        instructorOptions,
        reviewItems: verified ? reviewItems : [],
        setReviewItems,
        serverClasses: metadataSessionId === sessionId ? serverClasses : [],
        metadataSessionId,
        sessionInstructors: metadataSessionId === sessionId ? sessionInstructors : [],
        sessionAccess: metadataSessionId === sessionId ? sessionAccess : null,
    };
}
