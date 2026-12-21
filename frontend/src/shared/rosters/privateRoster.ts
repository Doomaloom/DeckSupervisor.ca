import { getScopedKey } from "../../lib/storage/storageScope";
import { getStoredItem, removeStoredItem, setStoredItem } from "../../lib/storage/browserStorage";
import type { Student } from '../../types/app';
import { isWorkspaceError, type RecordHandle } from '../../platform/private-workspace';

export type PrivateStudent = Student & { class_id?: string; enrolment_id?: string; match_key?: string };
type PrivateReviewItem = { classId: string; code: string; matchKey: string; reason: string; candidateNames: string[] };
type WorkspaceReader = {
    isLocked: boolean;
    listRosterHandles: (sessionId?: string) => Promise<RecordHandle[]>;
    loadRoster: <T = unknown>(handle: RecordHandle) => Promise<T>;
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
    students: PrivateStudent[];
    // Successful imports record even classes with no students. This evidence is
    // separate from print revisions, which a later handoff invalidates.
    loadedClassIds?: string[];
    printRevisions?: Record<string, string>;
    reviewItems?: PrivateReviewItem[];
    handoffId?: string;
    classes?: HandoffClassSnapshot[];
};

export function rosterClassIds(payload: V2StoredRosterPayload | null) {
    return new Set([
        ...(payload?.loadedClassIds ?? []),
        ...(payload?.students ?? []).map(student => student.class_id),
        ...(payload?.classes ?? []).map(cls => cls.class_id),
    ].filter((id): id is string => !!id));
}

export function handoffClassesToStudents(
    classes: HandoffClassSnapshot[],
    defaultDay = "",
): PrivateStudent[] {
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

// Only an opaque operation ID is stored. Interrupted multi-request imports
// leave the encrypted roster intact, but it cannot certify local readiness.
const importKey = (id: string) => getScopedKey("incomplete-import:" + id);
export function hasIncompleteRosterImport(sessionId: string) {
    return !!getStoredItem(importKey(sessionId));
}

const listeners = new Set<(sessionId: string) => void>();

export function onRosterImportChanged(listener: (sessionId: string) => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

let sequence = 0;
export function beginRosterImport(sessionId: string) {
    const key = importKey(sessionId);
    const token = Date.now() + "-" + ++sequence;
    setStoredItem(key, token);
    return {
        finish() {
            if (getStoredItem(key) !== token) throw new Error("Another import started. Reload the latest roster.");
            removeStoredItem(key);
        },
        fail() {
            if (key === importKey(sessionId) && getStoredItem(key) === token) {
                for (const listener of listeners) listener(sessionId);
            }
        },
    };
}

export async function loadRostersFromWorkspace(params: {
    sessionId: string;
    requireSessionRecord?: boolean;
    workspace: Pick<
        WorkspaceReader,
        "isLocked" | "listRosterHandles" | "loadRoster"
    >;
}): Promise<V2StoredRosterPayload | null> {
    const { sessionId, workspace } = params;
    if (workspace.isLocked || hasIncompleteRosterImport(sessionId)) {
        return null;
    }
    const handles = await workspace.listRosterHandles(sessionId);
    let latest: V2StoredRosterPayload | null = null;
    const byClass = new Map<string, V2StoredRosterPayload>();
    const open = async (handle: RecordHandle) => {
        try {
            const payload = await workspace.loadRoster<V2StoredRosterPayload>(handle);
            if (!payload || payload.sessionId !== sessionId) return null;
            const resolvedStudents = Array.isArray(payload.students)
                ? payload.students
                : Array.isArray(payload.classes)
                ? handoffClassesToStudents(payload.classes)
                : null;
            return resolvedStudents ? { ...payload, students: resolvedStudents } : null;
        } catch (error) {
            // Skip an unreadable record, but never publish a partial result after a lock.
            return isWorkspaceError(error, "locked") ? "locked" as const : null;
        }
    };
    // Verify every candidate, including earlier imports and newer handoffs.
    // Apply them in handle order so tied timestamps keep the same winner.
    for (let i = 0; i < handles.length; i += 4) {
        const batch = handles.slice(i, i + 4);
        const payloads = await Promise.all(batch.map(open));
        if (workspace.isLocked || hasIncompleteRosterImport(sessionId)) return null;
        for (const [index, payload] of payloads.entries()) {
            if (payload === "locked") return null;
            if (!payload) continue;
            const { workId } = batch[index];
            if (workId === sessionId) {
                if (!latest || (payload.updatedAt ?? 0) >= (latest.updatedAt ?? 0)) latest = payload;
            } else {
                const previous = byClass.get(workId);
                if (!previous || (payload.updatedAt ?? 0) >= (previous.updatedAt ?? 0)) byClass.set(workId, payload);
            }
        }
    }
    if (!latest && (params.requireSessionRecord || byClass.size === 0)) return null;
    const classes = [...byClass.entries()]
        .filter(([, payload]) => !latest || (payload.updatedAt ?? 0) > (latest.updatedAt ?? 0));
    const overridden = new Set(classes.map(([id]) => id));
    const loaded = rosterClassIds(latest);
    for (const id of overridden) loaded.add(id);
    return {
        ...latest,
        loadedClassIds: [...loaded],
        // Class handoffs replace the students without certifying a print revision.
        printRevisions: Object.fromEntries(Object.entries(latest?.printRevisions ?? {})
            .filter(([id]) => !overridden.has(id))),
        sessionId,
        updatedAt: Math.max(latest?.updatedAt ?? 0, ...classes.map(([, p]) => p.updatedAt ?? 0)),
        students: [
            ...(latest?.students ?? []).filter((student) => !student.class_id || !overridden.has(student.class_id)),
            ...classes.flatMap(([, p]) => p.students),
        ],
        classes: [...(latest?.classes ?? []).filter((cls) => !overridden.has(cls.class_id)), ...classes.flatMap(([, p]) => p.classes ?? [])],
    };
}
