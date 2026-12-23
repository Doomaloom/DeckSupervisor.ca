import * as api from '../../lib/api/results/results';
import type { CourseInfo } from './identity/identity';
export type PrintFor =
    | { kind: 'student'; classId: string; enrollmentId: string }
    | { kind: 'class'; classId: string }
    | { kind: 'batch'; classIds: string[]; label: string };
export type ClassView = {
    course: api.ResultCourse;
    info?: CourseInfo;
    code: string;
    title: string;
    serviceName: string;
    instructor: string;
};
