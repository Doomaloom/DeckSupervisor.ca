import type { prepareSessionImport } from "../../../shared/csv/sessionImport";
import { isTransportFailure } from "../../../lib/http/request";
import { beginRosterImport, type V2StoredRosterPayload } from '../../../shared/rosters/privateRoster';
export { handoffClassesToStudents, loadRostersFromWorkspace } from '../../../shared/rosters/privateRoster';
export type { HandoffClassSnapshot, V2StoredRosterPayload } from '../../../shared/rosters/privateRoster';
import {
    enrolmentsApi,
    resultRosterApi,
    printUpdatesV2Api,
    type PrintBaselineClassV2,
    sanitizePrintClassDetails,
} from "../../../lib/serverApi";
import { registerWorkspaceClass, type PrivateWorkspaceContextValue } from "../../../app/providers/PrivateWorkspaceContext";
import type { RecordHandle } from "../../../platform/private-workspace";
import {
    computeClassRosterHash,
    computeEmptyRosterHash,
    deriveStudentMatchKey,
    normalizeEventId,
    validateRosterReplacement,
} from "../../../shared/csv/csvUtils";
import type { ClassRoster, Student } from "../../../types/app";
import type { EnrolmentReviewBannerItem, V2RosterStudent } from "./types";

const MAX_ENROLMENT_BATCH = 200;
const MAX_CONCURRENT_CLASSES = 4;

// Keep CSV order and drain outstanding requests before reporting a failed import.
async function mapClasses<T, R>(
    classes: T[],
    assertCurrent: () => void,
    processClass: (item: T, check: () => void) => Promise<R>,
): Promise<R[]> {
    const results: R[] = [];
    let next = 0;
    let failure: { error: unknown } | undefined;
    const check = () => {
        if (failure) throw failure.error;
        assertCurrent();
    };
    async function worker() {
        try {
            while (!failure && next < classes.length) {
                check();
                const index = next++;
                results[index] = await processClass(classes[index], check);
            }
        } catch (error) {
            failure ??= { error };
        }
    }
    await Promise.all(Array.from({ length: Math.min(classes.length, MAX_CONCURRENT_CLASSES) }, worker));
    if (failure) throw failure.error;
    return results;
}

export type V2ServerClassMeta = {
    id: string;
    code: string;
    level?: string;
    start_time?: string;
    end_time?: string;
    pool_id?: string | null;
    session_instructor_id?: string;
};

export function isValidCustomRosterLabel(label: string): boolean {
    const trimmed = label.trim();
    if (!trimmed || trimmed.length > 60) {
        return false;
    }
    return /[A-Za-z0-9]/.test(trimmed);
}

function normalizeTimeHHMM(value: string | undefined): string | undefined {
    if (!value) return undefined;
    const match = /^([01][0-9]|2[0-3]):[0-5][0-9]/.exec(value.trim());
    return match ? match[0] : undefined;
}

export async function commitCsvImport(
    prepared: Awaited<ReturnType<typeof prepareSessionImport>>,
    workspace: PrivateWorkspaceContextValue,
) {
    prepared.check();
    const { sessionId, rosters, shared } = prepared;
    let step = shared ? "scheduling lessons" : "checking access to assigned classes";
    const marker = beginRosterImport(sessionId);
    try {
        const serverClasses = await prepared.apply();
        prepared.check();
        if (shared) step = "registering swimmers";
        const saved = await registerRostersInWorkspace({
            sessionId, rosters, serverClasses, instructorOnly: !shared, requireConfirmed: true,
            // The file picker may have been rendered before unlock. putRoster
            // checks the live workspace and our operation token guards relocks.
            workspace: { putRoster: workspace.putRoster, isLocked: false },
            shouldContinue: () => { prepared.check(); return true; },
            onStep: value => { step = value; },
        });
        prepared.check();
        marker.finish();
        return saved;
    } catch (error) {
        marker.fail();
        const conflict = (error as { status?: number })?.status === 409 ? "The roster changed during import. " : "";
        const reason = shared
            ? "Some schedule or registration changes may already be saved."
            : "Only currently assigned or covered classes can be loaded. The shared roster is unchanged.";
        const next = shared && isTransportFailure(error)
            ? " Reconnect and check the session and roster on Home before uploading again."
            : " Check access and upload the latest complete CSV again to finish.";
        throw new Error(conflict + "Import stopped while " + step + ". " + reason + next);
    }
}

export async function registerRostersInWorkspace(params: {
    sessionId: string;
    rosters: ClassRoster[];
    serverClasses: V2ServerClassMeta[];
    workspace: Pick<PrivateWorkspaceContextValue, "putRoster" | "isLocked">;
    syncPrintHashes?: boolean;
    instructorOnly?: boolean;
    onStep?: (step: string) => void;
    requireConfirmed?: boolean;
    shouldContinue?: () => boolean;
}): Promise<{
    students: V2RosterStudent[];
    reviewItems: EnrolmentReviewBannerItem[];
    handle: RecordHandle | null;
}> {
    const {
        sessionId,
        rosters,
        serverClasses,
        workspace,
        instructorOnly = false,
        syncPrintHashes = !instructorOnly,
        shouldContinue = () => true,
    } = params;

    const assertCurrent = () => { if (!shouldContinue()) throw new Error("Roster import was cancelled because the workspace changed."); };
    assertCurrent();
    validateRosterReplacement(rosters);
    const classByCode = new Map<string, V2ServerClassMeta>();
    for (const cls of serverClasses) {
        const norm = normalizeEventId(cls.code);
        if (norm) classByCode.set(norm, cls);
    }

    if (instructorOnly && (syncPrintHashes || rosters.some(r => !classByCode.has(normalizeEventId(r.code))))) {
        throw new Error("Check the classes assigned to you before importing.");
    }
    const loadedClassIds = new Set<string>();
    const rows = await mapClasses(rosters, assertCurrent, async (roster, check) => {
        const students: V2RosterStudent[] = [];
        const reviewItems: EnrolmentReviewBannerItem[] = [];
        let baseline: PrintBaselineClassV2 | undefined;
        let registration: { classId: string; revision: number; enrolmentIds: string[] } | undefined;
        const normCode = normalizeEventId(roster.code);
        const serverClass = classByCode.get(normCode);
        if (serverClass) loadedClassIds.add(serverClass.id);
        const resultRoster = serverClass && !instructorOnly ? await resultRosterApi.get(serverClass.id) : null;
        const keyedStudents = await Promise.all(
            roster.students.map(async (student, index) => {
                const matchKey = await deriveStudentMatchKey({
                    name: student.name,
                    phone: student.phone,
                });
                return { student, index, matchKey };
            }),
        );

        const enrolmentByKey = new Map<string, string>();
        const duplicateCounts = new Map<string, number>();
        for (const item of keyedStudents) {
            duplicateCounts.set(
                item.matchKey,
                (duplicateCounts.get(item.matchKey) ?? 0) + 1,
            );
        }

        if (serverClass && keyedStudents.length > 0) {
            const keys = keyedStudents.map((item) => item.matchKey);
            for (let i = 0; i < keys.length; i += MAX_ENROLMENT_BATCH) {
                const chunk = keys.slice(i, i + MAX_ENROLMENT_BATCH);
                check();
                const registered = instructorOnly
                    ? await enrolmentsApi.match(serverClass.id, chunk)
                    : await enrolmentsApi.register(serverClass.id, chunk);
                for (const row of registered.enrolments ?? []) {
                    if (row.enrolment_id) {
                        enrolmentByKey.set(row.match_key, row.enrolment_id);
                    }
                }
                const seenReviewKeys = new Set<string>();
                for (const rev of registered.review ?? []) {
                    if (seenReviewKeys.has(rev.match_key)) {
                        continue;
                    }
                    seenReviewKeys.add(rev.match_key);
                    const candidateNames = keyedStudents
                        .filter((item) => item.matchKey === rev.match_key)
                        .map((item) => item.student.name);
                    reviewItems.push({
                        classId: serverClass.id,
                        code: roster.code,
                        matchKey: rev.match_key,
                        reason: rev.reason || "duplicate_key",
                        candidateNames,
                    });
                }
            }
        }

        for (const { student, index, matchKey } of keyedStudents) {
            const isDup = (duplicateCounts.get(matchKey) ?? 0) > 1;
            const enrolmentId = isDup ? undefined : enrolmentByKey.get(matchKey);
            students.push({
                id: enrolmentId ?? `${roster.code}-${index}-${matchKey.slice(0, 12)}`,
                service_name: roster.serviceName,
                code: roster.code,
                day: roster.day,
                time: roster.time,
                location: roster.location,
                schedule: roster.schedule,
                name: student.name,
                phone: student.phone,
                age: student.age,
                instructor: student.instructor || roster.instructor,
                level: student.level || roster.serviceName,
                registered_level: student.level || roster.serviceName,
                waitlist: Boolean(student.waitlist),
                class_id: serverClass?.id,
                enrolment_id: enrolmentId,
                match_key: matchKey,
            });
        }

        if (serverClass && resultRoster) {
            const booked = keyedStudents.filter(item => !item.student.waitlist);
            const ids = booked.map(item => (duplicateCounts.get(item.matchKey) ?? 0) === 1 ? enrolmentByKey.get(item.matchKey) : undefined);
            if (ids.every((id): id is string => !!id)) {
                registration = { classId: serverClass.id, revision: resultRoster.revision, enrolmentIds: ids };
            }
        }
        if (serverClass && syncPrintHashes) {
            const rosterHash = await computeClassRosterHash(roster.students);
            const registeredCount = roster.students.filter((s) => !s.waitlist).length;
            const waitlistCount = roster.students.filter((s) => Boolean(s.waitlist)).length;
            baseline = {
                class_id: serverClass.id,
                hash_version: 1,
                roster_hash: rosterHash,
                class_details: sanitizePrintClassDetails({
                    code: serverClass.code,
                    level: serverClass.level,
                    start_time: normalizeTimeHHMM(serverClass.start_time),
                    end_time: normalizeTimeHHMM(serverClass.end_time),
                    registered: registeredCount,
                    waitlist: waitlistCount,
                }),
            };
        }
        return { students, reviewItems, registration, baseline };
    });

    assertCurrent();
    const confirmed = rows.flatMap(row => row.registration ?? []);
    if (params.requireConfirmed && !instructorOnly && confirmed.length !== rosters.length) {
        throw new Error("Some booked swimmers need identity review before their results roster can be updated.");
    }
    if (confirmed.length) params.onStep?.("saving class registrations");
    await mapClasses(confirmed, assertCurrent, roster =>
        resultRosterApi.replace(roster.classId, roster.revision, roster.enrolmentIds));
    const baselineClasses = rows.flatMap(row => row.baseline ?? []);
    assertCurrent();
    let printRevisions: Record<string, string> | undefined;
    if (syncPrintHashes && baselineClasses.length > 0) {
        const emptyHash = await computeEmptyRosterHash();
        assertCurrent();
        params.onStep?.("saving print updates");
        printRevisions = (await printUpdatesV2Api.syncHashes(sessionId, baselineClasses, emptyHash))?.revisions;
    }

    assertCurrent();
    const students = rows.flatMap(row => row.students);
    const reviewItems = rows.flatMap(row => row.reviewItems);
    let handle: RecordHandle | null = null;
    params.onStep?.("saving the private workspace");
    if (instructorOnly) {
        for (const roster of rosters) {
            assertCurrent();
            const id = classByCode.get(normalizeEventId(roster.code))!.id;
            registerWorkspaceClass(sessionId, id);
            handle = await workspace.putRoster(id, {
                sessionId,
                updatedAt: Date.now(),
                students: students.filter(student => student.class_id === id),
                reviewItems: reviewItems.filter(review => review.classId === id),
            } satisfies V2StoredRosterPayload);
        }
    } else if (!workspace.isLocked) {
        handle = await workspace.putRoster(sessionId, {
            sessionId,
            updatedAt: Date.now(),
            printRevisions,
            loadedClassIds: [...loadedClassIds],
            students,
            reviewItems,
        } satisfies V2StoredRosterPayload);
    }

    return { students, reviewItems, handle };
}

export function applyV2LevelEditsToStudents(
    students: V2RosterStudent[],
    classEdits: Array<{ class_id: string; level: string }>,
    enrolmentEdits: Array<{ class_id: string; enrolment_id: string; level: string }>,
): Student[] {
    if (students.length === 0) return students;
    const classLevelById = new Map<string, string>();
    for (const edit of classEdits) {
        if (edit.class_id && edit.level) {
            classLevelById.set(edit.class_id, edit.level);
        }
    }
    const studentLevelByKey = new Map<string, string>();
    for (const edit of enrolmentEdits) {
        if (edit.class_id && edit.enrolment_id && edit.level) {
            studentLevelByKey.set(`${edit.class_id}:${edit.enrolment_id}`, edit.level);
        }
    }
    let changed = false;
    const next = students.map((student) => {
        const classId = student.class_id;
        const enrolmentId = student.enrolment_id;
        const classLevel = classId ? classLevelById.get(classId) : undefined;
        const enrolmentLevel =
            classId && enrolmentId
                ? studentLevelByKey.get(`${classId}:${enrolmentId}`)
                : undefined;
        const registeredLevel = student.registered_level || student.level || student.service_name;
        const resolvedLevel = enrolmentLevel ?? classLevel ?? registeredLevel;
        if (
            student.level === resolvedLevel &&
            student.class_level === classLevel &&
            student.registered_level === registeredLevel
        ) {
            return student;
        }
        changed = true;
        return {
            ...student,
            level: resolvedLevel,
            registered_level: registeredLevel,
            class_level: classLevel,
        };
    });
    return changed ? next : students;
}
