import * as api from '../../lib/api/results/results';
import type {ExportCourse} from './adapters/deviceExport';
export type PrintFor={kind:'student';classId:string;enrollmentId:string}|{kind:'class';classId:string}|{kind:'batch';classIds:string[];label:string};
export type ClassView={course:api.ResultCourse;info?:ExportCourse;code:string;title:string;serviceName:string;instructor:string};
