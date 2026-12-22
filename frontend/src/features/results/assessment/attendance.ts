import type {
    ResultCourse,
    ResultOperation,
    ResultReceipt,
    ResultRecord,
    Results,
} from '../../../lib/api/results/results';
import type { AttendanceStatus, AttendanceTapResult } from '../components/AttendanceDays';

export function attendanceRecordId(enrollmentId: string, date: string) {
    return `attendance:${enrollmentId}:${date}`;
}

export function attendanceStatus(record?: ResultRecord): AttendanceStatus {
    if (!record || record.deleted) return 'unmarked';
    return record.payload.status ?? 'unmarked';
}

/** A receipt lets the totals and next tap use the confirmed revision immediately. */
export function applyAttendanceReceipt(
    results: Results,
    operation: ResultOperation,
    receipt: ResultReceipt,
    existing?: ResultRecord,
): Results {
    const { recordId } = operation;
    const revision = receipt.revision || operation.baseRevision + 1;
    if (results.records.some(record => record.recordId === recordId && record.revision >= revision)) {
        return results;
    }

    const saved: ResultRecord = {
        ...operation,
        revision,
        deleted: false,
        success: existing?.success ?? false,
        // The receipt omits the server timestamp. Opening progress will fetch history.
        updatedAt: '',
    };
    return {
        ...results,
        records: [...results.records.filter(record => record.recordId !== recordId), saved],
        conflicts: results.conflicts.map(conflict =>
            conflict.operation.recordId === recordId ? { ...conflict, current: saved } : conflict,
        ),
    };
}

export function attendanceRevisions(results: Results | null, classId: string) {
    const revisions = new Map<string, number>();
    for (const record of results?.records ?? []) {
        if (record.classId === classId && record.kind === 'attendance') {
            revisions.set(record.recordId, record.revision);
        }
    }
    return revisions;
}

/** A review on one day can finish reading the class after another day was saved. */
export function preserveAttendanceReceipts(
    snapshot: Results,
    current: Results,
    atStart: ReadonlyMap<string, number>,
    course: ResultCourse,
): Results {
    // applyAttendanceReceipt leaves updatedAt blank until a server read supplies it.
    // Only taps accepted during this read may survive an omission from the snapshot.
    const saved = new Map<string, ResultRecord>();
    for (const record of current.records) {
        if (
            record.classId === course.classId &&
            record.kind === 'attendance' &&
            record.updatedAt === '' &&
            !record.deleted &&
            record.revision > (atStart.get(record.recordId) ?? 0) &&
            course.swimmers.some(s => s.enrollmentId === record.enrollmentId && s.active !== false)
        ) {
            saved.set(record.recordId, record);
        }
    }
    if (!saved.size) return snapshot;

    // The server supplies the timestamp for an equal revision and may already have a later deletion.
    for (const record of snapshot.records) {
        const receipt = saved.get(record.recordId);
        if (receipt && record.revision >= receipt.revision) saved.delete(record.recordId);
    }
    if (!saved.size) return snapshot;

    return {
        ...snapshot,
        records: [...snapshot.records.filter(record => !saved.has(record.recordId)), ...saved.values()],
        conflicts: snapshot.conflicts.map(conflict => {
            const accepted = saved.get(conflict.operation.recordId);
            return accepted ? { ...conflict, current: accepted } : conflict;
        }),
    };
}

type Tap = { resolve: (result: AttendanceTapResult) => void; reject: (error: unknown) => void };
type PendingTaps = { latest: AttendanceStatus; taps: Tap[] };
type SaveAttendance = (status: AttendanceStatus) => Promise<AttendanceTapResult>;

/**
 * Each swimmer and day has its own queue. While a save is in flight, combine
 * subsequent taps into one request using the latest choice. The next save
 * reads the revision produced by its predecessor.
 */
export class AttendanceQueue {
    private readonly pending = new Map<string, PendingTaps>();

    enqueue(recordId: string, status: AttendanceStatus, save: SaveAttendance) {
        return new Promise<AttendanceTapResult>((resolve, reject) => {
            const waiting = this.pending.get(recordId);
            if (waiting) {
                waiting.latest = status;
                waiting.taps.push({ resolve, reject });
                return;
            }

            const entry = { latest: status, taps: [{ resolve, reject }] };
            this.pending.set(recordId, entry);
            void this.drain(recordId, entry, save);
        });
    }

    private async drain(recordId: string, entry: PendingTaps, save: SaveAttendance) {
        while (entry.taps.length) {
            const { latest, taps } = entry;
            entry.taps = [];
            try {
                const result = await save(latest);
                taps.forEach(tap => tap.resolve(result));
            } catch (error) {
                taps.forEach(tap => tap.reject(error));
            }
        }
        this.pending.delete(recordId);
    }
}
