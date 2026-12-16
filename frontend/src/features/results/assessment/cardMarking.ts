import curriculum from '../../../workflows/swimming/curriculum/results/curriculum.json';
import {levelSkills,reportCardMarks} from '../../../workflows/swimming/report-cards/reportCards';
import type {ResultOperation,ResultRecord} from '../../../lib/api/results/results';
import {TIMED_SKILLS,attemptSucceeds,distanceCriterion,planCriteriaChanges,timeMetCriterion,type FixContext} from './oddities';
import type {ResultPayload} from '../../../lib/api/results/results';

/**
 * Temporary: marking report cards from the website (no tablet). Every piece of UI for it sits behind this one switch;
 * removing the feature later means deleting this module, the popup and the wiring. The data it writes is ordinary attempts.
 */
export const WEB_MARKING_ENABLED=true;

const criteriaText=curriculum.criteria as Record<string,string>,skillNames=curriculum.skills as Record<string,string>;
const skillCriterionIds=(skillId:string)=>Object.keys(criteriaText).filter(id=>id.startsWith(`${skillId}:`));
const skillOf=(criterionId:string)=>criterionId.split(':').slice(0,2).join(':');

/** The level's skills in card order, each with its criterion ids in card order. */
export const levelCriteria=(levelId:string):{skillId:string;criteria:string[]}[]=>levelSkills(levelId).map(skillId=>({skillId,criteria:skillCriterionIds(skillId)}));
/** Criteria currently ticked on the card of one swimmer (one class and enrollment) in one level. */
export function currentCardTicks(records:ResultRecord[],levelId:string,version:string,scope?:{classId:string;enrollmentId:string}):Set<string>{
 return reportCardMarks(scope?records.filter(r=>r.classId===scope.classId&&r.enrollmentId===scope.enrollmentId):records,levelId,version).ticked;
}

/** `outcomeOperationId`: the operation in `operations` that saves the swimmer's completion override (see outcomes.ts), when it changed. */
export type CardMarkPlan={possible:boolean;operations:ResultOperation[];changes:string[];warnings:string[];outcomeOperationId?:string};
type CardMarkInput={records:ResultRecord[];classId:string;enrollmentId:string;levelId:string;
 /** Criterion ids that should be ticked on this level's card afterwards. */
 desired:Set<string>;context:FixContext;
 /** Skills (ids) that, when partially wanted, end with no fully successful attempt (no checks on the attendance sheet): every criterion not wanted is set to not yet on all its successful attempts. A fully wanted skill is never cleared. */
 clearSkills?:ReadonlySet<string>};

/** Applies operations to records the way the server does (upsert by recordId, success derived), to check the result of a plan. */
function applyOperations(records:ResultRecord[],ops:ResultOperation[],version:string):ResultRecord[]{
 const out=new Map(records.map(r=>[r.recordId,r]));
 for(const op of ops){
  const prev=out.get(op.recordId),every=(op.payload.results??[]).every(x=>x.status==='successful');
  // Edits of previous-curriculum records can only lower their success (the old rule is not evaluated here).
  const success=op.curriculumVersion===version?attemptSucceeds(op.payload):(prev?.success??false)&&every;
  out.set(op.recordId,{...op,revision:(prev?.revision??0)+1,deleted:false,success,updatedAt:op.payload.submittedAt??''});
 }
 return [...out.values()];
}

/**
 * No time is entered when marking, but the server requires `timed` on every attempt of a timed benchmark skill and counts the attempt
 * successful only with every box ticked AND all laps completed AND elapsedMs within the limit. So the timing of an attempt this tool ADDS
 * is derived from the boxes marked on it. These two values are the whole convention; change them here if the owner wants something else:
 *  - lapsCompleted: 1 of 1 when the distance box (:2) is marked on the attempt, else 0 of 1;
 *  - elapsedMs: exactly the limit when the "time met" box (:3) is marked on the attempt, else 1 second over the limit.
 */
export const derivedTiming=(skillId:string,marked:ReadonlySet<string>):NonNullable<ResultPayload['timed']>=>({lapsRequired:1,lapsCompleted:marked.has(distanceCriterion(skillId))?1:0,elapsedMs:(TIMED_SKILLS.get(skillId)??0)+(marked.has(timeMetCriterion(skillId))?0:1000)});

/**
 * Plans the ordinary attempts that make one swimmer's report card tick exactly `desired` in one level (see planCriteriaChanges
 * for how ticks and unticks are written). Boxes ticked together for a skill share the added attempts, and boxes already ticked
 * that are still wanted are marked on them too, so ticking a whole untouched skill gives exactly 3 fully successful attempts.
 *
 * Timed benchmark skills (TIMED_SKILLS) have no time entry: every box is an ordinary box. Attempts ADDED for them carry the timing
 * derived by derivedTiming. On EXISTING attempts a box is only flipped where the attempt's own stored timing agrees (respectTimes:
 * "time met" needs elapsedMs within the limit, the distance box needs every lap completed); other attempts are skipped and new ones are
 * added instead. A skill whose boxes are all asked for but that still cannot read complete (for example earlier attempts that have every
 * box but a lap or time that does not count) gets a warning before saving.
 */
export function planCardMarks({records,classId,enrollmentId,levelId,desired,context,clearSkills}:CardMarkInput):CardMarkPlan{
 const version=context.curriculumVersion,mine=records.filter(r=>r.classId===classId&&r.enrollmentId===enrollmentId),skills=levelCriteria(levelId);
 const inLevel=new Set(skills.flatMap(s=>s.criteria)),want=new Set([...desired].filter(id=>inLevel.has(id))),warnings:string[]=[];
 const current=currentCardTicks(mine,levelId,version),order=skills.flatMap(s=>s.criteria);
 const toTick=order.filter(id=>want.has(id)&&!current.has(id)),toUntick=order.filter(id=>!want.has(id)&&current.has(id));
 const clear=order.filter(id=>!want.has(id)&&clearSkills?.has(skillOf(id)));
 if(!toTick.length&&!toUntick.length&&!clear.length)return {possible:true,operations:[],changes:[],warnings};
 const touched=[...new Set([...toTick,...toUntick,...clear].map(skillOf))];
 const plan=planCriteriaChanges({classId,enrollmentId,toTick,toUntick},mine,context,{clear,timed:derivedTiming,skills:touched,respectTimes:true,completeSkills:touched.filter(id=>TIMED_SKILLS.has(id)&&skillCriterionIds(id).every(c=>want.has(c))),
  // A timed skill only counts an attempt that has every box, so its added attempts carry every wanted box (also those flipped on existing attempts).
  alsoMark:skillId=>skillCriterionIds(skillId).filter(id=>want.has(id)&&(TIMED_SKILLS.has(skillId)||!toTick.includes(id)))});
 // A clear alone may find nothing successful left to clear: that is not a failure.
 if(!toTick.length&&!toUntick.length&&!plan.operations.length&&plan.warnings.length===1&&plan.warnings[0]==='Nothing needs to change.')return {possible:true,operations:[],changes:[],warnings};
 warnings.push(...plan.warnings);
 if(!plan.possible)return {possible:false,operations:[],changes:[],warnings};
 const after=reportCardMarks(applyOperations(mine,plan.operations,version),levelId,version);
 const wrong=order.filter(id=>after.ticked.has(id)!==want.has(id));
 if(wrong.length){
  warnings.push(`The card cannot be changed to the requested marks (${wrong.map(id=>`${skillNames[skillOf(id)]??skillOf(id)}: ${criteriaText[id].trim().replace(/:$/,'')}`).join('; ')}), so nothing was planned.`);
  return {possible:false,operations:[],changes:[],warnings};
 }
 for(const skillId of touched){
  const all=skillCriterionIds(skillId);
  if(!all.every(id=>desired.has(id))||after.completeSkills.has(skillId))continue;
  const name=skillNames[skillId]??skillId,why=TIMED_SKILLS.has(skillId)?'fewer than 3 of its attempts have every box, every lap completed and the time within the benchmark':'fewer than 3 of its attempts are fully successful';
  warnings.push(`${name}: every box was asked for but the skill will not read complete (${why}), which can affect the level result.`);
 }
 return {possible:true,operations:plan.operations,changes:plan.changes,warnings};
}
