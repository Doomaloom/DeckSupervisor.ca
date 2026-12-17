import type * as api from '../../../lib/api/results/results';
import type {AttendancePrintItem,CompletedPrintOptions} from '../../../workflows/swimming/print/attendance/types';
import {findCurriculumLevel} from '../../../workflows/swimming/curriculum/planning/lessonSkills';
import type {LocalIdentity} from '../identity/identity';
import {CURRENT_CURRICULUM_VERSION,PREVIOUS_CURRICULUM_VERSION,successfulByCurrentSkill,columnSuccesses} from '../../../workflows/swimming/curriculum/results/translate';
import {COMPLETED_PRINT_CURRICULUM_VERSION} from '../../../workflows/swimming/print/attendance/completedAttendance';
import {reportCardMap,reportCardMarks,type ReportCardMap,type ReportCardPrint} from '../../../workflows/swimming/report-cards/reportCards';
import {hasOutcome,outcomeOf} from '../assessment/outcomes';

type CompletedSwimmer={enrollmentId:string;local?:LocalIdentity};
export type CompletedClassInput={instructor?:string;course:api.ResultCourse;swimmers:CompletedSwimmer[];data:api.Results};

/** Builds one class's completed sheets, or throws the reason it cannot print yet. Swimmers arrive in blank-sheet order. */
export function buildCompletedClass({course,swimmers,data,instructor}:CompletedClassInput,options?:CompletedPrintOptions):AttendancePrintItem[]{
 assertClassPrintable({course,swimmers,data});
 const accepted=data.records.filter(r=>r.classId===course.classId&&!r.deleted);
 if(!accepted.some(r=>r.curriculumVersion===CURRENT_CURRICULUM_VERSION||r.curriculumVersion===PREVIOUS_CURRICULUM_VERSION))throw new Error('Completed printing needs submitted results from the current or previous curriculum version.');
 // Private and mixed classes split into the sheet of each swimmer's own level.
 const groups=new Map<string,CompletedSwimmer[]>();
 for(const s of swimmers){const level=findCurriculumLevel(s.local!.level);if(!level)throw new Error(`Choose a supported curriculum level for ${s.local!.name}.`);groups.set(level.id,[...(groups.get(level.id)??[]),s]);}
 return [...groups].map(([template,group])=>{const info=group[0].local!.course;
  // The roster's own class time and location, as the Print page's blank sheet prints them; a class package has only the start time.
  const csv=info.students.find(s=>s.time);
  return {template,roster:{code:info.code,level:template,serviceName:info.name,time:csv?.time??info.startTime,instructor:info.instructor||instructor||'',location:csv?.location??info.location,schedule:course.lessonDates.join(', '),completed:{curriculumVersion:COMPLETED_PRINT_CURRICULUM_VERSION,lessonDates:course.lessonDates,...(options?{options}:{})},
  students:group.map(s=>{const attendance:Record<string,'present'|'absent'|'unmarked'>={},mine=accepted.filter(r=>r.enrollmentId===s.enrollmentId);
   for(const r of mine)if(r.kind==='attendance'&&r.payload.status)attendance[r.lessonDate]=r.payload.status;
   // Old and new results count together per current skill; the sheet's own columns are the previous skills.
   const currentAttempts=successfulByCurrentSkill(mine),outcome=outcomeOf(mine,s.enrollmentId);
   return {name:s.local!.name,enrollmentId:s.enrollmentId,results:{attendance,successfulAttempts:columnSuccesses(currentAttempts),currentAttempts,...(hasOutcome(outcome)?{outcome}:{})}};})}};});
}

/** A swimmer left out of a report card print: how the list names them, why, and the plain sentence used when nobody at all could be printed. */
type SkippedSwimmer={name:string;reason:string;error:string};
/** `swimmers` (report cards only) lists, per class that still printed, the swimmers who were left out of it. */
export type PrintBatch<T>={items:T[];printed:string[];skipped:{label:string;reason:string}[];swimmers?:{label:string;skipped:SkippedSwimmer[]}[]};
/** Prints every class that is ready and reports the rest instead of failing the whole batch. */
export function buildBatch<I extends {label:string},T>(classes:I[],build:(c:I)=>T[]|{items:T[];skippedSwimmers:SkippedSwimmer[]}):PrintBatch<T>{
 const batch:PrintBatch<T>={items:[],printed:[],skipped:[]};
 for(const c of classes){try{const out=build(c),items=Array.isArray(out)?out:out.items;batch.items.push(...items);batch.printed.push(c.label);if(!Array.isArray(out)&&out.skippedSwimmers.length)(batch.swimmers??=[]).push({label:c.label,skipped:out.skippedSwimmers});}catch(e){batch.skipped.push({label:c.label,reason:e instanceof Error?e.message:String(e)});}}
 return batch;
}
export const buildCompletedBatch=(classes:(CompletedClassInput&{label:string})[],options?:CompletedPrintOptions)=>buildBatch(classes,c=>buildCompletedClass(c,options));

/** Unresolved conflicts of the class block every kind of printing. */
const assertNoConflicts=({course,data}:Pick<CompletedClassInput,'course'|'data'>)=>{if(data.conflicts.some(c=>!c.resolved&&c.operation.classId===course.classId))throw new Error('Resolve this class’s conflicts before printing.');};
/** Checks shared by completed sheets and report cards: no open conflicts, and every swimmer named. */
function assertClassPrintable({course,swimmers,data}:CompletedClassInput){
 assertNoConflicts({course,data});
 if(!swimmers.length||swimmers.some(s=>!s.local))throw new Error('Load and reconcile every student name before printing.');
}

type ReportCardClass={items:ReportCardPrint[];skippedSwimmers:SkippedSwimmer[]};
/**
 * One filled report card per swimmer who has a resolvable name and a level with a card scan, on the card of the swimmer's own level.
 * Other swimmers (unresolved, unsupported level such as Private, no scan) are skipped and listed; unresolved conflicts still refuse the
 * class, and a class where nobody can be printed throws the reason (the swimmer's own sentence when there is just one).
 */
export function buildReportCards(input:CompletedClassInput&{session:string;curriculumVersion:string;mapForLevel?:(level:string)=>ReportCardMap|undefined}):ReportCardClass{
 assertNoConflicts(input);
 const {course,swimmers,data,session,curriculumVersion}=input,date=[...course.lessonDates].sort().at(-1)??'',items:ReportCardPrint[]=[],skippedSwimmers:SkippedSwimmer[]=[];
 if(!swimmers.length)throw new Error('There are no swimmers to print report cards for.');
 for(const s of swimmers){
  const local=s.local;
  if(!local){skippedSwimmers.push({name:`Unresolved student (${s.enrollmentId.slice(0,8)})`,reason:'name not resolved yet',error:'Load and reconcile every student name before printing.'});continue;}
  const level=findCurriculumLevel(local.level);
  if(!level){skippedSwimmers.push({name:local.name,reason:`“${local.level}” is not a supported curriculum level`,error:`Choose a supported curriculum level for ${local.name}.`});continue;}
  const map=(input.mapForLevel??reportCardMap)(level.id);
  if(!map){skippedSwimmers.push({name:local.name,reason:`no report card scan for ${level.id} yet`,error:`There is no report card scan for ${local.name}’s level (${level.id}) yet.`});continue;}
  const records=data.records.filter(r=>r.enrollmentId===s.enrollmentId&&r.classId===course.classId);
  const outcome=outcomeOf(records,s.enrollmentId);
  items.push({map,participant:local.name,instructor:local.course.instructor||input.instructor||'',date,session,marks:reportCardMarks(records,level.id,curriculumVersion),...(hasOutcome(outcome)?{outcome}:{})});
 }
 if(!items.length)throw new Error(skippedSwimmers.length===1?skippedSwimmers[0].error:`No report cards can be printed: ${skippedSwimmers.map(s=>`${s.name} (${s.reason})`).join('; ')}.`);
 return {items,skippedSwimmers};
}
/** The cards alone (see buildReportCards for who is skipped). */
export const buildReportCardClass=(input:CompletedClassInput&{session:string;curriculumVersion:string}):ReportCardPrint[]=>buildReportCards(input).items;
