import {describe,expect,it} from 'vitest';
import {buildReportCardHtml,levelSkills,recommendedNextLevel,reportCardMarks,skillCriteria,type ReportCardMap} from './reportCards';
import curriculum from '../curriculum/results/curriculum.json';
import type {ResultRecord} from '../../../lib/api/results/results';

import {CURRENT_CURRICULUM_VERSION as V} from '../curriculum/results/translate';
let n=0;
const attempt=(skillId:string,results:[string,'successful'|'not_yet'][],success:boolean,over:Partial<ResultRecord>={}):ResultRecord=>({operationId:`op${n}`,sessionId:'s',datasetId:'d',classId:'c',enrollmentId:'e',recordId:`r${n++}`,kind:'attempt',action:'upsert',baseRevision:0,lessonDate:'2026-09-04',curriculumVersion:V,payload:{skillId,results:results.map(([subskillId,status])=>({subskillId,status}))},revision:1,deleted:false,success,updatedAt:'',...over});
const map:ReportCardMap={level:'Splash1',images:{outside:'splash-1-outside.jpg',inside:'splash-1-inside.jpg'},
 fields:{participant:{page:'outside',x:76,y:72},instructor:{page:'outside',x:76,y:77},date:{page:'outside',x:74,y:82},session:{page:'outside',x:87,y:82}},
 nextLevel:[{level:'Splash1',page:'outside',x:36.7,y:20.3},{level:'Splash2A',page:'outside',x:36.7,y:24.3}],
 criteria:{'Splash1:1:1':{page:'inside',x:4.1,y:13.5},'Splash1:1:2':{page:'inside',x:4.2,y:16.8},'Splash1:2:1':{page:'inside',x:4.2,y:20}}};

describe('curriculum indexes',()=>{
 it('preserves every level and skill in card order, including similarly numbered skills',()=>{
  const skills=Object.keys(curriculum.skills),criteria=Object.keys(curriculum.criteria);
  for(const level of new Set(skills.map(id=>id.split(':')[0]))){
   expect(levelSkills(level)).toEqual(skills.filter(id=>id.startsWith(level+':')));
  }
  for(const skill of skills){
   expect(skillCriteria(skill)).toEqual(criteria.filter(id=>id.startsWith(skill+':')));
  }
  expect(levelSkills('Unknown')).toEqual([]);
  expect(skillCriteria('Splash1:999')).toEqual([]);
 });
 it('keeps caller mutations out of later marks and print jobs',()=>{
  const skills=levelSkills('Splash1'),criteria=skillCriteria('Splash1:1');
  skills.length=0;
  criteria.length=0;
  expect(levelSkills('Splash1')).toContain('Splash1:1');
  expect(skillCriteria('Splash1:1')).toContain('Splash1:1:1');
  expect(reportCardMarks([1,2,3].map(()=>attempt('Splash1:1',[],true)),'Splash1',V).ticked.has('Splash1:1:1')).toBe(true);
 });
});

describe('reportCardMarks',()=>{
 it('ticks a criterion after three successful marks and every criterion of a skill with three successful attempts',()=>{
  const twice=[1,2].map(()=>attempt('Splash1:1',[['Splash1:1:1','successful'],['Splash1:1:2','not_yet']],false));
  const third=attempt('Splash1:1',[['Splash1:1:1','successful'],['Splash1:1:2','not_yet']],false);
  expect([...reportCardMarks(twice,'Splash1',V).ticked]).toEqual([]);
  expect([...reportCardMarks([...twice,third],'Splash1',V).ticked]).toEqual(['Splash1:1:1']);
  const jumps=[1,2,3].map(()=>attempt('Splash1:2',[['Splash1:2:1','successful']],true));
  const marks=reportCardMarks(jumps,'Splash1',V);
  expect(marks.ticked.has('Splash1:2:1')).toBe(true);expect([...marks.completeSkills]).toEqual(['Splash1:2']);expect(marks.levelComplete).toBe(false);
 });
 it('ignores deleted attempts, other curriculum versions, other levels and attendance',()=>{
  const ok=(over:Partial<ResultRecord>)=>attempt('Splash1:2',[['Splash1:2:1','successful']],true,over);
  const marks=reportCardMarks([ok({}),ok({}),ok({deleted:true}),ok({curriculumVersion:'old'}),attempt('Splash2A:1',[['Splash2A:1:1','successful']],true),{...ok({}),kind:'attendance'}],'Splash1',V);
  expect(marks.ticked.size).toBe(0);
 });
 it('completes the level only when every skill has three successful attempts',()=>{
  const all=levelSkills('Splash1').flatMap(s=>[1,2,3].map(()=>attempt(s,[],true)));
  expect(reportCardMarks(all,'Splash1',V).levelComplete).toBe(true);
  expect(reportCardMarks(all.slice(1),'Splash1',V).levelComplete).toBe(false);
 });
});

describe('recommendedNextLevel',()=>{
 it('recommends the next level after a complete level and the same level otherwise',()=>{
  expect(recommendedNextLevel(map,true)?.level).toBe('Splash2A');
  expect(recommendedNextLevel(map,false)?.level).toBe('Splash1');
 });
});

describe('linked extra boxes',()=>{
 it('ticks a box with no criterion of its own when all, or any, of its linked criteria are ticked',()=>{
  const linkedMap:ReportCardMap={...map,extraBoxes:[{page:'inside',x:50,y:50,label:'roll back to front',ticksWith:['Splash1:1:1','Splash1:1:2']},{page:'outside',x:4,y:38,label:'Water Smart participation',ticksWith:['Splash1:1:1','Splash1:2:1'],match:'any'},{page:'inside',x:9,y:9,label:'unlinked'}]};
  const html=(ticked:string[])=>new DOMParser().parseFromString(buildReportCardHtml([{map:linkedMap,participant:'A',instructor:'B',date:'',session:'',marks:{ticked:new Set(ticked),completeSkills:new Set(),levelComplete:false}}],{paper:'preprinted',imageBase:'',title:''}),'text/html');
  expect([...html(['Splash1:1:1']).querySelectorAll('[data-linked]')].map(e=>e.getAttribute('data-linked'))).toEqual(['Splash1:1:1 Splash1:2:1']);
  expect(html(['Splash1:1:1','Splash1:1:2']).querySelectorAll('[data-linked]')).toHaveLength(2);
  expect(html([]).querySelectorAll('[data-linked]')).toHaveLength(0);
 });
});

describe('highlights',()=>{
 it('highlights unticked criteria, unticked linked boxes and unfinished skill headings, and nothing when switched off',()=>{
  const hlMap:ReportCardMap={...map,criteria:{'Splash1:1:1':{page:'inside',x:4,y:13,highlight:{x:3,y:12,w:20,h:2}},'Splash1:1:2':{page:'inside',x:4,y:17,highlight:{x:3,y:16,w:20,h:4}},'Splash1:2:1':{page:'inside',x:4,y:20,highlight:{x:3,y:19,w:20,h:2}}},
   skills:{'Splash1:1':[{page:'inside',x:3,y:9,w:22,h:2},{page:'inside',x:40,y:9,w:22,h:2}],'Splash1:2':{page:'inside',x:3,y:18,w:22,h:1}},
   extraBoxes:[{page:'inside',x:50,y:50,label:'twin',ticksWith:['Splash1:1:2'],highlight:{x:49,y:49,w:20,h:2}}]};
  const doc=(ticked:string[],highlight=true)=>new DOMParser().parseFromString(buildReportCardHtml([{map:hlMap,participant:'A',instructor:'B',date:'',session:'',marks:{ticked:new Set(ticked),completeSkills:new Set(),levelComplete:false}}],{paper:'blank',imageBase:'',title:'',highlight}),'text/html');
  const d=doc(['Splash1:1:1','Splash1:2:1']);
  expect([...d.querySelectorAll('[data-hl-criterion]')].map(e=>e.getAttribute('data-hl-criterion'))).toEqual(['Splash1:1:2']);
  expect([...d.querySelectorAll('[data-hl-skill]')].map(e=>e.getAttribute('data-hl-skill'))).toEqual(['Splash1:1','Splash1:1']);
  expect(d.querySelectorAll('[data-hl-linked]')).toHaveLength(1);
  expect((d.querySelector('[data-hl-criterion]') as HTMLElement).style.height).toBe('4%');
  expect(doc(['Splash1:1:1','Splash1:1:2','Splash1:2:1']).querySelectorAll('.rc-hl')).toHaveLength(0);
  expect(doc([],false).querySelectorAll('.rc-hl')).toHaveLength(0);
  expect(doc([]).querySelector('style')!.textContent).toContain('print-color-adjust:exact');
 });
});

describe('buildReportCardHtml',()=>{
 const card={map,participant:'Ana <O’Neil>',instructor:'Cleo',date:'2025-06-17',session:'Spring 2025',marks:{ticked:new Set(['Splash1:1:2']),completeSkills:new Set<string>(),levelComplete:false}};
 it('prints outside then inside as landscape pages with the scan, fields, ticked boxes and the next level',()=>{
  const doc=new DOMParser().parseFromString(buildReportCardHtml([card,card],{paper:'blank',imageBase:'/report-cards/',title:'Report cards'}),'text/html');
  expect([...doc.querySelectorAll('.rc-page')].map(p=>p.getAttribute('data-side'))).toEqual(['outside','inside','outside','inside']);
  expect(doc.querySelector('style')!.textContent).toContain('size:11in 8.5in');
  const outside=doc.querySelector('.rc-page[data-side="outside"]')!,inside=doc.querySelector('.rc-page[data-side="inside"]')!;
  expect(outside.querySelector('img')!.getAttribute('src')).toBe('/report-cards/splash-1-outside.jpg');
  expect(outside.querySelector('[data-field="participant"]')!.textContent).toBe('Ana <O’Neil>');
  expect(outside.querySelector('[data-next-level]')!.getAttribute('data-next-level')).toBe('Splash1');
  expect([...inside.querySelectorAll('[data-criterion]')].map(t=>t.getAttribute('data-criterion'))).toEqual(['Splash1:1:2']);
  expect((inside.querySelector('[data-criterion]') as HTMLElement).style.left).toBe('4.2%');
 });
 it('leaves the scan out for pre-printed cards',()=>{
  const doc=new DOMParser().parseFromString(buildReportCardHtml([card],{paper:'preprinted',imageBase:'/report-cards/',title:'x'}),'text/html');
  expect(doc.querySelectorAll('img')).toHaveLength(0);expect(doc.querySelectorAll('.rc-tick')).toHaveLength(2);
 });
});

describe('content options',()=>{
 const card={map,participant:'Ana',instructor:'Cleo',date:'2025-06-17',session:'Spring 2025',marks:{ticked:new Set(['Splash1:1:2']),completeSkills:new Set<string>(),levelComplete:false}};
 const doc=(o:object={})=>new DOMParser().parseFromString(buildReportCardHtml([card,card],{paper:'preprinted',imageBase:'',title:'x',...o}),'text/html');
 it('prints both pages and the ticks by default, exactly as with the options spelled out',()=>{
  const html=(o:object)=>buildReportCardHtml([card,card],{paper:'blank',imageBase:'/r/',title:'x',...o});
  expect(html({frontPage:true,checkMarks:true,highlight:false})).toBe(html({}));
  expect(doc().querySelectorAll('.rc-page')).toHaveLength(4);
 });
 it('prints only the inside pages when frontPage is off',()=>{
  const d=doc({frontPage:false});
  expect([...d.querySelectorAll('.rc-page')].map(p=>p.getAttribute('data-side'))).toEqual(['inside','inside']);
  expect(d.querySelectorAll('[data-criterion]')).toHaveLength(2);
 });
 it('prints no ticks when checkMarks is off but keeps the fields',()=>{
  const d=doc({checkMarks:false});
  expect(d.querySelectorAll('.rc-tick')).toHaveLength(0);
  expect(d.querySelectorAll('[data-field]')).toHaveLength(8);
  expect(doc({checkMarks:false,frontPage:false}).querySelectorAll('.rc-page')).toHaveLength(2);
 });
 it('moves and stretches each side by the alignment, and leaves the sheet untouched without one',()=>{
  const sheets=(o:object)=>[...doc(o).querySelectorAll('.rc-page')].slice(0,2).map(p=>p.querySelector('.rc-sheet')!.getAttribute('style'));
  expect(sheets({})).toEqual([null,null]);
  expect(sheets({align:{frontX:0,frontY:0,insideX:0,insideY:0,stretch:100}})).toEqual([null,null]);
  expect(sheets({align:{frontX:0,frontY:1.5,insideX:-0.5,insideY:0,stretch:100.6}})).toEqual(['transform:translate(0mm,1.5mm) scaleX(1.006)','transform:translate(-0.5mm,0mm) scaleX(1.006)']);
 });
});

describe('completion overrides on the card',()=>{
 const marks={ticked:new Set(['Splash1:1:1']),completeSkills:new Set<string>(),levelComplete:false};
 const doc=(outcome?:{pass?:boolean;nextLevel?:string},m:ReportCardMap=map,checkMarks=true)=>new DOMParser().parseFromString(buildReportCardHtml([{map:m,participant:'A',instructor:'B',date:'',session:'',marks,...(outcome?{outcome}:{})}],{paper:'preprinted',imageBase:'',title:'',checkMarks}),'text/html');
 const next=(d:Document)=>[...d.querySelectorAll<HTMLElement>('[data-next-level]')].map(e=>e.dataset.nextLevel);
 const text=(d:Document)=>[...d.querySelectorAll<HTMLElement>('[data-next-level-text]')].map(e=>[e.dataset.nextLevelText,e.textContent,e.getAttribute('style')]);
 const criteria=(d:Document)=>[...d.querySelectorAll<HTMLElement>('[data-criterion]')].map(e=>e.dataset.criterion);
 it('a pass ticks the next level box but no skill box that was not earned',()=>{
  expect(next(doc())).toEqual(['Splash1']);
  const passed=doc({pass:true});
  expect(next(passed)).toEqual(['Splash2A']);expect(criteria(passed)).toEqual(['Splash1:1:1']);expect(text(passed)).toEqual([]);
 });
 it('an overridden next level ticks its box when the card prints one (matching card spelling), otherwise writes its name below the boxes and ticks nothing',()=>{
  expect(next(doc({nextLevel:'Splash1'}))).toEqual(['Splash1']);
  expect(next(doc({pass:true,nextLevel:'Splash1'}))).toEqual(['Splash1']);
  const skip=doc({nextLevel:'Splash4'});
  expect(next(skip)).toEqual([]);
  expect(text(skip)).toEqual([['Splash4','Splash 4','left:35.5%;top:30.3%']]); // last box 36.7/24.3, boxes 4 apart: 1.5 spacings lower
  expect(skip.querySelector('[data-next-level-text]')?.closest('[data-side]')?.getAttribute('data-side')).toBe('outside');
  expect(skip.querySelector('[data-next-level-text]')?.classList.contains('rc-field')).toBe(true); // written like the name and date
  const bronze:ReportCardMap={...map,level:'Splash9',nextLevel:[{level:'Splash9',page:'outside',x:38,y:22},{level:'Bronze Star',page:'outside',x:38,y:26}]};
  expect(next(doc({nextLevel:'BronzeStar'},bronze))).toEqual(['Bronze Star']);
 });
 it('prints no written level without check marks, and nothing on a card without next level boxes',()=>{
  expect(text(doc({nextLevel:'Splash4'},map,false))).toEqual([]);expect(next(doc({pass:true},map,false))).toEqual([]);
  const none=doc({nextLevel:'Splash4'},{...map,nextLevel:[]});
  expect(text(none)).toEqual([]);expect(next(none)).toEqual([]);
 });
});
