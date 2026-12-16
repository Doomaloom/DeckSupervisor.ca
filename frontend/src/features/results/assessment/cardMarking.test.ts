import {describe,expect,it} from 'vitest';
import curriculum from '../../../workflows/swimming/curriculum/results/curriculum.json';
import previous from '../../../workflows/swimming/curriculum/results/curriculum-previous.json';
import {PREVIOUS_CURRICULUM_VERSION as OLD,successfulByCurrentSkill} from '../../../workflows/swimming/curriculum/results/translate';
import {reportCardMarks} from '../../../workflows/swimming/report-cards/reportCards';
import type {ResultOperation,ResultRecord} from '../../../lib/api/results/results';
import {attemptSucceeds,TIMED_SKILLS,type FixContext} from './oddities';
import {WEB_MARKING_ENABLED,currentCardTicks,derivedTiming,levelCriteria,planCardMarks} from './cardMarking';

const V=curriculum.version,CLASS='c1',ENR='e1',LEVEL='LittleSplash3',S10='LittleSplash3:10',S11='LittleSplash3:11',T7='Splash7:10',T7_LEVEL='Splash7';
const criteriaOf=(skill:string)=>Object.keys(curriculum.criteria).filter(id=>id.startsWith(`${skill}:`));
let seq=0;
const uuid=()=>`00000000-0000-4000-8000-${String(++seq).padStart(12,'0')}`;
function attempt(skill:string,ok:string[]|'all',date='2025-05-01',timed?:{lapsRequired:number;lapsCompleted:number;elapsedMs:number}):ResultRecord{
 const results=criteriaOf(skill).map(subskillId=>({subskillId,status:ok==='all'||ok.includes(subskillId)?'successful' as const:'not_yet' as const}));
 const payload={skillId:skill,createdAt:`${date}T10:00:00Z`,submittedAt:`${date}T10:05:00Z`,results,...(timed?{timed}:{})};
 return {operationId:uuid(),sessionId:'s1',datasetId:'d1',classId:CLASS,enrollmentId:ENR,recordId:uuid(),kind:'attempt',action:'upsert',baseRevision:0,lessonDate:date,curriculumVersion:V,payload,revision:2,deleted:false,success:attemptSucceeds(payload),updatedAt:`${date}T10:05:00Z`};
}
const dates=['2025-04-24','2025-05-01','2025-05-08'];
let n=0;
const ctx=():FixContext=>({sessionId:'s1',datasetId:'d1',lessonDates:dates,curriculumVersion:V,now:()=>'2025-06-01T12:00:00.000Z',newId:()=>`new-${++n}`});
const oldCriteriaOf=(skill:string)=>Object.keys(previous.criteria).filter(id=>id.startsWith(`${skill}:`));
/** A previous-curriculum attempt of `skill` with the listed old criteria (or all) successful. */
function oldAttempt(skill:string,ok:string[]|'all',date='2025-05-01'):ResultRecord{
 const results=oldCriteriaOf(skill).map(subskillId=>({subskillId,status:ok==='all'||ok.includes(subskillId)?'successful' as const:'not_yet' as const}));
 return {...attempt(skill,[],date),curriculumVersion:OLD,payload:{skillId:skill,createdAt:`${date}T10:00:00Z`,submittedAt:`${date}T10:05:00Z`,results},success:results.every(r=>r.status==='successful')};
}
const PAYLOAD_KEYS=['skillId','createdAt','submittedAt','results','timed'];
/** The server in memory: upsert by recordId, bump the revision, derive success (all criteria, plus laps and time for timed skills), and reject what result_validate would. */
function serverApply(records:ResultRecord[],ops:ResultOperation[]):ResultRecord[]{
 const out=new Map(records.map(r=>[r.recordId,r]));
 for(const op of ops){
  const prev=out.get(op.recordId),isOld=op.curriculumVersion===OLD,ids=(isOld?oldCriteriaOf:criteriaOf)(op.payload.skillId!),got=(op.payload.results??[]).map(x=>x.subskillId);
  expect(got).toEqual(ids); // every criterion exactly once, in order
  expect(op.payload.createdAt!<=op.payload.submittedAt!).toBe(true);
  expect(op.baseRevision).toBe(prev?.revision??0);
  for(const x of op.payload.results!)expect(['successful','not_yet']).toContain(x.status);
  expect(Object.keys(op.payload).filter(k=>!PAYLOAD_KEYS.includes(k))).toEqual([]); // no unknown payload keys
  if(prev){ // an edit keeps what identifies the attempt, its date and its timing
   expect(op.payload.skillId).toBe(prev.payload.skillId);expect(op.payload.createdAt).toBe(prev.payload.createdAt);expect(op.curriculumVersion).toBe(prev.curriculumVersion);
   expect(op.lessonDate).toBe(prev.lessonDate);expect(op.payload.timed).toEqual(prev.payload.timed); // a timed attempt may not lose or change its timing
  }else expect(dates).toContain(op.lessonDate); // a new attempt is dated one of the class's lesson dates
  const limit=TIMED_SKILLS.get(op.payload.skillId!),t=op.payload.timed;
  if(!isOld)expect(limit===undefined).toBe(t===undefined); // timed skills require timing, others must not have it
  if(t){expect(t.lapsRequired).toBeGreaterThanOrEqual(1);expect(t.lapsCompleted).toBeLessThanOrEqual(t.lapsRequired);}
  const every=op.payload.results!.every(x=>x.status==='successful');
  // Edits of previous-curriculum records can only lower their success (the old rule is not evaluated here).
  const success=isOld?(prev?.success??false)&&every:every&&(!t||t.lapsCompleted===t.lapsRequired&&t.elapsedMs<=limit!);
  out.set(op.recordId,{...op,revision:(prev?.revision??0)+1,deleted:false,success,updatedAt:'x'});
 }
 return [...out.values()];
}
const plan=(records:ResultRecord[],desired:string[],levelId=LEVEL)=>planCardMarks({records,classId:CLASS,enrollmentId:ENR,levelId,desired:new Set(desired),context:ctx()});
/** Applies the plan and asserts the card then ticks exactly `expected`; returns the new records. */
function roundTrip(records:ResultRecord[],p:ReturnType<typeof plan>,expected:string[],levelId=LEVEL){
 const after=serverApply(records,p.operations);
 expect([...reportCardMarks(after,levelId,V).ticked].sort()).toEqual([...expected].sort());
 return after;
}
const full=(skill:string)=>dates.map(d=>attempt(skill,'all',d));

describe('levelCriteria and currentCardTicks',()=>{
 it('lists the level skills with their criteria in card order',()=>{
  const l=levelCriteria(LEVEL);
  expect(l.map(s=>s.skillId)).toContain(S10);
  expect(l.find(s=>s.skillId===S10)!.criteria).toEqual(criteriaOf(S10));
  expect(WEB_MARKING_ENABLED).toBe(true);
 });
 it('reads the ticks of one swimmer only',()=>{
  const other=full(S10).map(r=>({...r,enrollmentId:'other'}));
  expect(currentCardTicks([...full(S10),...other],LEVEL,V,{classId:CLASS,enrollmentId:ENR})).toEqual(new Set(criteriaOf(S10)));
  expect(currentCardTicks(other,LEVEL,V,{classId:CLASS,enrollmentId:ENR}).size).toBe(0);
 });
});

describe('planCardMarks tick',()=>{
 it('ticking a whole untouched skill adds exactly 3 fully successful attempts',()=>{
  const p=plan([],criteriaOf(S10));
  expect(p.possible).toBe(true);expect(p.operations).toHaveLength(3);
  for(const op of p.operations)expect(op).toMatchObject({baseRevision:0,lessonDate:'2025-05-08',kind:'attempt',action:'upsert',curriculumVersion:V,classId:CLASS,enrollmentId:ENR});
  const after=roundTrip([],p,criteriaOf(S10));
  expect(after.filter(r=>r.success)).toHaveLength(3);
  expect(reportCardMarks(after,LEVEL,V).completeSkills.has(S10)).toBe(true);
  expect(p.changes.join('\n')).toMatch(/adds 3 supervisor attempts dated 2025-05-08/);
  expect(p.changes.join('\n')).toMatch(/reaches 3 of 3/);
  expect(p.warnings).toEqual([]);
 });
 it('boxes ticked together share the added attempts',()=>{
  const want=[`${S10}:1`,`${S10}:3`],p=plan([],want);
  expect(p.operations).toHaveLength(3);
  for(const op of p.operations)expect(op.payload.results!.filter(x=>x.status==='successful').map(x=>x.subskillId)).toEqual(want);
  roundTrip([],p,want);
 });
 it('keeps already ticked wanted boxes marked on the added attempts so the skill ends complete',()=>{
  const records=dates.map(d=>attempt(S10,[`${S10}:1`],d)),p=plan(records,criteriaOf(S10));
  expect(p.warnings).toEqual([]);
  const after=roundTrip(records,p,criteriaOf(S10));
  expect(reportCardMarks(after,LEVEL,V).completeSkills.has(S10)).toBe(true);
 });
 it('flips existing tablet attempts before adding new ones',()=>{
  const RK=`${S10}:3`,records=[attempt(S10,[],'2025-04-24'),attempt(S10,[RK],'2025-05-01')],p=plan(records,[RK]);
  const edited=p.operations.filter(o=>o.baseRevision>0),added=p.operations.filter(o=>o.baseRevision===0);
  expect(edited).toHaveLength(1);expect(edited[0].recordId).toBe(records[0].recordId);expect(edited[0].baseRevision).toBe(records[0].revision);
  expect(added).toHaveLength(1);
  expect(p.changes.join('\n')).toMatch(/mark achieved on 1 existing attempt/);
  roundTrip(records,p,[RK]);
  const three=dates.map(d=>attempt(S10,[],d)),p3=plan(three,[RK]);
  expect(p3.operations.every(o=>o.baseRevision>0)).toBe(true);expect(p3.operations).toHaveLength(3);
  roundTrip(three,p3,[RK]);
 });
 it('ticks several skills of a level in one plan',()=>{
  const want=[...criteriaOf(S10),`${S11}:2`],p=plan([],want);
  expect(p.operations).toHaveLength(6);
  roundTrip([],p,want);
 });
 it('has nothing to add without lesson dates',()=>{
  const p=planCardMarks({records:[],classId:CLASS,enrollmentId:ENR,levelId:LEVEL,desired:new Set(criteriaOf(S10)),context:{...ctx(),lessonDates:[]}});
  expect(p.possible).toBe(false);expect(p.operations).toEqual([]);expect(p.warnings.join(' ')).toMatch(/no lesson dates/);
 });
});

describe('planCardMarks untick',()=>{
 it('dropping one box of a complete skill leaves the other boxes ticked',()=>{
  const RK=`${S10}:3`,records=full(S10),want=criteriaOf(S10).filter(id=>id!==RK),p=plan(records,want);
  expect(p.possible).toBe(true);expect(p.operations).toHaveLength(1);
  expect(p.warnings.join(' ')).toMatch(/will drop to 2 of 3/);
  roundTrip(records,p,want);
 });
 it('drops a box below 3 marks, newest first, keeping everything else',()=>{
  const RK=`${S10}:3`,records=[...dates.map(d=>attempt(S10,[RK],d)),attempt(S10,[RK],'2025-05-15')];
  const p=plan(records,[]);
  expect(p.operations).toHaveLength(2);
  expect(p.operations.map(o=>o.lessonDate).sort()).toEqual(['2025-05-08','2025-05-15']);
  roundTrip(records,p,[]);
 });
 it('unticks everything of a level',()=>{
  const records=[...full(S10),...full(S11)],p=plan(records,[]);
  roundTrip(records,p,[]);
 });
 it('ticks one skill while unticking another',()=>{
  const records=full(S10),p=plan(records,criteriaOf(S11));
  roundTrip(records,p,criteriaOf(S11));
 });
});

describe('planCardMarks untick over previous-curriculum records',()=>{
 const RK=`${S10}:3`,oldFull=()=>dates.map(d=>oldAttempt(S10,'all',d));
 it('reads the translated ticks and unticks a box by editing the old records in their own version',()=>{
  const records=oldFull();
  expect(currentCardTicks(records,LEVEL,V,{classId:CLASS,enrollmentId:ENR})).toEqual(new Set(criteriaOf(S10)));
  const want=criteriaOf(S10).filter(id=>id!==RK),p=plan(records,want);
  expect(p.possible).toBe(true);expect(p.operations.length).toBeGreaterThan(0);
  for(const op of p.operations){expect(op.curriculumVersion).toBe(OLD);expect(op.baseRevision).toBeGreaterThan(0);expect(records.map(r=>r.recordId)).toContain(op.recordId);}
  expect(p.changes.join('\n')).toMatch(/edits the earlier-curriculum record of/);expect(p.warnings.join(' ')).toMatch(/previous curriculum/);
  const after=roundTrip(records,p,want);
  expect(reportCardMarks(after,LEVEL,V).completeSkills.has(S10)).toBe(false);
 });
 it('unticks a whole old skill, leaving other skills alone',()=>{
  const records=[...oldFull(),...full(S11)],p=plan(records,criteriaOf(S11));
  expect(p.possible).toBe(true);roundTrip(records,p,criteriaOf(S11));
  expect(p.operations.every(o=>o.curriculumVersion===OLD)).toBe(true);
 });
});

describe('planCardMarks no-op',()=>{
 it('has no operations when the card already matches',()=>{
  const records=full(S10),p=plan(records,criteriaOf(S10));
  expect(p).toEqual({possible:true,operations:[],changes:[],warnings:[]});
  expect(plan([],[])).toEqual({possible:true,operations:[],changes:[],warnings:[]});
  roundTrip(records,p,criteriaOf(S10));
 });
 it('ignores desired ids outside the level',()=>{
  const p=plan([],[`${T7}:1`]);
  expect(p.operations).toEqual([]);
 });
});

describe('planCardMarks timed skills (no time entry: every box is an ordinary box)',()=>{
 const limit=TIMED_SKILLS.get(T7)!,all=criteriaOf(T7),[C1,C2,C3]=all;
 const timed=(laps:number,ms:number)=>({lapsRequired:1,lapsCompleted:laps,elapsedMs:ms});
 const A=(ok:string[],laps:number,ms:number,date='2025-05-01')=>attempt(T7,ok,date,timed(laps,ms));
 const added=(p:ReturnType<typeof plan>)=>p.operations.filter(o=>o.baseRevision===0);
 it('derives the timing of an added attempt from its boxes, in one place',()=>{
  expect(derivedTiming(T7,new Set(all))).toEqual(timed(1,limit));
  expect(derivedTiming(T7,new Set([C1,C3]))).toEqual(timed(0,limit));
  expect(derivedTiming(T7,new Set([C1,C2]))).toEqual(timed(1,limit+1000));
  expect(derivedTiming(T7,new Set())).toEqual(timed(0,limit+1000));
 });
 it('ticking every box of a fresh swimmer adds 3 successful attempts with the derived timing and no warning',()=>{
  const p=plan([],all,T7_LEVEL);
  expect(p.possible).toBe(true);expect(p.operations).toHaveLength(3);expect(p.warnings).toEqual([]);
  for(const op of p.operations){expect(op.payload.timed).toEqual(timed(1,limit));expect(op.payload.results!.every(x=>x.status==='successful')).toBe(true);}
  const after=roundTrip([],p,all,T7_LEVEL);
  expect(after.filter(r=>r.success)).toHaveLength(3);expect(reportCardMarks(after,T7_LEVEL,V).completeSkills.has(T7)).toBe(true);
 });
 it('ticks exactly the subset asked for, with timing derived from that subset',()=>{
  for(const [want,laps,ms] of [[[C1],0,limit+1000],[[C2],1,limit+1000],[[C3],0,limit],[[C1,C3],0,limit],[[C1,C2],1,limit+1000],[[C2,C3],1,limit]] as [string[],number,number][]){
   const p=plan([],want,T7_LEVEL);
   expect(p.possible).toBe(true);expect(p.operations).toHaveLength(3);expect(p.warnings).toEqual([]);
   for(const op of p.operations)expect(op.payload.timed).toEqual(timed(laps,ms));
   const after=roundTrip([],p,want,T7_LEVEL);
   expect(after.some(r=>r.success)).toBe(false);expect(reportCardMarks(after,T7_LEVEL,V).completeSkills.has(T7)).toBe(false);
  }
 });
 it('previously failing sequence: three attempts with 0 of 1 laps, :1 and :3 successful, then every box ends at 3 of 3',()=>{
  const records=dates.map(d=>A([C1,C3],0,20_000,d)),p=plan(records,all,T7_LEVEL);
  expect(currentCardTicks(records,T7_LEVEL,V,{classId:CLASS,enrollmentId:ENR})).toEqual(new Set([C1,C3]));
  expect(p.possible).toBe(true);expect(p.warnings).toEqual([]);
  expect(p.operations.filter(o=>o.baseRevision>0)).toEqual([]); // the distance box cannot be flipped on 0-of-1-lap attempts, so nothing existing is edited
  expect(added(p)).toHaveLength(3);
  const after=roundTrip(records,p,all,T7_LEVEL);
  expect(after.filter(r=>r.success)).toHaveLength(3);expect(reportCardMarks(after,T7_LEVEL,V).completeSkills.has(T7)).toBe(true);
 });
 it('flips boxes on existing attempts where their own timing agrees, and :1 always',()=>{
  const good=dates.map(d=>A([C1],1,limit-1,d)),p=plan(good,all,T7_LEVEL);
  expect(p.operations).toHaveLength(3);expect(p.operations.every(o=>o.baseRevision>0)).toBe(true);
  const after=roundTrip(good,p,all,T7_LEVEL);expect(after.filter(r=>r.success)).toHaveLength(3);
  const bad=dates.map(d=>A([],0,limit*2,d)),p1=plan(bad,[C1],T7_LEVEL);
  expect(p1.operations).toHaveLength(3);expect(p1.operations.every(o=>o.baseRevision>0)).toBe(true);roundTrip(bad,p1,[C1],T7_LEVEL);
 });
 it('never flips "time met" on slow attempts nor the distance box on attempts short of their laps; new attempts are added instead',()=>{
  const slow=dates.map(d=>A([C1,C2],1,limit*4/3,d)),p=plan(slow,all,T7_LEVEL);
  expect(p.warnings).toEqual([]);expect(p.operations.filter(o=>o.baseRevision>0)).toEqual([]);expect(added(p)).toHaveLength(3);
  const after=roundTrip(slow,p,all,T7_LEVEL);
  expect(after.filter(r=>r.success)).toHaveLength(3);
  for(const r of after.filter(x=>slow.some(o=>o.recordId===x.recordId)))expect(r.payload.results!.find(x=>x.subskillId===C3)!.status).toBe('not_yet');
  const short=dates.map(d=>A([C1,C3],0,limit-1,d)),ps=plan(short,[C1,C2,C3],T7_LEVEL);
  expect(ps.operations.filter(o=>o.baseRevision>0)).toEqual([]);roundTrip(short,ps,all,T7_LEVEL);
 });
 it('flips only the attempts that agree and adds the rest',()=>{
  const good=A([C1,C2],1,limit-1),records=[good,A([C1,C2],1,limit*2),A([C1],0,limit-1)],p=plan(records,all,T7_LEVEL);
  expect(p.possible).toBe(true);expect(p.warnings).toEqual([]);
  expect(p.operations.filter(o=>o.baseRevision>0).map(o=>o.recordId)).toContain(good.recordId);
  const after=roundTrip(records,p,all,T7_LEVEL);
  expect(after.filter(r=>r.success)).toHaveLength(3);
 });
 it('unticking a box of a complete timed skill, and ticking it back, works like any other skill',()=>{
  const records=dates.map(d=>A(all,1,limit,d)),want=[C1,C2],p=plan(records,want,T7_LEVEL);
  expect(p.operations).toHaveLength(1);roundTrip(records,p,want,T7_LEVEL);
 });
 it('known remaining case: every box already ticked by attempts that do not count leaves nothing to plan, so the skill stays incomplete',()=>{
  // Three attempts with every box marked but a lap short or over the benchmark: the card shows every box ticked (3 marks each), the skill has 0 successes.
  const records=[A(all,0,limit),A(all,1,limit+1),A(all,0,limit+1)],p=plan(records,all,T7_LEVEL);
  expect(p).toEqual({possible:true,operations:[],changes:[],warnings:[]});
  expect(reportCardMarks(records,T7_LEVEL,V)).toMatchObject({ticked:new Set(all)});expect(reportCardMarks(records,T7_LEVEL,V).completeSkills.has(T7)).toBe(false);
 });
 it('round trip: whatever earlier attempts exist, ticking every box ends with the skill complete, except when every box was already ticked',()=>{
  // Every kind of earlier attempt (any boxes, laps done or not, within the limit or not), sampled over groups of 3.
  const kinds:[string[],number,number][]=[];
  for(let m=0;m<8;m++)for(const laps of [0,1])for(const ms of [limit,limit+1])kinds.push([all.filter((_,i)=>m>>i&1),laps,ms]);
  let complete=0,alreadyTicked=0;const failed:string[]=[];
  for(let a=0;a<kinds.length;a+=2)for(let b=a;b<kinds.length;b+=3)for(let c=b;c<kinds.length;c+=5){
   const records=[a,b,c].map((k,i)=>A(...kinds[k],dates[i])),p=plan(records,all,T7_LEVEL);
   const ticks=currentCardTicks(records,T7_LEVEL,V,{classId:CLASS,enrollmentId:ENR});
   const after=roundTrip(records,p,all,T7_LEVEL),done=reportCardMarks(after,T7_LEVEL,V).completeSkills.has(T7);
   if(done)complete++;else if(ticks.size===all.length&&!p.operations.length)alreadyTicked++;else failed.push(JSON.stringify([a,b,c]));
  }
  expect(failed).toEqual([]);expect(complete).toBeGreaterThan(100);void alreadyTicked;
 },30_000);
});

describe('planCardMarks clearSkills',()=>{
 const RK=`${S10}:3`,rest=criteriaOf(S10).filter(id=>id!==RK),clearPlan=(records:ResultRecord[],desired:string[],skills:string[],levelId=LEVEL)=>planCardMarks({records,classId:CLASS,enrollmentId:ENR,levelId,desired:new Set(desired),clearSkills:new Set(skills),context:ctx()});
 const wins=(records:ResultRecord[],skill=S10)=>successfulByCurrentSkill(records)[skill]??0;
 it('unticking one box of a whole skill leaves no fully successful attempt, the other boxes stay ticked',()=>{
  const records=full(S10),p=clearPlan(records,rest,[S10]);
  expect(p.possible).toBe(true);expect(p.operations).toHaveLength(3);
  expect(p.changes.join('\n')).toMatch(/mark not yet on 3 attempts dated/);
  expect(wins(roundTrip(records,p,rest))).toBe(0);
 });
 it('without clearSkills the skill keeps 2 fully successful attempts, as before',()=>{
  const records=full(S10),p=plan(records,rest);
  expect(wins(roundTrip(records,p,rest))).toBe(2);
 });
 it('clears a skill that is already partial and has no box difference',()=>{
  const records=[attempt(S10,'all','2025-04-24'),attempt(S10,'all','2025-05-01')],want=[] as string[];
  expect(currentCardTicks(records,LEVEL,V).size).toBe(0);expect(wins(records)).toBe(2);
  const p=clearPlan(records,want,[S10]);
  expect(p.possible).toBe(true);expect(p.operations.length).toBeGreaterThan(0);
  expect(wins(roundTrip(records,p,want))).toBe(0);
  expect(plan(records,want).operations).toEqual([]);
 });
 it('is not a failure when nothing is left to clear',()=>{
  expect(clearPlan([],[],[S10])).toEqual({possible:true,operations:[],changes:[],warnings:[]});
 });
 it('never clears a fully wanted skill',()=>{
  const records=full(S10),p=clearPlan(records,criteriaOf(S10),[S10]);
  expect(p).toEqual({possible:true,operations:[],changes:[],warnings:[]});
 });
 it('clears a timed skill the same way',()=>{
  const [C1,C2,C3]=criteriaOf(T7),limit=TIMED_SKILLS.get(T7)!,A=(d:string)=>attempt(T7,'all',d,{lapsRequired:1,lapsCompleted:1,elapsedMs:limit}),records=dates.map(A),want=[C1,C2];
  expect(wins(records,T7)).toBe(3);
  const p=clearPlan(records,want,[T7],T7_LEVEL);
  expect(p.possible).toBe(true);expect(wins(roundTrip(records,p,want,T7_LEVEL),T7)).toBe(0);void C3;
 });
 it('clears previous-curriculum attempts by editing the old records',()=>{
  const records=dates.map(d=>oldAttempt(S10,'all',d)),p=clearPlan(records,rest,[S10]);
  expect(p.possible).toBe(true);for(const op of p.operations)expect(op.curriculumVersion).toBe(OLD);
  expect(p.changes.join('\n')).toMatch(/edits the earlier-curriculum record/);
  expect(wins(serverApply(records,p.operations))).toBe(0);
 });
});
