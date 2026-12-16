import {describe,expect,it} from 'vitest';
import current from '../../../workflows/swimming/curriculum/results/curriculum.json';
import previous from '../../../workflows/swimming/curriculum/results/curriculum-previous.json';
import migration from '../../../workflows/swimming/curriculum/results/curriculum-migration.json';
import {buildBatch,buildCompletedClass,buildReportCardClass,buildReportCards} from './completedPrint';
import {CURRENT_CURRICULUM_VERSION as NEW,PREVIOUS_CURRICULUM_VERSION as OLD} from '../../../workflows/swimming/curriculum/results/translate';
import type {ResultRecord,Results} from '../../../lib/api/results/results';

const LEVEL='Splash1',DATE='2026-09-04';
const oldSkills=Object.keys(previous.skills).filter(id=>id.startsWith(`${LEVEL}:`));
const oldCriteria=(skill:string)=>Object.keys(previous.criteria).filter(id=>id.startsWith(`${skill}:`));
const course={sourceId:'src',classId:'class-one',instructorId:'i',lessonDates:[DATE,'2026-09-11'],swimmers:[]};
const local={name:'Sam',level:'Splash 1',matchKey:'k',enrollmentId:'enr',course:{code:'1',name:'Splash 1',level:'Splash 1',startTime:'16:00',location:'Pool',instructor:'Pat',lessonDates:course.lessonDates,students:[]}};
const swimmers=[{enrollmentId:'enr',local}] as never;
let n=0;
const rec=(skill:string,ok:string[],over:Partial<ResultRecord>={}):ResultRecord=>{
 const results=oldCriteria(skill).map(subskillId=>({subskillId,status:ok.includes(subskillId)?'successful' as const:'not_yet' as const}));
 return {operationId:`o${n}`,sessionId:'s',datasetId:'d',classId:'class-one',enrollmentId:'enr',recordId:`r${n++}`,kind:'attempt',action:'upsert',baseRevision:0,lessonDate:DATE,curriculumVersion:OLD,payload:{skillId:skill,results},revision:1,deleted:false,success:results.every(r=>r.status==='successful'),updatedAt:'x',...over};
};
/** Varied old results: skills with 0..3 full successes, and every third skill with only its first criterion marked three times. */
const oldRecords=oldSkills.flatMap((skill,k)=>k%3===0?[0,1,2].map(()=>rec(skill,[oldCriteria(skill)[0]])):Array.from({length:k%4},()=>rec(skill,oldCriteria(skill))));
const data=(records:ResultRecord[]):Results=>({schemaVersion:1,records:[...records,{...rec('x',[]),kind:'attendance',recordId:'att',payload:{status:'present'},lessonDate:DATE,success:false}],history:[],conflicts:[]});

describe('completed print options',()=>{
 it('passes the options to the roster only when given',()=>{
  expect(buildCompletedClass({course,swimmers,data:data(oldRecords)})[0].roster.completed).not.toHaveProperty('options');
  expect(buildCompletedClass({course,swimmers,data:data(oldRecords)},{highlights:true,attendance:false})[0].roster.completed?.options).toEqual({highlights:true,attendance:false});
 });
});

describe('completed sheet header',()=>{
 it('prints the roster class time and location the Print page prints, and the start time when only a class package is loaded',()=>{
  const csv={...local,course:{...local.course,students:[{time:'04:00 PM - 04:30 PM',location:'Main Pool'}]}};
  const [item]=buildCompletedClass({course,swimmers:[{enrollmentId:'enr',local:csv}] as never,data:data(oldRecords)});
  expect([item.roster.time,item.roster.location]).toEqual(['04:00 PM - 04:30 PM','Main Pool']);
  const [pkg]=buildCompletedClass({course,swimmers,data:data(oldRecords)});
  expect([pkg.roster.time,pkg.roster.location]).toEqual(['16:00','Pool']);
 });
});

describe('a class whose results are all in the previous curriculum',()=>{
 it('prints the same completed sheet columns and level result as the old counts',()=>{
  const [item]=buildCompletedClass({course,swimmers,data:data(oldRecords)});
  const results=item.roster.students[0].results!;
  const expected:Record<string,number>={};
  for(const r of oldRecords)if(r.success)expected[r.payload.skillId!]=(expected[r.payload.skillId!]??0)+1;
  expect(results.successfulAttempts).toEqual(expected);
  expect(results.attendance).toEqual({[DATE]:'present'});
  expect(item.roster.completed?.curriculumVersion).toBeTruthy();
  expect(Object.keys(results.currentAttempts!).every(id=>id in current.skills)).toBe(true);
 });
 it('prints the same report card ticks for every unsplit, unmerged box',()=>{
  const [card]=buildReportCardClass({course,swimmers,data:data(oldRecords),session:'Fall 2026',curriculumVersion:NEW});
  // The previous rule, restated over old ids: 3 successful marks on a criterion, or 3 successful attempts of its skill.
  const skillOk=new Map<string,number>(),mark=new Map<string,number>();
  for(const r of oldRecords){if(r.success)skillOk.set(r.payload.skillId!,(skillOk.get(r.payload.skillId!)??0)+1);for(const c of r.payload.results!)if(c.status==='successful')mark.set(c.subskillId,(mark.get(c.subskillId)??0)+1);}
  const oldTicked=(id:string)=>(mark.get(id)??0)>=3||(skillOk.get(id.slice(0,id.lastIndexOf(':')))??0)>=3;
  let compared=0;
  for(const [y,rule] of Object.entries(migration.subskills)){
   const skill=y.slice(0,y.lastIndexOf(':')),from=migration.skills[skill as keyof typeof migration.skills];
   if(!y.startsWith(`${LEVEL}:`)||rule.from.length!==1||from.length!==1||from[0]!==skill||Object.values(migration.skills as Record<string,string[]>).filter(o=>o.includes(skill)).length!==1)continue;
   expect(card.marks.ticked.has(y),y).toBe(oldTicked(rule.from[0]));compared+=1;
  }
  expect(compared).toBeGreaterThan(10);
  expect(card.marks.ticked.size).toBeGreaterThan(0);
 });
 it('counts old and new results of one class together',()=>{
  const skill='Splash1:2',fresh={...rec(skill,[]),curriculumVersion:NEW,payload:{skillId:skill,results:Object.keys(current.criteria).filter(id=>id.startsWith(`${skill}:`)).map(subskillId=>({subskillId,status:'successful' as const}))},success:true};
  const records=[rec(skill,oldCriteria(skill)),{...fresh,recordId:'n1'},{...fresh,recordId:'n2'}];
  expect(buildCompletedClass({course,swimmers,data:data(records)})[0].roster.students[0].results!.successfulAttempts[skill]).toBe(3);
 });
 it('refuses a class with results only in unknown versions',()=>{
  const unknown={...data([]),records:oldRecords.map(r=>({...r,curriculumVersion:'templates-older'}))};
  expect(()=>buildCompletedClass({course,swimmers,data:unknown})).toThrow(/current or previous curriculum/);
 });
});

describe('report cards for a class with swimmers who cannot be printed',()=>{
 const named=(id:string,name:string,level:string)=>({enrollmentId:id,local:{...local,name,level,enrollmentId:id}});
 const mixed=[named('ok-1','Sam','Splash 1'),{enrollmentId:'ghost-0001-xyz'},named('priv','Pat','Splash Private'),named('ok-2','Alex','Splash 1')] as never;
 const input=(swimmers:unknown,over:Partial<Results>={})=>({course,swimmers:swimmers as never,data:{...data(oldRecords),...over},session:'Fall 2026',curriculumVersion:NEW});
 it('prints the swimmers it can and lists the others with a reason',()=>{
  const built=buildReportCards(input(mixed));
  expect(built.items.map(c=>c.participant)).toEqual(['Sam','Alex']);
  expect(built.skippedSwimmers.map(s=>[s.name,s.reason])).toEqual([['Unresolved student (ghost-00)','name not resolved yet'],['Pat','“Splash Private” is not a supported curriculum level']]);
  expect(buildReportCardClass(input(mixed))).toHaveLength(2);
 });
 it('skips a level that has no card scan',()=>{
  const built=buildReportCards(input([named('ok-1','Sam','Splash 1'),named('x','Zed','Splash 10')]));
  expect(built.items).toHaveLength(1);expect(built.skippedSwimmers).toHaveLength(1);expect(built.skippedSwimmers[0].name).toBe('Zed');
 });
 it('says why when nobody can be printed, with the swimmer’s own sentence when there is just one',()=>{
  expect(()=>buildReportCards(input([{enrollmentId:'ghost-0001'}]))).toThrow('Load and reconcile every student name before printing.');
  expect(()=>buildReportCards(input([named('priv','Pat','Splash Private')]))).toThrow('Choose a supported curriculum level for Pat.');
  expect(()=>buildReportCards(input([{enrollmentId:'a1'},named('priv','Pat','Splash Private')]))).toThrow(/No report cards can be printed: Unresolved student \(a1\) \(name not resolved yet\); Pat/);
  expect(()=>buildReportCards(input([]))).toThrow(/no swimmers/);
 });
 it('still refuses the whole class while a conflict is unresolved',()=>{
  const conflict={id:'c',operation:{...rec('x',[]),classId:'class-one'},current:null,resolved:false};
  expect(()=>buildReportCards(input(mixed,{conflicts:[conflict] as never}))).toThrow('Resolve this class’s conflicts before printing.');
  expect(()=>buildReportCards(input(mixed,{conflicts:[{...conflict,resolved:true}]}))).not.toThrow();
 });
 it('collects the skipped swimmers per class in a batch, and completed sheets keep refusing unresolved swimmers',()=>{
  const batch=buildBatch([{label:'A',...input(mixed)},{label:'B',...input([{enrollmentId:'g'}])}],buildReportCards);
  expect(batch.printed).toEqual(['A']);expect(batch.items).toHaveLength(2);expect(batch.skipped.map(s=>s.label)).toEqual(['B']);
  expect(batch.swimmers).toEqual([{label:'A',skipped:expect.arrayContaining([expect.objectContaining({name:'Pat'})])}]);
  expect(()=>buildCompletedClass({course,swimmers:mixed,data:data(oldRecords)})).toThrow('Load and reconcile every student name before printing.');
 });
});

describe('completion overrides',()=>{
 const override=(payload:ResultRecord['payload'],over:Partial<ResultRecord>={}):ResultRecord=>({...rec('x',[]),recordId:'outcome:enr',kind:'outcome',curriculumVersion:NEW,payload,success:false,...over});
 it('hands the saved override to the completed sheet and the report card, and nothing when it was cleared',()=>{
  const [item]=buildCompletedClass({course,swimmers,data:data([...oldRecords,override({pass:true,nextLevel:'Splash3'})])});
  expect(item.roster.students[0].results?.outcome).toEqual({pass:true,nextLevel:'Splash3'});
  expect(buildCompletedClass({course,swimmers,data:data([...oldRecords,override({hideResult:true})])})[0].roster.students[0].results?.outcome).toEqual({hideResult:true});
  const [card]=buildReportCards({course,swimmers,data:data([override({pass:true})]),session:'Fall',curriculumVersion:NEW}).items;
  expect(card.outcome).toEqual({pass:true});expect(card.marks.ticked.size).toBe(0);
  expect(buildCompletedClass({course,swimmers,data:data([...oldRecords,override({},{deleted:true,action:'delete'})])})[0].roster.students[0].results).not.toHaveProperty('outcome');
  expect(buildReportCards({course,swimmers,data:data([override({},{deleted:true,action:'delete'})]),session:'Fall',curriculumVersion:NEW}).items[0]).not.toHaveProperty('outcome');
 });
});
