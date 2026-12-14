import curriculum from '../../workflows/swimming/curriculum/results/curriculum.json';
import {NEXT_LEVEL} from '../../workflows/swimming/curriculum/progression/levelProgression';
import type {ResultOperation,ResultRecord} from '../../lib/resultsApi';
import type {FixContext} from './oddities';

/**
 * Completion overrides: one `outcome` record per enrollment (recordId `outcome:<enrollmentId>`) in which an instructor or supervisor
 * passes the level although some skills are not complete (`pass`) and/or recommends a next level (`nextLevel`, a curriculum level id).
 * `hideResult` leaves the result, the next level and the highlights off that swimmer's completed attendance sheet (report cards ignore it).
 * They change only the level result and the recommendation, never a skill box. Clearing all deletes the record (a tombstone).
 * The server never sends them to tablets (backend/supabase_results_outcomes.sql).
 */
export type Outcome={pass?:boolean;nextLevel?:string;hideResult?:boolean};
export const outcomeRecordId=(enrollmentId:string)=>`outcome:${enrollmentId}`;

/** Curriculum levels in course order, the ones the server accepts as `nextLevel` (result_curriculum levels). */
const curriculumLevelIds=new Set(Object.keys(curriculum.skills as Record<string,string>).map(id=>id.split(':')[0]));
export const outcomeLevels=Object.keys(NEXT_LEVEL).filter(id=>curriculumLevelIds.has(id)).concat([...curriculumLevelIds].filter(id=>!(id in NEXT_LEVEL)));
const names:Record<string,string>={LittleSplash:'Little Splash',ParentandTot:'Parent and Tot',TeenAdult:'Adult/Teen',Splash:'Splash'};
/** A level as printed on the cards: Splash 2A, Little Splash 3, Parent and Tot 1, Adult/Teen 2, Splash Fitness, Bronze Star. */
export function levelName(id:string){
 if(id==='SplashFitness')return 'Splash Fitness';if(id==='BronzeStar')return 'Bronze Star';
 const m=/^(LittleSplash|ParentandTot|TeenAdult|Splash)(\w+)$/.exec(id);return m?`${names[m[1]]} ${m[2]}`:id;
}

/** The swimmer's saved override (deleted or missing records give none). */
export function outcomeOf(records:ResultRecord[],enrollmentId:string):Outcome{
 const r=records.find(x=>x.kind==='outcome'&&x.recordId===outcomeRecordId(enrollmentId));
 if(!r||r.deleted)return {};
 return {...(r.payload.pass===true?{pass:true}:{}),...(r.payload.nextLevel?{nextLevel:r.payload.nextLevel}:{}),...(r.payload.hideResult===true?{hideResult:true}:{})};
}
export const sameOutcome=(a:Outcome,b:Outcome)=>!!a.pass===!!b.pass&&(a.nextLevel??'')===(b.nextLevel??'')&&!!a.hideResult===!!b.hideResult;
export const hasOutcome=(o:Outcome)=>!!o.pass||!!o.nextLevel||!!o.hideResult;
/** Complete from the skills, or passed by the instructor. */
export const levelPassed=(completeFromSkills:boolean,outcome?:Outcome)=>completeFromSkills||!!outcome?.pass;
/** The recommended level: the override when there is one, otherwise the next level when complete (or passed) and the same level when not. */
export function recommendedLevel(levelId:string,completeFromSkills:boolean,outcome?:Outcome){
 return outcome?.nextLevel||(levelPassed(completeFromSkills,outcome)?NEXT_LEVEL[levelId]??levelId:levelId);
}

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
