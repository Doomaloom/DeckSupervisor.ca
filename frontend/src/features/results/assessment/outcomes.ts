import curriculum from '../../../workflows/swimming/curriculum/results/curriculum.json';
import {NEXT_LEVEL} from '../../../workflows/swimming/curriculum/progression/levelProgression';
import type {ResultOperation,ResultRecord} from '../../../lib/api/results/results';
import type {FixContext} from './oddities';
import {levelName,levelPassed,recommendedLevel,type Outcome} from '../../../workflows/swimming/curriculum/progression/outcome';

/** Compatibility re-exports: these moved to the curriculum module (report cards import them from there). */
export {levelName,levelPassed,recommendedLevel,type Outcome};

const outcomeRecordId=(enrollmentId:string)=>`outcome:${enrollmentId}`;

/** Curriculum levels in course order, the ones the server accepts as `nextLevel` (result_curriculum levels). */
const curriculumLevelIds=new Set(Object.keys(curriculum.skills as Record<string,string>).map(id=>id.split(':')[0]));
// Checking whether Skills is available must not build all criteria for every
// swimmer each time the page renders. Only the open skill editor needs them.
export const hasCurriculumSkills=(levelId:string)=>curriculumLevelIds.has(levelId);
export const outcomeLevels=Object.keys(NEXT_LEVEL).filter(id=>curriculumLevelIds.has(id)).concat([...curriculumLevelIds].filter(id=>!(id in NEXT_LEVEL)));
/** The swimmer's saved override (deleted or missing records give none). */
export function outcomeOf(records:ResultRecord[],enrollmentId:string):Outcome{
 const r=records.find(x=>x.kind==='outcome'&&x.recordId===outcomeRecordId(enrollmentId));
 if(!r||r.deleted)return {};
 return {...(r.payload.pass===true?{pass:true}:{}),...(r.payload.nextLevel?{nextLevel:r.payload.nextLevel}:{}),...(r.payload.hideResult===true?{hideResult:true}:{})};
}
export const sameOutcome=(a:Outcome,b:Outcome)=>!!a.pass===!!b.pass&&(a.nextLevel??'')===(b.nextLevel??'')&&!!a.hideResult===!!b.hideResult;
export const hasOutcome=(o:Outcome)=>!!o.pass||!!o.nextLevel||!!o.hideResult;
/**
 * The one operation that makes the saved override equal `desired`, or null when nothing changes. An existing record keeps its
 * lesson date (the server refuses a change); a new one uses the class's first lesson date.
 */
export function planOutcome(records:ResultRecord[],{classId,enrollmentId,desired,context}:{classId:string;enrollmentId:string;desired:Outcome;context:FixContext}):ResultOperation|null{
 const recordId=outcomeRecordId(enrollmentId),existing=records.find(r=>r.recordId===recordId&&r.kind==='outcome');
 if(sameOutcome(outcomeOf(records,enrollmentId),desired))return null;
 const lessonDate=existing?.lessonDate??[...context.lessonDates].sort()[0];
 if(!lessonDate)return null;
 const payload={...(desired.pass?{pass:true as const}:{}),...(desired.nextLevel?{nextLevel:desired.nextLevel}:{}),...(desired.hideResult?{hideResult:true as const}:{})};
 return {operationId:context.newId(),sessionId:context.sessionId,datasetId:context.datasetId,classId,enrollmentId,recordId,kind:'outcome',action:hasOutcome(desired)?'upsert':'delete',baseRevision:existing?.revision??0,lessonDate,curriculumVersion:context.curriculumVersion,payload:hasOutcome(desired)?payload:{}};
}
/** Plain words for a saved override (record lists, conflicts, the class card). */
export function describeOutcome(o:Outcome){
 return [o.pass?'Passed by the instructor':'',o.nextLevel?`Recommended next level: ${levelName(o.nextLevel)}`:'',o.hideResult?'Result left off the attendance sheet':''].filter(Boolean).join(' · ');
}
