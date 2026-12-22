import type { ResultOperation, ResultReceipt, ResultRecord, Results } from '../../../lib/api/results/results';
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
