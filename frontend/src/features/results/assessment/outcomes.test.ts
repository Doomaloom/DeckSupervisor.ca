import {describe,expect,it} from 'vitest';
import curriculum from '../../../workflows/swimming/curriculum/results/curriculum.json';
import {describeOutcome,hasCurriculumSkills,hasOutcome,levelName,outcomeLevels,outcomeOf,planOutcome,recommendedLevel,sameOutcome} from './outcomes';
import {acceptedProgress} from './progress';
import {CURRENT_CURRICULUM_VERSION as V,PREVIOUS_CURRICULUM_VERSION as OLD,successfulByCurrentSkill,toCurrentRecords} from '../../../workflows/swimming/curriculum/results/translate';
import {findOddities,type FixContext} from './oddities';
import {currentCardTicks,planCardMarks} from './cardMarking';
import {levelSkills,reportCardMarks} from '../../../workflows/swimming/report-cards/reportCards';
import type {ResultRecord} from '../../../lib/api/results/results';

let n=0;
const context:FixContext={sessionId:'s',datasetId:'d',lessonDates:['2026-09-11','2026-09-04'],curriculumVersion:V,now:()=>'2026-09-20T10:00:00Z',newId:()=>`id-${++n}`};
const outcome=(payload:ResultRecord['payload'],over:Partial<ResultRecord>={}):ResultRecord=>({operationId:'o',sessionId:'s',datasetId:'d',classId:'c',enrollmentId:'e',recordId:'outcome:e',kind:'outcome',action:'upsert',baseRevision:0,lessonDate:'2026-09-04',curriculumVersion:V,payload,revision:2,deleted:false,success:false,updatedAt:'x',...over});
const plan=(records:ResultRecord[],desired:Parameters<typeof planOutcome>[1]['desired'])=>planOutcome(records,{classId:'c',enrollmentId:'e',desired,context});

describe('completion overrides',()=>{
 it('checks skill availability against the same curriculum as the full editor',()=>{
  for(const level of [...outcomeLevels,'','Splash','Splash10X','BronzeStar']) {
   expect(hasCurriculumSkills(level)).toBe(levelSkills(level).length>0);
  }
 });
 it('names levels as the cards print them and offers every curriculum level, in course order, as a next level',()=>{
  expect(['Splash2A','LittleSplash3','ParentandTot1','TeenAdult2','SplashFitness','BronzeStar'].map(levelName)).toEqual(['Splash 2A','Little Splash 3','Parent and Tot 1','Adult/Teen 2','Splash Fitness','Bronze Star']);
  const levels=new Set(Object.keys(curriculum.skills).map(id=>id.split(':')[0]));
  expect(new Set(outcomeLevels)).toEqual(levels);expect(outcomeLevels.slice(0,4)).toEqual(['ParentandTot1','ParentandTot2','ParentandTot3','LittleSplash1']);
  expect(outcomeLevels).not.toContain('BronzeStar'); // the server only accepts curriculum levels
 });
 it('reads the saved override, ignoring a cleared (deleted) one and other swimmers',()=>{
  expect(outcomeOf([outcome({pass:true,nextLevel:'Splash4'})],'e')).toEqual({pass:true,nextLevel:'Splash4'});
  expect(outcomeOf([outcome({pass:true},{deleted:true,action:'delete'})],'e')).toEqual({});
  expect(outcomeOf([outcome({pass:true})],'other')).toEqual({});
  expect(describeOutcome({pass:true,nextLevel:'Splash4'})).toBe('Passed by the instructor · Recommended next level: Splash 4');
 });
 it('recommends the override, else the next level when complete or passed, else the same level',()=>{
  expect(recommendedLevel('Splash3',false)).toBe('Splash3');
  expect(recommendedLevel('Splash3',true)).toBe('Splash4');
  expect(recommendedLevel('Splash3',false,{pass:true})).toBe('Splash4');
  expect(recommendedLevel('Splash3',false,{nextLevel:'Splash6'})).toBe('Splash6');
  expect(recommendedLevel('Splash9',true)).toBe('BronzeStar');
 });
 it('plans one operation: a new record on the first lesson date, edits keep the record date and revision, clearing deletes',()=>{
  expect(plan([],{})).toBeNull();
  expect(plan([],{pass:true})).toMatchObject({recordId:'outcome:e',kind:'outcome',action:'upsert',baseRevision:0,lessonDate:'2026-09-04',classId:'c',enrollmentId:'e',curriculumVersion:V,payload:{pass:true}});
  const saved=outcome({pass:true},{lessonDate:'2026-09-11'});
  expect(plan([saved],{pass:true})).toBeNull();
  expect(plan([saved],{pass:true,nextLevel:'Splash5'})).toMatchObject({action:'upsert',baseRevision:2,lessonDate:'2026-09-11',payload:{pass:true,nextLevel:'Splash5'}});
  expect(plan([saved],{nextLevel:'Splash5'})?.payload).toEqual({nextLevel:'Splash5'});
  expect(plan([saved],{})).toMatchObject({action:'delete',baseRevision:2,lessonDate:'2026-09-11',payload:{}});
  const cleared=outcome({},{deleted:true,action:'delete',revision:3});
  expect(plan([cleared],{})).toBeNull();
  expect(plan([cleared],{nextLevel:'Splash2B'})).toMatchObject({action:'upsert',baseRevision:3,payload:{nextLevel:'Splash2B'}});
 });
});

describe('hideResult',()=>{
 it('is read, compared, described and counts as an override on its own, without passing or recommending',()=>{
  expect(outcomeOf([outcome({hideResult:true})],'e')).toEqual({hideResult:true});
  expect(outcomeOf([outcome({hideResult:true,pass:true})],'e')).toEqual({pass:true,hideResult:true});
  expect(sameOutcome({hideResult:true},{})).toBe(false);expect(sameOutcome({hideResult:true},{hideResult:true})).toBe(true);
  expect(hasOutcome({hideResult:true})).toBe(true);expect(hasOutcome({})).toBe(false);
  expect(describeOutcome({hideResult:true})).toBe('Result left off the attendance sheet');
  expect(recommendedLevel('Splash3',false,{hideResult:true})).toBe('Splash3');expect(recommendedLevel('Splash3',true,{hideResult:true})).toBe('Splash4');
 });
 it('plans an upsert when set alone, a delete when cleared alone, and keeps the other keys',()=>{
  expect(plan([],{hideResult:true})).toMatchObject({action:'upsert',baseRevision:0,payload:{hideResult:true}});
  const saved=outcome({hideResult:true});
  expect(plan([saved],{hideResult:true})).toBeNull();
  expect(plan([saved],{})).toMatchObject({action:'delete',baseRevision:2,payload:{}});
  expect(plan([saved],{pass:true,hideResult:true})?.payload).toEqual({pass:true,hideResult:true});
  expect(plan([outcome({pass:true,hideResult:true})],{pass:true})).toMatchObject({action:'upsert',payload:{pass:true}});
 });
});

describe('outcome records are not skill results anywhere',()=>{
 const skill='Splash1:1',criteria=Object.keys(curriculum.criteria).filter(id=>id.startsWith(`${skill}:`));
 const attempt=(i:number):ResultRecord=>({...outcome({}),recordId:`a${i}`,kind:'attempt',payload:{skillId:skill,createdAt:'2026-09-04T10:00:00Z',submittedAt:'2026-09-04T10:01:00Z',results:criteria.map(subskillId=>({subskillId,status:'successful' as const}))},success:true});
 const passed=outcome({pass:true,nextLevel:'Splash3'}),oldOutcome=outcome({pass:true},{curriculumVersion:OLD});
 it('passes through translation unchanged (in any version) and is never counted as an attempt or attendance',()=>{
  expect(toCurrentRecords([passed,oldOutcome])).toEqual([passed,oldOutcome]);
  expect(acceptedProgress([passed,oldOutcome]).size).toBe(0);
  expect(successfulByCurrentSkill([passed])).toEqual({});
  const marks=reportCardMarks([passed,attempt(1),attempt(2)],'Splash1',V);
  expect(marks.ticked.size).toBe(0);expect(marks.levelComplete).toBe(false);
  expect(currentCardTicks([passed,attempt(1),attempt(2),attempt(3)],'Splash1',V).size).toBe(criteria.length);
  expect(findOddities([passed],{classId:'c',enrollmentId:'e',curriculumVersion:V})).toEqual([]);
 });
 it('leaves the skill planner alone: no attempt is planned or changed for it',()=>{
  const p=planCardMarks({records:[passed],classId:'c',enrollmentId:'e',levelId:'Splash1',desired:new Set(criteria),context});
  expect(p.possible).toBe(true);expect(p.operations.every(o=>o.kind==='attempt'&&o.recordId!=='outcome:e')).toBe(true);
 });
});
