import {getParticipantItem,setParticipantItem} from '../../../lib/storage/participantStorage';
import curriculum from '../../../workflows/swimming/curriculum/results/curriculum.json';
import {CRITERION_TICK_THRESHOLD,reportCardMarks} from '../../../workflows/swimming/report-cards/reportCards';
import type {ResultOperation,ResultPayload,ResultRecord} from '../../../lib/api/results/results';
import previous from '../../../workflows/swimming/curriculum/results/curriculum-previous.json';
import {PREVIOUS_CURRICULUM_VERSION,TIMED_SKILLS,curriculumMigration,isTranslated,skillNameFor,toCurrentRecords,type CurrentRecord} from '../../../workflows/swimming/curriculum/results/translate';
export {TIMED_SKILLS};

/**
 * Report card oddities (computed on current-version records plus translated old-version ones, so the groups follow the
 * report card wording of the current catalog): within one level, criteria with the same wording are the same must-see (for example
 * "Rhythmic kick" under both "Flutter kick on front" and "Front crawl"). A swimmer whose report card ticks one of
 * them but not another is flagged for the supervisor to fix or ignore. Generic outcome criteria (distances, times,
 * repetitions, continuous sequences, Water Smart participation) differ per skill and are never compared.
 */
type EquivalentGroup={key:string;label:string;criterionIds:string[]};
type OddityCriterion={criterionId:string;skillId:string;skillName:string;ticked:boolean;successfulMarks:number;skillSuccesses:number;skillComplete:boolean;attempts:number};
/** One skill involved in an oddity, with every subskill on its report card; `matched` marks the subskills of the oddity's group. */
export type OdditySkill={skillId:string;skillName:string;successes:number;complete:boolean;attempts:number;criteria:{criterionId:string;label:string;ticked:boolean;successfulMarks:number;matched:boolean}[]};
export type Oddity={id:string;classId:string;enrollmentId:string;level:string;key:string;label:string;criteria:OddityCriterion[];skills:OdditySkill[]};
export type FixDirection='tick'|'untick';
export type FixContext={sessionId:string;datasetId:string;lessonDates:string[];curriculumVersion:string;now:()=>string;newId:()=>string};
export type FixPlan={direction:FixDirection;possible:boolean;operations:ResultOperation[];changes:string[];warnings:string[]};

const criteriaText=curriculum.criteria as Record<string,string>,skillNames=curriculum.skills as Record<string,string>;
const criterionList=Object.entries(criteriaText);
/** Generic outcome criteria (normalized text) that differ per skill and must never be compared. */
const EXCLUDED_CRITERIA=[/^participation in a water activity/,/minimum distance/,/^distance (completed|requirement)/,/minimum time met/,/^time (requirement met|met or bettered)/,/^repetitions completed/,/^completion of skills in a continuous sequence/,/^continuous propulsion$/,/^\d+ m\b/,/^\d+ metres? distance/,/^\d+ seconds? time/,/must sees/,/as fast as possible/];
export const normalizeCriterion=(text:string)=>text.toLowerCase().trim().replace(/[;,:.]/g,' ').replace(/\s+/g,' ').trim();
const skillOf=(criterionId:string)=>criterionId.split(':').slice(0,2).join(':'),levelOf=(id:string)=>id.split(':')[0];
const skillCriteria=(skillId:string)=>criterionList.map(([id])=>id).filter(id=>skillOf(id)===skillId);

const groupCache=new Map<string,EquivalentGroup[]>();
/** Groups of same-worded criteria spread over at least two skills of the level, in curriculum order. */
export function equivalentCriteriaGroups(level:string):EquivalentGroup[]{
 const cached=groupCache.get(level);if(cached)return cached;
 const byKey=new Map<string,EquivalentGroup>();
 for(const [id,text] of criterionList){
  if(levelOf(id)!==level)continue;
  const key=normalizeCriterion(text);
  if(!key||EXCLUDED_CRITERIA.some(re=>re.test(key)))continue;
  const group=byKey.get(key);
  if(group)group.criterionIds.push(id);else byKey.set(key,{key,label:text.trim().replace(/:$/,'').trim(),criterionIds:[id]});
 }
 const groups=[...byKey.values()].filter(g=>new Set(g.criterionIds.map(skillOf)).size>=2);
 groupCache.set(level,groups);return groups;
}

type Scope={classId:string;enrollmentId:string;curriculumVersion:string};
const isAttempt=(r:ResultRecord,s:Scope)=>!r.deleted&&r.kind==='attempt'&&r.curriculumVersion===s.curriculumVersion&&r.classId===s.classId&&r.enrollmentId===s.enrollmentId&&!!r.payload.skillId;
const marksOn=(r:{payload:ResultPayload},criterionId:string)=>r.payload.results?.some(x=>x.subskillId===criterionId&&x.status==='successful')?1:0;

/** Oddities of one swimmer (one enrollment in one class): a group with some criteria ticked on the report card and others not. Takes the stored records; old-version attempts are translated here. */
export function findOddities(records:ResultRecord[],scope:Scope):Oddity[]{
 const mine=toCurrentRecords(records).filter(r=>isAttempt(r,scope)),out:Oddity[]=[];
 for(const level of [...new Set(mine.map(r=>levelOf(r.payload.skillId!)))].sort()){
  const marks=reportCardMarks(mine,level,scope.curriculumVersion);
  for(const g of equivalentCriteriaGroups(level)){
   const criteria=g.criterionIds.map(criterionId=>{
    const skillId=skillOf(criterionId),inSkill=mine.filter(r=>r.payload.skillId===skillId);
    return {criterionId,skillId,skillName:skillNames[skillId]??skillId,ticked:marks.ticked.has(criterionId),
     successfulMarks:inSkill.reduce((n,r)=>n+marksOn(r,criterionId),0),skillSuccesses:inSkill.filter(r=>r.success).length,skillComplete:marks.completeSkills.has(skillId),attempts:inSkill.length};
   });
   if(!(criteria.some(c=>c.ticked)&&criteria.some(c=>!c.ticked)))continue;
   const skills=[...new Set(criteria.map(c=>c.skillId))].map(skillId=>{
    const inSkill=mine.filter(r=>r.payload.skillId===skillId),first=criteria.find(c=>c.skillId===skillId)!;
    return {skillId,skillName:first.skillName,successes:first.skillSuccesses,complete:first.skillComplete,attempts:first.attempts,
     criteria:skillCriteria(skillId).map(criterionId=>({criterionId,label:criteriaText[criterionId].trim().replace(/:$/,'').trim(),ticked:marks.ticked.has(criterionId),successfulMarks:inSkill.reduce((n,r)=>n+marksOn(r,criterionId),0),matched:g.criterionIds.includes(criterionId)}))};
   });
   out.push({id:`${scope.classId}:${scope.enrollmentId}:${level}:${g.key}`,classId:scope.classId,enrollmentId:scope.enrollmentId,level,key:g.key,label:g.label,criteria,skills});
  }
 }
 return out;
}

/** Same rule as the server (result_validate): all criteria successful, plus the benchmark when the skill is timed. */
export function attemptSucceeds(payload:ResultPayload):boolean{
 const limit=payload.skillId?TIMED_SKILLS.get(payload.skillId):undefined,t=payload.timed;
 if(!(payload.results??[]).every(x=>x.status==='successful'))return false;
 return limit===undefined||(!!t&&t.lapsCompleted===t.lapsRequired&&t.elapsedMs<=limit);
}
const newer=(a:ResultRecord,b:ResultRecord)=>b.lessonDate.localeCompare(a.lessonDate)||(b.payload.submittedAt??'').localeCompare(a.payload.submittedAt??'')||b.recordId.localeCompare(a.recordId);
const dateList=(ds:string[])=>[...new Set(ds)].sort().join(', ');
const setStatus=(results:NonNullable<ResultPayload['results']>,ids:string[],status:'successful'|'not_yet')=>results.map(x=>ids.includes(x.subskillId)?{...x,status}:x);
const previousText=previous.criteria as Record<string,string>;
/** Whether an existing attempt's own stored timing agrees with flipping this box of a timed skill to successful: :3 needs the time within the benchmark, :2 needs every lap completed, any other box is free. */
const timingAllows=(r:{timed?:ResultPayload['timed']},criterionId:string,skillId:string,limit:number)=>{const t=r.timed;return criterionId===timeMetCriterion(skillId)?t!==undefined&&t.elapsedMs<=limit:criterionId===distanceCriterion(skillId)?t!==undefined&&t.lapsCompleted===t.lapsRequired:true;};
const quoted=(text:string)=>`"${text.trim().replace(/:$/,'').trim()}"`;

/** How the tick/untick core words its `changes` and `warnings`: per criterion (skill name and criterion label) and per skill. Defaults to the curriculum wording. */
type PlanNames={criterion:(criterionId:string)=>{skill:string;label:string};skill:(skillId:string)=>string};
type CriteriaChange={classId:string;enrollmentId:string;toTick:string[];toUntick:string[]};
type CriteriaPlanOptions={
 names?:PlanNames;
 /** Skills whose success count is reported (defaults to the skills of toTick and toUntick, in that order). */
 skills?:string[];
 /** Further criteria the caller already accounts for; they are not listed as "other subskills" that lose a mark through an edited old record. */
 related?:string[];
 /** The `timed` object of an attempt added for a timed skill, from the boxes marked on it. When absent, timed skills cannot get new attempts (the server requires `timed` on every attempt of them). */
 timed?:(skillId:string,marked:ReadonlySet<string>)=>NonNullable<ResultPayload['timed']>;
 /** Skills that must read complete (3 successful attempts) afterwards, each with every box wanted: after the flips, further attempts carrying every `alsoMark` box are added until they have 3 successful ones. Only for skills that change in this plan. */
 completeSkills?:string[];
 /** Extra criteria to mark successful on the attempts added for a skill (for example boxes already ticked, so a whole-skill tick yields fully successful attempts). */
 alsoMark?:(skillId:string)=>string[];
 /** When true, on a timed skill a box is only flipped to successful on an existing attempt whose own stored timing agrees: "time met" (:3) needs elapsedMs within the benchmark and the distance box (:2) needs every lap completed (other boxes are free); other attempts are not flip candidates (new attempts are added instead). */
 respectTimes?:boolean;
 /** Criteria to set to not yet on EVERY attempt where they are successful (not just enough to lose the tick), so the skill keeps no fully successful attempt. May also name criteria that are already unticked; one named in toUntick too is handled once, here. */
 clear?:string[];
};
type CriteriaPlan={possible:boolean;operations:ResultOperation[];changes:string[];warnings:string[]};
const defaultNames:PlanNames={criterion:id=>({skill:skillNames[skillOf(id)]??skillOf(id),label:(criteriaText[id]??id).trim().replace(/:$/,'').trim()}),skill:id=>skillNames[id]??id};

/**
 * Tick/untick core shared by the oddity fix and report card marking. Takes the stored records of one swimmer (class + enrollment)
 * and the criteria that must become ticked (3 successful marks) or not ticked (at most 2). Marks are counted on current-version plus translated
 * old-version attempts, but only real records are edited, each as an ordinary upsert (one per record) that keeps its audit history. Nothing is sent here.
 *  - tick: flips not-yet marks on current-version attempts, then adds current-version supervisor attempts (every subskill of the skill);
 *    criteria of one skill that are ticked together share the added attempts.
 *  - untick: a mark that comes from a translated old attempt is removed by setting the old subskills it comes from to not yet on that
 *    old record (in its own version, keeping its other criteria); a warning names the other current subskills those old subskills feed.
 */
export function planCriteriaChanges(change:CriteriaChange,records:ResultRecord[],context:FixContext,options:CriteriaPlanOptions={}):CriteriaPlan{
 const {classId,enrollmentId}=change,{timed:timedFor,alsoMark}=options,names=options.names??defaultNames;
 const originals=records.filter(r=>!r.deleted&&r.kind==='attempt'&&r.classId===classId&&r.enrollmentId===enrollmentId&&!!r.payload.skillId&&(r.curriculumVersion===context.curriculumVersion||r.curriculumVersion===PREVIOUS_CURRICULUM_VERSION)).sort(newer);
 const work=new Map(originals.map(r=>[r.recordId,r.payload.results??[]])),touched=new Set<string>();
 /** Current view of the swimmer's attempts: edited records recomputed, old ones translated again from their edited form. */
 const view=():CurrentRecord[]=>toCurrentRecords(originals.map(r=>touched.has(r.recordId)?{...r,payload:{...r.payload,results:work.get(r.recordId)},success:attemptSucceeds({...r.payload,results:work.get(r.recordId)})}:r)).filter(r=>r.curriculumVersion===context.curriculumVersion);
 const changes:string[]=[],warnings:string[]=[];
 const warn=(text:string)=>{if(!warnings.includes(text))warnings.push(text);};
 const marks=(skillId:string,id:string)=>view().filter(r=>r.payload.skillId===skillId&&r.payload.results?.some(x=>x.subskillId===id&&x.status==='successful'));
 const successes=(skillId:string)=>view().filter(r=>r.payload.skillId===skillId&&r.success).length;
 const skillsOf=options.skills??[...new Set([...change.toTick,...change.toUntick,...options.clear??[]].map(skillOf))];
 const before=new Map(skillsOf.map(s=>[s,successes(s)]));
 const addedBySkill=new Map<string,string[][]>();
 const editedOld=new Map<string,Set<string>>();
 let impossible=false;
 const clearIds=new Set(options.clear??[]);
 for(const [criterionId,tick] of [...change.toTick.map(id=>[id,true] as const),...[...new Set([...change.toUntick,...clearIds])].map(id=>[id,false] as const)]){
  const skillId=skillOf(criterionId),have=marks(skillId,criterionId).length,named=names.criterion(criterionId),name=`${named.skill}: "${named.label}"`;
  if(tick){
   const need=CRITERION_TICK_THRESHOLD-have;if(need<=0)continue;
   const limit=TIMED_SKILLS.get(skillId),guard=options.respectTimes&&limit!==undefined;
   const flips=view().filter(r=>!isTranslated(r)&&r.payload.skillId===skillId&&!r.payload.results?.some(x=>x.subskillId===criterionId&&x.status==='successful')&&(!guard||timingAllows(r.payload,criterionId,skillId,limit!))).slice(0,need);
   for(const r of flips){work.set(r.recordId,setStatus(work.get(r.recordId)!,[criterionId],'successful'));touched.add(r.recordId);}
   if(flips.length)changes.push(`${name}: mark achieved on ${flips.length} existing attempt${flips.length===1?'':'s'} dated ${dateList(flips.map(r=>r.lessonDate))}`);
   const missing=need-flips.length;
   if(missing>0){
    if(TIMED_SKILLS.has(skillId)&&!timedFor){
     impossible=true;
     warn(`${named.skill} is a timed benchmark. New attempts cannot be added for it, and its existing attempts cannot reach ${CRITERION_TICK_THRESHOLD} achieved marks for "${named.label}".`);continue;
    }
    const list=addedBySkill.get(skillId)??[];addedBySkill.set(skillId,list);
    for(let i=0;i<missing;i++)(list[i]??=[]).push(criterionId);
   }
  }else{
   const flipCount=clearIds.has(criterionId)?have:have-(CRITERION_TICK_THRESHOLD-1);if(flipCount<=0)continue;
   const candidates=marks(skillId,criterionId).sort((a,b)=>Number(b.success)-Number(a.success)||newer(a,b)),flips=candidates.slice(0,flipCount);
   const real=flips.filter(r=>!isTranslated(r)),old=flips.filter(isTranslated);
   for(const r of real){work.set(r.recordId,setStatus(work.get(r.recordId)!,[criterionId],'not_yet'));touched.add(r.recordId);}
   if(real.length)changes.push(`${name}: mark not yet on ${real.length} attempt${real.length===1?'':'s'} dated ${dateList(real.map(r=>r.lessonDate))}`);
   for(const r of old){
    const source=originals.find(o=>o.recordId===r.translatedFrom)!,rule=curriculumMigration.subskills[criterionId],oldSkill=source.payload.skillId!;
    const marked=(work.get(source.recordId)??[]).filter(x=>x.status==='successful').map(x=>x.subskillId);
    // A box with no old criterion ticks with the old skill's success; one successful old subskill less makes that attempt not successful.
    const ids=rule?.from.length?rule.from.filter(id=>marked.includes(id)):marked.slice(0,1);
    if(!ids.length)continue;
    work.set(source.recordId,setStatus(work.get(source.recordId)!,ids,'not_yet'));touched.add(source.recordId);
    const set=editedOld.get(source.recordId)??new Set<string>();ids.forEach(id=>set.add(id));editedOld.set(source.recordId,set);
    changes.push(`${name}: edits the earlier-curriculum record of ${skillNameFor(PREVIOUS_CURRICULUM_VERSION,oldSkill)} dated ${source.lessonDate}, setting ${ids.map(id=>quoted(previousText[id]??id)).join(', ')} to not yet`);
   }
  }
 }
 const named=new Set([...change.toTick,...change.toUntick,...clearIds,...options.related??[]]);
 for(const [recordId,ids] of editedOld){
  const source=originals.find(o=>o.recordId===recordId)!,oldSkill=source.payload.skillId!,list=[...ids];
  // Every current subskill fed by the edited old subskills loses that mark too, not only the one being fixed.
  const others=Object.entries(curriculumMigration.skills).filter(([,olds])=>olds.includes(oldSkill)).map(([s])=>s).flatMap(s=>Object.keys(criteriaText).filter(id=>skillOf(id)===s&&!named.has(id)&&curriculumMigration.subskills[id]?.from.some(f=>list.includes(f))));
  warnings.push(`This also changes the original ${skillNameFor(PREVIOUS_CURRICULUM_VERSION,oldSkill)} record dated ${source.lessonDate}, which was saved in the previous curriculum: ${list.map(id=>quoted(previousText[id]??id)).join(', ')} ${list.length===1?'is':'are'} set to not yet there.${others.length?` Other subskills fed by ${list.length===1?'it':'them'} lose their mark from that attempt too: ${others.map(id=>`${skillNames[skillOf(id)]??skillOf(id)}: ${quoted(criteriaText[id])}`).join('; ')}.`:''}`);
 }
 if(!impossible)for(const skillId of options.completeSkills??[]){
  if(!skillsOf.includes(skillId)||(TIMED_SKILLS.has(skillId)&&!timedFor))continue;
  // Flips can leave attempts that still do not count (for example a lap not completed); top up with attempts that carry every wanted box.
  const list=addedBySkill.get(skillId)??[],lacking=CRITERION_TICK_THRESHOLD-successes(skillId)-list.length;
  if(lacking>0){for(let i=0;i<lacking;i++)list.push([]);addedBySkill.set(skillId,list);}
 }
 const latest=[...context.lessonDates].sort().pop(),additions:ResultOperation[]=[];
 if(addedBySkill.size&&!latest){impossible=true;warnings.push('The class has no lesson dates, so supervisor attempts cannot be added.');}
 else if(!impossible)for(const [skillId,attempts] of addedBySkill){
  const extra=alsoMark?.(skillId)??[];
  for(const attempt of attempts){
   const stamp=context.now(),recordId=context.newId(),marked=new Set([...attempt,...extra]);
   const results=skillCriteria(skillId).map(subskillId=>({subskillId,status:marked.has(subskillId)?'successful' as const:'not_yet' as const}));
   // Timed skills carry a timing derived by the caller from the boxes marked on this attempt.
   const timed=TIMED_SKILLS.has(skillId)&&timedFor?{timed:timedFor(skillId,marked)}:{};
   additions.push({operationId:context.newId(),sessionId:context.sessionId,datasetId:context.datasetId,classId,enrollmentId,recordId,kind:'attempt',action:'upsert',baseRevision:0,lessonDate:latest!,curriculumVersion:context.curriculumVersion,
    payload:{skillId,createdAt:stamp,submittedAt:stamp,results,...timed}});
  }
  changes.push(`${names.skill(skillId)}: adds ${attempts.length} supervisor attempt${attempts.length===1?'':'s'} dated ${latest}`);
 }
 if(impossible)return {possible:false,operations:[],changes:[],warnings};
 for(const s of skillsOf){
  const now=successes(s)+additions.filter(op=>op.payload.skillId===s&&attemptSucceeds(op.payload)).length,was=before.get(s)!;
  if(was<CRITERION_TICK_THRESHOLD&&now>=CRITERION_TICK_THRESHOLD)changes.push(`${names.skill(s)}: reaches ${CRITERION_TICK_THRESHOLD} of ${CRITERION_TICK_THRESHOLD} successful attempts, so the whole skill counts as complete.`);
  if(was>=CRITERION_TICK_THRESHOLD&&now<CRITERION_TICK_THRESHOLD)warnings.push(`${names.skill(s)} will drop to ${now} of ${CRITERION_TICK_THRESHOLD} successful attempts, so the other criteria of that skill lose their tick too and the level result may become I.`);
 }
 const edits=originals.filter(r=>touched.has(r.recordId)).map(r=>{
  const {revision,deleted:_d,success:_s,updatedAt:_u,...old}=r;
  return {...old,operationId:context.newId(),baseRevision:revision,action:'upsert' as const,payload:{...r.payload,results:work.get(r.recordId)}};
 });
 const operations=[...edits,...additions];
 if(!operations.length)return {possible:false,operations:[],changes:[],warnings:[...warnings,'Nothing needs to change.']};
 return {possible:true,operations,changes,warnings};
}
/** The "distance completed" and "time met" criteria of a timed benchmark skill. */
export const distanceCriterion=(skillId:string)=>`${skillId}:2`,timeMetCriterion=(skillId:string)=>`${skillId}:3`;

/**
 * Plans the corrections that make every criterion of the oddity's group agree: ticked (3 successful marks) or not ticked (at most 2).
 * Thin caller of planCriteriaChanges with the oddity's own wording; timed skills cannot get new attempts here.
 */
export function planOddityFix(oddity:Oddity,records:ResultRecord[],direction:FixDirection,context:FixContext):FixPlan{
 const ids=oddity.criteria.filter(c=>direction==='tick'?!c.ticked:c.ticked).map(c=>c.criterionId);
 const names:PlanNames={criterion:id=>{const c=oddity.criteria.find(x=>x.criterionId===id)!;return {skill:c.skillName,label:oddity.label};},skill:id=>skillNameOf(oddity,id)};
 const plan=planCriteriaChanges({classId:oddity.classId,enrollmentId:oddity.enrollmentId,toTick:direction==='tick'?ids:[],toUntick:direction==='untick'?ids:[]},records,context,{names,skills:[...new Set(oddity.criteria.map(c=>c.skillId))],related:oddity.criteria.map(c=>c.criterionId)});
 return {direction,...plan};
}
const skillNameOf=(o:Oddity,skillId:string)=>o.criteria.find(c=>c.skillId===skillId)?.skillName??skillNames[skillId]??skillId;

/** Ignored oddity IDs live only in this workspace’s memory; any storage or JSON problem reads as "nothing ignored". */
export function loadIgnoredOddities(storageKey:string):Set<string>{
 try{const v=JSON.parse(getParticipantItem(storageKey)??'[]');return new Set(Array.isArray(v)?v.filter((x):x is string=>typeof x==='string'):[]);}catch{return new Set();}
}
export function saveIgnoredOddities(storageKey:string,ids:Set<string>):void{
 setParticipantItem(storageKey,JSON.stringify([...ids]));
}
