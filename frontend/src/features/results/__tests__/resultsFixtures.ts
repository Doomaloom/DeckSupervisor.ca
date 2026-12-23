import type { Results } from '../../../lib/api/results/results';
import { CURRENT_CURRICULUM_VERSION } from '../../../workflows/swimming/curriculum/results/translate';
import { reportCardMap } from '../../../workflows/swimming/report-cards/reportCards';
import type { Student } from '../../../types/app';

export function courseSourceId(sessionId: string, code: string) {
    return 'session:' + sessionId + ':course:' + code;
}

// Assign fixture IDs explicitly. The application only accepts names with a matching
// class and enrolment ID from the private workspace.
export function privateRoster(course: { students: Student[]; instructor: string }, includeSecond = true) {
    const students = course.students.filter(student => !student.waitlist).slice(0, includeSecond ? 2 : 1);
    return {
        students: students.map((student, index) => ({
            ...student,
            instructor: course.instructor,
            class_id: 'class-one',
            enrolment_id: index === 0 ? 'enrollment-h' : 'enrollment-j',
        })),
    };
}

export function currentPage(all: Results, classIds: string[]): Results {
    return {
        schemaVersion: 1,
        history: [],
        records: all.records.filter(record => classIds.includes(record.classId)),
        conflicts: all.conflicts.filter(item => !item.resolved && classIds.includes(item.operation.classId)),
    };
}

export const programId = '00000000-0000-0000-0000-000000005001';

export function reportCardForms() {
    return {
        forms: [
            {
                form_version: 1,
                pdf_ref: 'swimming-report-cards-v1',
                curriculum_version: CURRENT_CURRICULUM_VERSION,
                maps: [{ level: 'Splash1', map: reportCardMap('Splash1') }],
            },
        ],
    };
}
