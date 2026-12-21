import type { SetupSnapshot } from "../../../lib/api/sessions/setup";
import type { prepareSessionImport } from "../../../shared/csv/sessionImport";
import { isTransportFailure } from "../../../lib/http/request";
import { beginRosterImport, type V2StoredRosterPayload } from '../../../shared/rosters/privateRoster';
export { handoffClassesToStudents, loadRostersFromWorkspace } from '../../../shared/rosters/privateRoster';
export type { HandoffClassSnapshot, V2StoredRosterPayload } from '../../../shared/rosters/privateRoster';
import {
    enrolmentsApi,
    type RosterImportCommit,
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
    includeSetup = false,
) {
    prepared.check();
    const { sessionId, rosters, shared } = prepared;
    let step = shared ? "scheduling lessons" : "checking access to assigned classes";
    const marker = beginRosterImport(sessionId);
    try {
        const { classes: serverClasses, revision: sessionRevision, repairLessons } = await prepared.apply();
        prepared.check();
        if (shared) step = "registering swimmers and saving print updates";
        const saved = await registerRostersInWorkspace({
            sessionId, sessionRevision, rosters, serverClasses, repairLessons, instructorOnly: !shared, includeSetup,
            // The file picker may have been rendered before unlock. putRoster
            // checks the live workspace and our operation token guards relocks.
            workspace: { putRoster: workspace.putRoster, prepareRosterKeys: workspace.prepareRosterKeys, isLocked: false },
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
    workspace: Pick<PrivateWorkspaceContextValue, "putRoster" | "prepareRosterKeys" | "isLocked">;
    sessionRevision: number;
    repairLessons?: boolean;
    instructorOnly?: boolean;
    includeSetup?: boolean;
    onStep?: (step: string) => void;
    shouldContinue?: () => boolean;
}): Promise<{
    students: V2RosterStudent[];
    reviewItems: EnrolmentReviewBannerItem[];
    handle: RecordHandle | null;
    setup?: SetupSnapshot;
}> {
    const {
        sessionId,
        rosters,
        serverClasses,
        workspace,
        instructorOnly = false,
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

    const loadedClassIds = new Set<string>();
    const inputs = await mapClasses(rosters, assertCurrent, async roster => {
        const cls = classByCode.get(normalizeEventId(roster.code));
        if (!cls || loadedClassIds.has(cls.id)) throw new Error("Check the classes assigned to you before importing.");
        loadedClassIds.add(cls.id);
        const [keys, hash] = await Promise.all([
            Promise.all(roster.students.map(student => deriveStudentMatchKey({ name: student.name, phone: student.phone }))),
            instructorOnly ? undefined : computeClassRosterHash(roster.students),
        ]);
        const counts = new Map<string, number>();
        for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
        if (!instructorOnly && keys.some((key, index) => !roster.students[index].waitlist && counts.get(key)! > 1)) {
            throw new Error("Some booked swimmers need identity review before their results roster can be updated.");
        }
        return { roster, cls, keys, counts, hash };
    });

    // The server already knows the IDs and current revisions as soon as it
    // resolves these keys. Send booked positions and print hashes up front so
    // it can confirm the rosters without a second round trip carrying the IDs.
    let commit: RosterImportCommit | undefined;
    if (!instructorOnly) {
        const booked = inputs.map(({ roster }) =>
            roster.students.flatMap((student, i) => student.waitlist ? [] : [i]));
        commit = {
            booked_indices: booked,
            repair_lessons: params.repairLessons ?? false,
            empty_hash: await computeEmptyRosterHash(),
            baselines: inputs.map(({ cls, hash, keys }, index) => {
                if (!hash) throw new Error("Missing class roster hash.");
                const registered = booked[index].length;
                return {
                    class_id: cls.id, hash_version: 1, roster_hash: hash,
                    class_details: sanitizePrintClassDetails({
                        code: cls.code, level: cls.level,
                        start_time: normalizeTimeHHMM(cls.start_time),
                        end_time: normalizeTimeHHMM(cls.end_time),
                        registered, waitlist: keys.length - registered,
                    }),
                };
            }),
        };
    }
    assertCurrent();
    const resolved = await enrolmentsApi.resolveBatch(sessionId,
        inputs.map(({ cls, keys }) => ({ class_id: cls.id, match_keys: keys })), instructorOnly, params.sessionRevision, commit, params.includeSetup);
    assertCurrent();
    const byClass = new Map(resolved.classes.map(row => [row.class_id, row]));
    if (byClass.size !== inputs.length || resolved.classes.length !== inputs.length) throw new Error("Incomplete registration response.");

    const rows = inputs.map(({ roster, cls, keys, counts }) => {
        const row = byClass.get(cls.id);
        if (!row || !Array.isArray(row.enrolment_ids) || row.enrolment_ids.length !== keys.length) {
            throw new Error("Incomplete registration response.");
        }
        const review = new Map<string, EnrolmentReviewBannerItem>();
        const booked: string[] = [];
        const students: V2RosterStudent[] = roster.students.map((student, index) => {
            const matchKey = keys[index];
            const duplicate = counts.get(matchKey)! > 1;
            const enrolmentId = duplicate ? undefined : row.enrolment_ids[index] ?? undefined;
            if (!enrolmentId) {
                if (!instructorOnly && !student.waitlist) {
                    throw new Error("Some booked swimmers need identity review before their results roster can be updated.");
                }
                const item = review.get(matchKey) ?? {
                    classId: cls.id, code: roster.code, matchKey,
                    reason: duplicate ? "duplicate_key" : "unmatched", candidateNames: [] as string[],
                };
                item.candidateNames.push(student.name);
                review.set(matchKey, item);
            } else if (!student.waitlist) {
                booked.push(enrolmentId);
            }
            return {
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
                class_id: cls.id,
                enrolment_id: enrolmentId,
                match_key: matchKey,
            };
        });
        if (!instructorOnly && (row.revision === null || !Number.isInteger(row.revision) || row.revision < 0 ||
            new Set(booked).size !== booked.length)) throw new Error("Invalid class registration.");
        return { id: cls.id, students, reviewItems: [...review.values()] };
    });

    const printRevisions = resolved.revisions;
    if (!instructorOnly && !printRevisions) throw new Error("Missing print revisions.");

    assertCurrent();
    const students = rows.flatMap(row => row.students);
    const reviewItems = rows.flatMap(row => row.reviewItems);
    let handle: RecordHandle | null = null;
    params.onStep?.("saving the private workspace");
    if (instructorOnly) {
        if (rows.length > 1 && workspace.prepareRosterKeys) {
            await workspace.prepareRosterKeys(sessionId, rows.map(row => row.id));
            assertCurrent();
        }
        const handles = await mapClasses(rows, assertCurrent, async ({ id, students, reviewItems }) => {
            registerWorkspaceClass(sessionId, id);
            return workspace.putRoster(id, {
                sessionId, updatedAt: Date.now(), students, reviewItems,
            } satisfies V2StoredRosterPayload);
        });
        handle = handles[handles.length - 1] ?? null;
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

    const setup = params.includeSetup && !instructorOnly && handle ? resolved.setup : undefined;
    return { students, reviewItems, handle, setup: setup?.detail?.session?.id === sessionId &&
        setup.detail.session.revision === params.sessionRevision && setup.detail.access?.mode === "responsible" &&
        !setup.detail.session.archived_at && setup.progress ? setup : undefined };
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
