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
        manual?: boolean;
        booking_id?: string;
        name: string;
        level: string;
        waitlist?: boolean;
    }>;
};

export type StoredRosterPayload = {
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

export function rosterClassIds(payload: StoredRosterPayload | null) {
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
            registered_level: student.manual ? cls.level : student.level || cls.level,
            ...(student.manual ? { manual: true, booking_id: student.booking_id } : {}),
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
        // An interrupted import cannot certify readiness. Its linked family
        // members can still be reconciled against a successful replacement.
        async previousMembers(workspace: WorkspaceReader) {
            const previous = await readSessionRosters({ sessionId, workspace }, token);
            return previous?.students.filter(student => student.manual) ?? [];
        },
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

const ROSTERS_PER_READ = 4;

async function readRoster(workspace: WorkspaceReader, sessionId: string, handle: RecordHandle) {
    try {
        const payload = await workspace.loadRoster<StoredRosterPayload>(handle);
        if (!payload || payload.sessionId !== sessionId) return null;
        if (Array.isArray(payload.students)) return { ...payload };
        if (Array.isArray(payload.classes)) {
            return { ...payload, students: handoffClassesToStudents(payload.classes) };
        }
        return null;
    } catch (error) {
        // A single revoked record can be skipped. A lock invalidates the entire read.
        return isWorkspaceError(error, "locked") ? "locked" as const : null;
    }
}

async function latestRosterRecords(workspace: WorkspaceReader, sessionId: string, classId?: string, importToken: string | null = null) {
    const canRead = () => !workspace.isLocked && getStoredItem(importKey(sessionId)) === importToken;
    if (!canRead()) return null;

    const handles = (await workspace.listRosterHandles(sessionId)).filter(handle =>
        !classId || handle.workId === sessionId || handle.workId === classId);
    const latestById = new Map<string, { handle: RecordHandle; payload: StoredRosterPayload }>();
    for (let start = 0; start < handles.length; start += ROSTERS_PER_READ) {
        const batch = handles.slice(start, start + ROSTERS_PER_READ);
        const payloads = await Promise.all(batch.map(handle => readRoster(workspace, sessionId, handle)));
        if (!canRead()) return null;

        // For versions of the same record, a timestamp tie goes to the last
        // handle listed, regardless of which read finished first.
        for (const [index, payload] of payloads.entries()) {
            if (payload === "locked") return null;
            if (!payload) continue;
            const { workId } = batch[index];
            const previous = latestById.get(workId);
            if (!previous || (payload.updatedAt ?? 0) >= (previous.payload.updatedAt ?? 0)) {
                latestById.set(workId, { handle: batch[index], payload });
            }
        }
    }

    return latestById;
}

// Edit the record that supplied this class. Preserve its timestamp so an
// unrelated handoff cannot be superseded by a change to the session roster.
export async function loadClassRosterRecord(workspace: WorkspaceReader, sessionId: string, classId: string) {
    const records = await latestRosterRecords(workspace, sessionId, classId);
    const session = records?.get(sessionId);
    const handoff = records?.get(classId);
    return handoff && (!session || handoff.payload.updatedAt > session.payload.updatedAt) ? handoff : session;
}

type ReadSessionOptions = {
    sessionId: string;
    requireSessionRecord?: boolean;
    workspace: WorkspaceReader;
};

export function loadRostersFromWorkspace(params: ReadSessionOptions) {
    return readSessionRosters(params);
}

async function readSessionRosters(params: ReadSessionOptions, importToken?: string): Promise<StoredRosterPayload | null> {
    const { sessionId, workspace, requireSessionRecord } = params;
    const records = await latestRosterRecords(workspace, sessionId, undefined, importToken);
    if (!records) return null;
    const latestById = new Map([...records].map(([id, record]) => [id, record.payload]));

    // A supervisor import is keyed by session. Individual handoffs and
    // instructor imports are keyed by class and cannot prove a full import.
    const session = latestById.get(sessionId) ?? null;
    if (!session && (requireSessionRecord || !latestById.size)) return null;
    latestById.delete(sessionId);
    return mergeClassRosters(sessionId, session, latestById);
}

function mergeClassRosters(
    sessionId: string,
    session: StoredRosterPayload | null,
    byClass: Map<string, StoredRosterPayload>,
): StoredRosterPayload {
    // A class can replace part of a full import only if it is strictly newer.
    // An empty class still replaces its old students and invalidates its print revision.
    const newer = [...byClass].filter(([, roster]) =>
        !session || (roster.updatedAt ?? 0) > (session.updatedAt ?? 0));
    const overridden = new Set(newer.map(([id]) => id));
    const loaded = rosterClassIds(session);
    for (const id of overridden) loaded.add(id);

    const printRevisions = Object.entries(session?.printRevisions ?? {})
        .filter(([id]) => !overridden.has(id));
    const students = (session?.students ?? []).filter(student =>
        !student.class_id || !overridden.has(student.class_id));
    const classes = (session?.classes ?? []).filter(row => !overridden.has(row.class_id));
    return {
        ...session,
        loadedClassIds: [...loaded],
        printRevisions: Object.fromEntries(printRevisions),
        sessionId,
        updatedAt: Math.max(session?.updatedAt ?? 0, ...newer.map(([, roster]) => roster.updatedAt ?? 0)),
        students: [...students, ...newer.flatMap(([, roster]) => roster.students)],
        classes: [...classes, ...newer.flatMap(([, roster]) => roster.classes ?? [])],
    };
}
