import { expect, it } from 'vitest';
import type { ResultCourse, ResultRecord, Results } from '../../../lib/api/results/results';
import { attendanceRevisions, preserveAttendanceReceipts } from './attendance';

const course: ResultCourse = {
    sourceId: 'source',
    instructorId: 'teacher',
    classId: 'class',
    lessonDates: ['2026-09-04'],
    swimmers: [{ sourceId: 'student', enrollmentId: 'enrollment', matchKey: 'key' }],
};
const accepted: ResultRecord = {
    classId: course.classId,
    enrollmentId: 'enrollment',
    sessionId: 'session',
    datasetId: 'dataset',
    recordId: 'attendance:enrollment:2026-09-04',
    operationId: 'operation',
    lessonDate: '2026-09-04',
    curriculumVersion: '2026-04',
    kind: 'attendance',
    action: 'upsert',
    payload: { status: 'present' },
    revision: 2,
    baseRevision: 1,
    success: false,
    deleted: false,
    updatedAt: '',
};
const results = (...records: ResultRecord[]): Results => ({ schemaVersion: 1, records, conflicts: [], history: [] });

it('keeps the server timestamp for an equal revision and honors a later deletion', () => {
    const confirmed = { ...accepted, updatedAt: '2026-09-04T13:01:00Z' };
    const deleted = { ...confirmed, revision: 3, deleted: true, action: 'delete' as const, payload: {} };
    for (const snapshot of [results(confirmed), results(deleted)]) {
        expect(preserveAttendanceReceipts(snapshot, results(accepted), new Map(), course)).toEqual(snapshot);
    }
});

it('leaves omitted records hidden unless an active swimmer in this class received a new mark during the read', () => {
    const before = attendanceRevisions(results(accepted), course.classId);
    const empty = results();
    expect(preserveAttendanceReceipts(empty, results(accepted), before, course)).toEqual(empty);
    const other = { ...accepted, classId: 'other' };
    expect(preserveAttendanceReceipts(empty, results(other), new Map(), course)).toEqual(empty);
    const hidden = { ...course, swimmers: [] };
    expect(preserveAttendanceReceipts(empty, results(accepted), new Map(), hidden)).toEqual(empty);
    const inactive = { ...course, swimmers: [{ ...course.swimmers[0], active: false }] };
    expect(preserveAttendanceReceipts(empty, results(accepted), new Map(), inactive)).toEqual(empty);
});

it('updates the value under review without inventing a history entry for the receipt', () => {
    const original = { ...accepted, revision: 1, updatedAt: '2026-09-04T13:00:00Z' };
    const snapshot = results(original);
    snapshot.conflicts.push({ id: 'conflict', operation: original, current: original, resolved: false });
    snapshot.history.push({ recordId: original.recordId, revision: original.revision, record: original });
    const before = attendanceRevisions(snapshot, course.classId);
    const merged = preserveAttendanceReceipts(snapshot, results(accepted), before, course);
    expect(merged.records).toEqual([accepted]);
    expect(merged.conflicts[0].current).toEqual(accepted);
    expect(merged.history).toEqual(snapshot.history);
});
