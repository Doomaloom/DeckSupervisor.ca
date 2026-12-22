import { describe, expect, it } from 'vitest';
import { buildPrivatePackage, type PrivateExportClass } from './buildPrivatePackage';
import type { PrivateStudent } from '../../../../shared/rosters/privateRoster';
import type { ResultRegistry } from '../../../../lib/api/results/results';
const cls: PrivateExportClass = {
    id: 'class',
    code: '101',
    name: 'Swimmer 1',
    level: 'Swimmer 1',
    startTime: '09:00',
    location: 'Pool',
    instructorId: 'teacher',
    instructor: 'Pat',
};
const roster = [
    { class_id: 'class', enrolment_id: 'enrolment', name: 'Swimmer', level: 'Swimmer 1', phone: 'secret' },
] as PrivateStudent[];
const registry: ResultRegistry = {
    schemaVersion: 1,
    sessionId: 'session',
    datasetId: 'dataset',
    courses: [
        {
            classId: 'class',
            sourceId: 'course',
            instructorId: 'teacher',
            lessonDates: ['2026-09-01'],
            swimmers: [{ sourceId: 'source', enrollmentId: 'enrolment', matchKey: 'opaque' }],
        },
    ],
};
describe('private tablet package', () => {
    it('joins registered active identities without contacts', () => {
        const result = buildPrivatePackage('session', 'teacher', [cls], roster, registry);
        expect(result.courses[0].swimmers).toEqual([
            { sourceId: 'source', name: 'Swimmer', level: 'Swimmer 1' },
        ]);
        expect(JSON.stringify(result)).not.toContain('secret');
    });
    it('refuses mismatched and missing roster identities', () => {
        expect(() => buildPrivatePackage('session', 'teacher', [cls], [], registry)).toThrow(/private roster/);
        expect(() => buildPrivatePackage('other', 'teacher', [cls], roster, registry)).toThrow(/session/);
        expect(() =>
            buildPrivatePackage('session', 'teacher', [cls], [...roster, roster[0]], registry),
        ).toThrow(/private roster/);
    });
    it('requires a Results identity for every booking but ignores waitlisted swimmers', () => {
        const extra = { ...roster[0], enrolment_id: 'extra', name: 'New swimmer' };
        expect(() => buildPrivatePackage('session', 'teacher', [cls], [...roster, extra], registry)).toThrow(
            /Reconcile the active roster/,
        );

        const waitlist = { ...extra, waitlist: true };
        const result = buildPrivatePackage('session', 'teacher', [cls], [...roster, waitlist], registry);
        expect(result.courses[0].swimmers.map(swimmer => swimmer.name)).toEqual(['Swimmer']);
    });
});
