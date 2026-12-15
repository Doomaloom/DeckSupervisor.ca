import {
    enrolmentsApi,
    printUpdatesV2Api,
    type PrintBaselineClassV2,
    sanitizePrintClassDetails,
} from "../../../lib/serverApi";
import type { PrivateWorkspaceContextValue } from "../../../app/PrivateWorkspaceContext";
import type { RecordHandle } from "../../../platform/private-workspace";
import {
    computeClassRosterHash,
    computeEmptyRosterHash,
    deriveStudentMatchKey,
    normalizeEventId,
} from "../../../shared/csv/csvUtils";
import type { ClassRoster, Student } from "../../../types/app";
import type { EnrolmentReviewBannerItem, V2RosterStudent } from "./types";

const MAX_ENROLMENT_BATCH = 200;

export type V2ServerClassMeta = {
    id: string;
    code: string;
    level?: string;
    start_time?: string;
    end_time?: string;
    pool_id?: string | null;
    session_instructor_id?: string;
};

export type HandoffClassSnapshot = {
    class_id: string;
    code: string;
    level: string;
    time?: string;
    day?: string;
    students: Array<{
        enrolment_id?: string;
        name: string;
        level: string;
        waitlist?: boolean;
    }>;
};

export type V2StoredRosterPayload = {
    sessionId: string;
    updatedAt: number;
    students: V2RosterStudent[];
    reviewItems?: EnrolmentReviewBannerItem[];
    handoffId?: string;
    classes?: HandoffClassSnapshot[];
};

export function handoffClassesToStudents(
    classes: HandoffClassSnapshot[],
    defaultDay = "",
): V2RosterStudent[] {
    return classes.flatMap((cls) =>
        cls.students.map((student, index) => ({
            id: student.enrolment_id ?? `${cls.code}-${index}`,
            service_name: cls.level,
            code: cls.code,
            day: cls.day ?? defaultDay,
            time: cls.time ?? "",
            location: "",
            schedule: cls.day ?? defaultDay,
            name: student.name,
            phone: "",
            instructor: "",
            level: student.level || cls.level,
            registered_level: student.level || cls.level,
            waitlist: Boolean(student.waitlist),
            class_id: cls.class_id,
            enrolment_id: student.enrolment_id,
        }))
    );
}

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

export async function registerRostersInWorkspace(params: {
    sessionId: string;
    rosters: ClassRoster[];
    serverClasses: V2ServerClassMeta[];
    workspace: Pick<PrivateWorkspaceContextValue, "putRoster" | "isLocked">;
    syncPrintHashes?: boolean;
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
        syncPrintHashes = true,
        shouldContinue = () => true,
    } = params;

    const assertCurrent = () => { if (!shouldContinue()) throw new Error("Roster import was cancelled because the workspace changed."); };
    assertCurrent();
    const classByCode = new Map<string, V2ServerClassMeta>();
    for (const cls of serverClasses) {
        const norm = normalizeEventId(cls.code);
        if (norm) classByCode.set(norm, cls);
    }

    const students: V2RosterStudent[] = [];
    const reviewItems: EnrolmentReviewBannerItem[] = [];
    const baselineClasses: PrintBaselineClassV2[] = [];

    for (const roster of rosters) {
        const normCode = normalizeEventId(roster.code);
        const serverClass = classByCode.get(normCode);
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
                assertCurrent();
                const registered = await enrolmentsApi.register(serverClass.id, chunk);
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

        if (serverClass && syncPrintHashes) {
            const rosterHash = await computeClassRosterHash(roster.students);
            const registeredCount = roster.students.filter((s) => !s.waitlist).length;
            const waitlistCount = roster.students.filter((s) => Boolean(s.waitlist)).length;
            baselineClasses.push({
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
            });
        }
    }

    assertCurrent();
    if (syncPrintHashes && baselineClasses.length > 0) {
        const emptyHash = await computeEmptyRosterHash();
        assertCurrent();
        await printUpdatesV2Api.syncHashes(sessionId, baselineClasses, emptyHash);
    }

    assertCurrent();
    let handle: RecordHandle | null = null;
    if (!workspace.isLocked) {
        handle = await workspace.putRoster(sessionId, {
            sessionId,
            updatedAt: Date.now(),
            students,
            reviewItems,
        } satisfies V2StoredRosterPayload);
    }

    return { students, reviewItems, handle };
}

export async function loadRostersFromWorkspace(params: {
    sessionId: string;
    workspace: Pick<
        PrivateWorkspaceContextValue,
        "isLocked" | "listRosterHandles" | "loadRoster"
    >;
}): Promise<V2StoredRosterPayload | null> {
    const { sessionId, workspace } = params;
    if (workspace.isLocked) {
        return null;
    }
    const handles = await workspace.listRosterHandles();
    let latest: V2StoredRosterPayload | null = null;
    const byClass = new Map<string, V2StoredRosterPayload>();
    for (const handle of handles) {
        try {
            const payload = await workspace.loadRoster<V2StoredRosterPayload>(handle);
            if (!payload || payload.sessionId !== sessionId) continue;
            const resolvedStudents = Array.isArray(payload.students)
                ? payload.students
                : Array.isArray(payload.classes)
                ? handoffClassesToStudents(payload.classes)
                : null;
            if (!resolvedStudents) continue;
            const normalized = { ...payload, students: resolvedStudents };
            if (handle.workId === sessionId) {
                if (!latest || (payload.updatedAt ?? 0) >= (latest.updatedAt ?? 0)) latest = normalized;
            } else {
                const previous = byClass.get(handle.workId);
                if (!previous || (payload.updatedAt ?? 0) >= (previous.updatedAt ?? 0)) byClass.set(handle.workId, normalized);
            }
        } catch {
            // Revoked or unrelated class records are not readable.
        }
    }
    if (!latest && byClass.size === 0) return null;
    const classes = [...byClass.entries()]
        .filter(([, payload]) => !latest || (payload.updatedAt ?? 0) > (latest.updatedAt ?? 0));
    const overridden = new Set(classes.map(([id]) => id));
    return {
        ...latest,
        sessionId,
        updatedAt: Math.max(latest?.updatedAt ?? 0, ...classes.map(([, p]) => p.updatedAt ?? 0)),
        students: [
            ...(latest?.students ?? []).filter((student) => !student.class_id || !overridden.has(student.class_id)),
            ...classes.flatMap(([, p]) => p.students),
        ],
        classes: [...(latest?.classes ?? []).filter((cls) => !overridden.has(cls.class_id)), ...classes.flatMap(([, p]) => p.classes ?? [])],
    };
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
