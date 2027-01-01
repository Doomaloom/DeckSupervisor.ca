import { useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { enrolmentsApi } from "../../../../lib/serverApi";
import { getStudentsForDay, setStudentsForDay } from "../../../../lib/storage/storage";
import { deriveStudentMatchKey } from "../../../../shared/csv/localRosterCsv";
import { hasIncompleteRosterImport, loadClassRosterRecord } from "../../../../shared/rosters/privateRoster";
import { useSessionGeneration } from "../../../../state/api/sessions/sessionsScope";
import { makeFamilyMember } from "../../../../shared/rosters/privateStudents";
import { type PrivateStudentActions, isPrivateLesson, withRosterWrite } from "../privateStudents";
import type { RosterGroup, RosterStudent, SessionCustomRoster } from "../types";
import { useRosterIdentity } from "./useRosterIdentity";

type Options = {
    selectedDay: string;
    sessionId?: string;
    canEdit: boolean;
    customRosters: SessionCustomRoster[];
    hasPendingLevelChange: (code: string, studentId: string) => boolean;
    setStudents: Dispatch<SetStateAction<RosterStudent[]>>;
};

type Change = { name: string; level: string } | { removeId: string };

class RosterError extends Error {}
const stale = "The roster changed. Reload it and try again.";

export function usePrivateStudents(options: Options): PrivateStudentActions {
    const { selectedDay, sessionId, canEdit, customRosters, setStudents } = options;
    const { isGuest, locked, workspace, accountId } = useRosterIdentity();
    const generation = useSessionGeneration();
    const scope = useRef(0);
    const saving = useRef(false);
    const [busy, setBusy] = useState(false);
    useLayoutEffect(() => () => { scope.current++; },
        [generation, sessionId, selectedDay, accountId, locked, canEdit, isGuest, workspace.workspace]);

    async function save(roster: RosterGroup, change: Change) {
        const epoch = scope.current;
        function checkScope() {
            if (epoch !== scope.current || !canEdit || locked ||
                (!isGuest && (!sessionId || !accountId || hasIncompleteRosterImport(sessionId)))) {
                throw new RosterError("Reopen this roster and try again.");
            }
        }
        checkScope();
        const original: RosterStudent | undefined = roster.students.find(s => !s.waitlist && !s.manual);
        const classId = original?.class_id;
        if (!original || roster.customRosterId || !isPrivateLesson(original.service_name) ||
            (isGuest ? !selectedDay : !classId) || saving.current) {
            throw new RosterError("This class cannot be edited right now.");
        }

        const write = async () => {
            checkScope();
            const record = !isGuest && sessionId && classId
                ? await loadClassRosterRecord(workspace, sessionId, classId) : undefined;
            checkScope();
            const stored: RosterStudent[] | undefined = isGuest ? getStudentsForDay(selectedDay, sessionId) : record?.payload.students;
            const inClass = (s: RosterStudent) => s.code === original.code && s.class_id === classId;
            const members = stored?.filter(inClass);
            if (!stored || !members?.some(s => s.id === original.id && !s.manual && !s.waitlist && isPrivateLesson(s.service_name))) {
                throw new RosterError(stale);
            }

            // Only send the requested change. A device may not have every
            // booking or a family addition made on a different device.
            async function bookingRevision(id: string, bookingId: string) {
                const current = await enrolmentsApi.confirmedRoster(id);
                checkScope();
                if (!current.confirmed || !Number.isInteger(current.revision) || current.revision < 1 ||
                    !current.enrolmentIds.includes(bookingId)) throw new RosterError(stale);
                return current.revision;
            }

            let apply: (students: RosterStudent[]) => RosterStudent[];
            if ("removeId" in change) {
                const student = members.find(s => s.id === change.removeId && s.manual);
                if (!student) throw new RosterError("Only manually added students can be removed.");
                if (options.hasPendingLevelChange(original.code, student.id)) {
                    throw new RosterError("Wait for level changes to save or retry failed changes before removing this student.");
                }
                const group = customRosters.find(g => g.studentIds.includes(student.id));
                if (group) throw new RosterError("Remove this student from " + group.serviceName + " in Custom Rosters first.");
                if (!isGuest && classId) {
                    const { booking_id: bookingId, enrolment_id: enrolmentId } = student;
                    if (!bookingId || !enrolmentId) throw new RosterError(stale);
                    const revision = await bookingRevision(classId, bookingId);
                    checkScope();
                    await enrolmentsApi.changeFamilyMember(classId, revision, { bookingId, enrolmentId, add: false });
                }
                apply = rows => rows.filter(s => !(inClass(s) && s.manual && s.id === student.id));
            } else {
                const { name, level } = change;
                if (!name.trim() || !level.trim()) throw new RosterError("Enter a name and teaching level.");
                if (members.some(s => s.name.replace(/"/g, "").trim().toLowerCase() === name.toLowerCase())) {
                    throw new RosterError("This student is already in the class.");
                }
                let member: RosterStudent;
                if (!isGuest && classId) {
                    const bookingId = original.enrolment_id;
                    if (!bookingId) throw new RosterError(stale);
                    const revision = await bookingRevision(classId, bookingId);
                    // Keep these aliases separate from official CSV enrolments, even for identical names.
                    const key = await deriveStudentMatchKey({ name: "manual " + bookingId + " " + name });
                    checkScope();
                    const result = await enrolmentsApi.registerStudent(classId, key);
                    const id = result.enrolments?.find(row => row.match_key === key)?.enrolment_id;
                    if (!id || members.some(s => s.enrolment_id === id)) {
                        throw new RosterError("Could not match this student to a new roster entry.");
                    }
                    checkScope();
                    const saved = await enrolmentsApi.changeFamilyMember(classId, revision, {
                        bookingId, enrolmentId: id, add: true, level,
                    });
                    if (!saved.level) throw new RosterError(stale);
                    member = { ...makeFamilyMember(original, name, saved.level, id), enrolment_id: id, match_key: key };
                } else {
                    member = makeFamilyMember(original, name, level, crypto.randomUUID());
                }
                apply = rows => [...rows, member];
            }
            checkScope();
            if (record) {
                try {
                    await workspace.updateRecord(record.handle, { ...record.payload, students: apply(stored) });
                } catch {
                    throw new RosterError("The shared roster was updated. Try again to save this device’s copy.");
                }
                checkScope();
                setStudents(apply);
            } else if (isGuest) {
                setStudentsForDay(selectedDay, apply(stored), sessionId);
            }
        };

        saving.current = true;
        setBusy(true);
        try {
            if (isGuest || !sessionId) await write();
            else await withRosterWrite(sessionId, write);
        } catch (error) {
            if (error instanceof RosterError) throw error;
            if ((error as { status?: number })?.status === 409) throw new RosterError(stale);
            throw new RosterError("Could not confirm the change. Check your connection and try again.");
        } finally {
            saving.current = false;
            setBusy(false);
        }
    }

    return {
        busy,
        add: (roster, name, level) => save(roster, { name, level }),
        remove: (roster, student) => save(roster, { removeId: student.id }),
    };
}
