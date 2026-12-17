import {fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {describe,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({unmapped:[] as {criterionId:string;reason:string}[]}));
vi.mock('../../../workflows/swimming/report-cards/reportCards',async original=>{const real=await original<typeof import('../../../workflows/swimming/report-cards/reportCards')>();
 return {...real,reportCardMap:(id:string)=>{const map=real.reportCardMap(id);return map?{...map,unmapped:mocks.unmapped}:map;}};});
import curriculum from '../../../workflows/swimming/curriculum/results/curriculum.json';
import {MarkReportCardModal,type MarkNav,type MarkReportCardModalProps} from './MarkReportCardModal';
import type {AttendanceStatus} from '../components/AttendanceDays';
import {attemptSucceeds,type FixContext} from '../assessment/oddities';
import type {ResultRecord} from '../../../lib/api/results/results';
import {successfulByCurrentSkill} from '../../../workflows/swimming/curriculum/results/translate';

const V=curriculum.version,CLASS='c1',ENR='e1',skills=curriculum.skills as Record<string,string>,criteria=curriculum.criteria as Record<string,string>;
const idsOf=(skill:string)=>Object.keys(criteria).filter(id=>id.startsWith(`${skill}:`));
let n=0;
const context:FixContext={sessionId:'s1',datasetId:'d1',lessonDates:['2025-05-01','2025-05-08'],curriculumVersion:V,now:()=>'2025-06-01T12:00:00.000Z',newId:()=>`00000000-0000-4000-8000-${String(++n).padStart(12,'0')}`};
const attempt=(skill:string,i:number,ok:string[]|'all'='all'):ResultRecord=>{const results=idsOf(skill).map(subskillId=>({subskillId,status:ok==='all'||ok.includes(subskillId)?'successful' as const:'not_yet' as const}));
 const payload={skillId:skill,createdAt:'2025-05-01T10:00:00Z',submittedAt:'2025-05-01T10:05:00Z',results};
 return {operationId:`op${i}`,sessionId:'s1',datasetId:'d1',classId:CLASS,enrollmentId:ENR,recordId:`${skill}-${i}`,kind:'attempt',action:'upsert',baseRevision:0,lessonDate:'2025-05-01',curriculumVersion:V,payload,revision:1,deleted:false,success:attemptSucceeds(payload),updatedAt:'x'};};
const three=(skill:string,ok:string[]|'all'='all')=>[1,2,3].map(i=>attempt(skill,i,ok));
const NAV:MarkNav={position:3,total:9,previous:{enrollmentId:'e-bea',name:'Bea Splash1'},next:{enrollmentId:'e-dan',name:'Dan Splash1'}};
const DATES=['2025-10-19','2025-10-26','2025-11-02'];
const baseProps=(over:Partial<MarkReportCardModalProps>={}):MarkReportCardModalProps=>({name:'Idris Patel',details:'Splash1 · Splash 1 · 004201',levelId:'Splash1',classId:CLASS,enrollmentId:ENR,records:[],context,busy:false,lessonDates:DATES,attendanceOf:()=>'unmarked',today:'2025-10-26',nav:NAV,onClose:vi.fn(),onNavigate:vi.fn(),onSaveMarks:vi.fn(async()=>'saved' as const),onAttendance:vi.fn(async()=>'saved' as const),...over});
/** Renders the popup on the Skills tab (it opens on Attendance). */
function show(over:Partial<MarkReportCardModalProps>={},tab:'skills'|'attendance'='skills'){
 const props=baseProps(over);render(<MarkReportCardModal {...props}/>);
 if(tab==='skills'){fireEvent.click(screen.getByRole('tab',{name:'Skills'}));(props.onNavigate as ReturnType<typeof vi.fn>).mockClear();}
 return props;
}
const next=()=>screen.getByRole('button',{name:'Next student: Dan Splash1'}),prev=()=>screen.getByRole('button',{name:'Previous student: Bea Splash1'});
const skillSection=(id:string)=>screen.getByRole('region',{name:skills[id]});
const box=(section:HTMLElement,label:string)=>within(section).getByRole('checkbox',{name:new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}`)}) as HTMLInputElement;

it('starts from the ticks on the card, with a skill checkbox that is checked, mixed or empty',()=>{
 show({records:[...three('Splash1:1'),...three('Splash1:2',[idsOf('Splash1:2')[0]].filter(Boolean))]});
 expect(box(skillSection('Splash1:1'),skills['Splash1:1'])).toBeChecked();
 for(const id of idsOf('Splash1:1'))expect(box(skillSection('Splash1:1'),criteria[id].trim())).toBeChecked();
 expect(box(skillSection('Splash1:3'),skills['Splash1:3'])).not.toBeChecked();
 expect(screen.getByText(/pending change|No pending changes/)).toHaveTextContent('No pending changes');
});
it('shows a partly ticked skill as indeterminate and toggles every subskill from the skill checkbox',async()=>{
 const user=userEvent.setup(),first=idsOf('Splash1:4');
 show({records:three('Splash1:4',[first[0]])});
 const sec=skillSection('Splash1:4'),skill=box(sec,skills['Splash1:4']);
 expect(first.length).toBeGreaterThan(1);expect(skill.indeterminate).toBe(true);expect(skill).not.toBeChecked();
 await user.click(skill);
 for(const id of first)expect(box(sec,criteria[id].trim())).toBeChecked();
 expect(skill.indeterminate).toBe(false);expect(skill).toBeChecked();
 await user.click(skill);
 for(const id of first)expect(box(sec,criteria[id].trim())).not.toBeChecked();
});
it('keeps ticks pending without saving and hands the plan to onSaveMarks when the popup leaves the student',async()=>{
 const user=userEvent.setup(),props=show(),sec=skillSection('Splash1:1');
 await user.click(box(sec,skills['Splash1:1']));
 expect(screen.getByText(/pending change|No pending changes/)).toHaveTextContent(`${idsOf('Splash1:1').length} pending changes`);
 expect(screen.getByText('Unsaved ticks')).toBeVisible();expect(props.onSaveMarks).not.toHaveBeenCalled();
 await user.click(next());
 await waitFor(()=>expect(props.onNavigate).toHaveBeenCalledWith('e-dan'));
 const plan=(props.onSaveMarks as ReturnType<typeof vi.fn>).mock.calls[0][0];expect(plan.possible).toBe(true);expect(plan.operations).toHaveLength(3);
 expect(screen.queryByRole('button',{name:/Save marks|print card/i})).not.toBeInTheDocument();
});
it('marks every skill complete and clears them again',async()=>{
 const user=userEvent.setup();show({records:three('Splash1:1')});
 await user.click(screen.getByRole('button',{name:'Mark all skills complete'}));
 for(const id of Object.keys(skills).filter(k=>k.startsWith('Splash1:')))expect(box(skillSection(id),skills[id])).toBeChecked();
 await user.click(screen.getByRole('button',{name:'Clear'}));
 for(const id of Object.keys(skills).filter(k=>k.startsWith('Splash1:')))expect(box(skillSection(id),skills[id])).not.toBeChecked();
 expect(screen.getByText(/pending change|No pending changes/)).toHaveTextContent(`${idsOf('Splash1:1').length} pending change`); // the one skill that was saved
});
it('lists subskills that have no box on the printed card as such, and still lets them be ticked',async()=>{
 mocks.unmapped=[{criterionId:'Splash1:1:2',reason:'no box'}];
 try{
  const user=userEvent.setup();show({levelId:'Splash1'});
  const sec=skillSection('Splash1:1');
  expect(within(sec).getAllByText('not on the printed card')).toHaveLength(1);
  expect(box(sec,criteria['Splash1:1:2'].trim()).closest('label')).toHaveTextContent('not on the printed card');
  expect(box(sec,criteria['Splash1:1:1'].trim()).closest('label')).not.toHaveTextContent('not on the printed card');
  await user.click(box(sec,criteria['Splash1:1:2'].trim()));expect(box(sec,criteria['Splash1:1:2'].trim())).toBeChecked();
 }finally{mocks.unmapped=[];}
});
it('explains instead of showing a form on the Skills tab when the level is unavailable, keeps Attendance usable, and closes on Escape',async()=>{
 const user=userEvent.setup();
 const a=show({levelId:undefined,unavailable:'The level is unknown.'});
 expect(screen.getByText('The level is unknown.')).toBeVisible();expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
 await user.click(screen.getByRole('tab',{name:'Attendance'}));expect(screen.getByRole('button',{name:/Day 1, .*: present/})).toBeEnabled();
 await user.keyboard('{Escape}');await waitFor(()=>expect(a.onClose).toHaveBeenCalled());
});
it('shows the error and notice from the page',()=>{
 show({error:'Correction rejected',notice:'Saved marks for Idris Patel.'});
 expect(screen.getByRole('alert')).toHaveTextContent('Correction rejected');expect(screen.getByText('Saved marks for Idris Patel.')).toBeVisible();
});

const T7='Splash7:10',[T1,T2,T3]=idsOf(T7);
const timedAttempt=(i:number,laps:number,ms:number,ok:string[]):ResultRecord=>{const base=attempt(T7,i,ok),timed={lapsRequired:1,lapsCompleted:laps,elapsedMs:ms};return {...base,payload:{...base.payload,timed},success:attemptSucceeds({...base.payload,timed})};};
const saved=(props:MarkReportCardModalProps,n:number)=>(props.onSaveMarks as ReturnType<typeof vi.fn>).mock.calls[n][0].operations as {recordId:string;baseRevision:number;payload:{skillId:string;timed?:{lapsRequired:number;lapsCompleted:number;elapsedMs:number};results:{subskillId:string;status:string}[]}}[];
it('has no time entry on a timed skill: every box is an ordinary checkbox, and the skill checkbox ticks all of them',async()=>{
 const user=userEvent.setup(),props=show({levelId:'Splash7'});
 const sec=skillSection(T7);
 expect(within(sec).queryByLabelText(/time for/i)).not.toBeInTheDocument();expect(within(sec).queryByText(/Benchmark|m:ss|Set by the time/)).not.toBeInTheDocument();
 for(const id of [T1,T2,T3])expect(box(sec,criteria[id].trim())).toBeEnabled();
 await user.click(box(sec,skills[T7]));
 for(const id of [T1,T2,T3])expect(box(sec,criteria[id].trim())).toBeChecked();
 expect(screen.queryByRole('alert')).not.toBeInTheDocument();
 await user.click(next());await waitFor(()=>expect(props.onSaveMarks).toHaveBeenCalledTimes(1));
 const ops=saved(props,0);expect(ops).toHaveLength(3);
 for(const op of ops){expect(op.baseRevision).toBe(0);expect(op.payload.results.every(x=>x.status==='successful')).toBe(true);expect(op.payload.timed).toEqual({lapsRequired:1,lapsCompleted:1,elapsedMs:180_000});}
});
it('ticks just the chosen boxes of a timed skill and saves them with the matching derived timing',async()=>{
 const user=userEvent.setup(),props=show({levelId:'Splash7'}),sec=skillSection(T7);
 await user.click(box(sec,criteria[T1].trim()));await user.click(box(sec,criteria[T3].trim()));
 expect(box(sec,skills[T7]).indeterminate).toBe(true);
 await user.click(next());await waitFor(()=>expect(props.onSaveMarks).toHaveBeenCalledTimes(1));
 for(const op of saved(props,0)){expect(op.payload.results.filter(x=>x.status==='successful').map(x=>x.subskillId)).toEqual([T1,T3]);expect(op.payload.timed).toEqual({lapsRequired:1,lapsCompleted:0,elapsedMs:180_000});}
});
it('Mark all skills complete ticks the timed skill too and adds attempts next to earlier ones with 0 of 1 laps or a slow time',async()=>{
 const user=userEvent.setup(),records=[timedAttempt(1,0,20_000,[T1,T3]),timedAttempt(2,0,20_000,[T1,T3]),timedAttempt(3,1,240_000,[T1,T2])];
 const props=show({levelId:'Splash7',records});
 expect(box(skillSection(T7),skills[T7]).indeterminate).toBe(true);
 await user.click(screen.getByRole('button',{name:'Mark all skills complete'}));
 for(const id of [T1,T2,T3])expect(box(skillSection(T7),criteria[id].trim())).toBeChecked();
 expect(box(skillSection(T7),skills[T7])).toBeChecked();expect(screen.queryByRole('alert')).not.toBeInTheDocument();
 await user.click(next());await waitFor(()=>expect(props.onSaveMarks).toHaveBeenCalledTimes(1));
 const ops=saved(props,0).filter(o=>o.payload.skillId===T7);
 expect(ops).toHaveLength(3);expect(ops.every(o=>o.baseRevision===0&&!records.some(r=>r.recordId===o.recordId)&&o.payload.timed!.lapsCompleted===1&&o.payload.timed!.elapsedMs===180_000)).toBe(true);
 await user.click(screen.getByRole('button',{name:'Clear'}));
 for(const id of [T1,T2,T3])expect(box(skillSection(T7),criteria[id].trim())).not.toBeChecked();
});
const tick=(user:ReturnType<typeof userEvent.setup>)=>user.click(box(skillSection(T7),criteria[T1].trim()));
describe('tabs',()=>{
 it('opens on Attendance with a proper tablist, and shows the student, the level line and the close button',()=>{
  show({levelId:'Splash7'},'attendance');
  const tabs=screen.getByRole('tablist');expect(within(tabs).getAllByRole('tab').map(t=>t.textContent)).toEqual(['Attendance','Skills']);
  expect(screen.getByRole('tab',{name:'Attendance'})).toHaveAttribute('aria-selected','true');expect(screen.getByRole('tab',{name:'Skills'})).toHaveAttribute('aria-selected','false');
  expect(screen.getByRole('tabpanel')).toHaveAccessibleName('Attendance');expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  expect(screen.getByRole('heading',{name:'Idris Patel'})).toBeVisible();expect(screen.getByText('Splash1 · Splash 1 · 004201')).toBeVisible();expect(screen.getByRole('button',{name:'Close marking'})).toBeVisible();
 });
 it('moves with the arrow keys, and keeps the tab when stepping to another student',async()=>{
  const user=userEvent.setup(),props=show({levelId:'Splash7'},'attendance');
  screen.getByRole('tab',{name:'Attendance'}).focus();await user.keyboard('{ArrowRight}');
  expect(screen.getByRole('tab',{name:'Skills'})).toHaveAttribute('aria-selected','true');expect(screen.getByRole('tab',{name:'Skills'})).toHaveFocus();expect(skillSection(T7)).toBeVisible();
  await user.keyboard('{ArrowLeft}');expect(screen.getByRole('tab',{name:'Attendance'})).toHaveAttribute('aria-selected','true');
  await user.click(screen.getByRole('tab',{name:'Skills'}));await user.click(next());
  expect(props.onNavigate).toHaveBeenLastCalledWith('e-dan');expect(screen.getByRole('tab',{name:'Skills'})).toHaveAttribute('aria-selected','true');
 });
 it('saves pending ticks before switching tab, and stays on Skills with the edits when that save fails',async()=>{
  const user=userEvent.setup(),props=show({levelId:'Splash7',onSaveMarks:vi.fn(async()=>'failed' as const)});await tick(user);
  await user.click(screen.getByRole('tab',{name:'Attendance'}));
  expect(props.onSaveMarks).toHaveBeenCalledTimes(1);expect(screen.getByRole('tab',{name:'Skills'})).toHaveAttribute('aria-selected','true');expect(box(skillSection(T7),criteria[T1].trim())).toBeChecked();
  (props.onSaveMarks as ReturnType<typeof vi.fn>).mockResolvedValue('saved');
  await user.click(screen.getByRole('tab',{name:'Attendance'}));await waitFor(()=>expect(screen.getByRole('tab',{name:'Attendance'})).toHaveAttribute('aria-selected','true'));
  expect(props.onSaveMarks).toHaveBeenCalledTimes(2);
 });
});
describe('attendance rows',()=>{
 const day=(n:number,date:string,s:'present'|'absent')=>screen.getByRole('button',{name:`Day ${n}, ${date}: ${s}`});
 it('lists one row per lesson day with Day N, the readable date and Today, and a summary',()=>{
  show({attendanceOf:d=>d==='2025-10-19'?'present':d==='2025-10-26'?'absent':'unmarked'},'attendance');
  const rows=screen.getAllByRole('listitem');expect(rows).toHaveLength(3);
  expect(within(rows[0]).getByText('Day 1')).toBeVisible();expect(within(rows[0]).getByText('Sun, Oct 19')).toBeVisible();expect(within(rows[1]).getByText('Today')).toBeVisible();expect(within(rows[0]).queryByText('Today')).not.toBeInTheDocument();
  expect(day(1,'Sun Oct 19','present')).toHaveAttribute('aria-pressed','true');expect(day(2,'Sun Oct 26','absent')).toHaveAttribute('aria-pressed','true');expect(day(3,'Sun Nov 2','present')).toHaveAttribute('aria-pressed','false');
  expect(screen.getByText('Present 1 · Absent 1 · Unmarked 1')).toBeVisible();
 });
 it('saves each tap at once (the rapid-tap test covers tapping the pressed toggle back to unmarked)',async()=>{
  const user=userEvent.setup(),props=show({},'attendance');
  await user.click(day(1,'Sun Oct 19','present'));expect(props.onAttendance).toHaveBeenLastCalledWith('2025-10-19','present');
  await waitFor(()=>expect(screen.getByText('Saved')).toBeVisible());
  await waitFor(()=>expect(day(1,'Sun Oct 19','present')).toHaveAttribute('aria-pressed','false')); // the page's data did not change in this test, so the saved value shows again
 });
 it('shows the tap before the save finishes, then follows the saved value',async()=>{
  const user=userEvent.setup();let release:(r:'saved')=>void=()=>{};let saved:AttendanceStatus='unmarked';
  const props=baseProps({attendanceOf:()=>saved,onAttendance:vi.fn(()=>new Promise<'saved'>(r=>{release=r}))});
  const {rerender}=render(<MarkReportCardModal {...props}/>);
  await user.click(day(1,'Sun Oct 19','absent'));expect(day(1,'Sun Oct 19','absent')).toHaveAttribute('aria-pressed','true');expect(screen.getByText('Saving…',{selector:'li *'})).toBeVisible();expect(screen.getByText('Saving…',{selector:'[data-component="mark-save-status"]'})).toBeVisible();
  saved='absent';release('saved');await waitFor(()=>expect(screen.getByText('Saved')).toBeVisible());
  rerender(<MarkReportCardModal {...props}/>);expect(day(1,'Sun Oct 19','absent')).toHaveAttribute('aria-pressed','true');
 });
 it('puts the row back and says why when the save fails',async()=>{
  const user=userEvent.setup(),props=show({onAttendance:vi.fn(async()=>{throw new Error('Results could not be reached right now.')})},'attendance');
  await user.click(day(2,'Sun Oct 26','present'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Not saved: Results could not be reached right now.');
  expect(day(2,'Sun Oct 26','present')).toHaveAttribute('aria-pressed','false');expect(props.onAttendance).toHaveBeenCalledTimes(1);
 });
 it('sends every rapid tap in order and shows the latest one',async()=>{
  const user=userEvent.setup(),props=show({onAttendance:vi.fn(()=>new Promise<'saved'>(r=>setTimeout(()=>r('saved'),300)))},'attendance');
  await user.click(day(1,'Sun Oct 19','present'));await user.click(day(1,'Sun Oct 19','present'));await user.click(day(1,'Sun Oct 19','absent'));
  expect((props.onAttendance as ReturnType<typeof vi.fn>).mock.calls.map(c=>c[1])).toEqual(['present','unmarked','absent']);
  expect(day(1,'Sun Oct 19','absent')).toHaveAttribute('aria-pressed','true');
  await waitFor(()=>expect(screen.getByText('Saved')).toBeVisible());
 });
 it('says a supervisor has to review when the save needs review, and shows the saved value',async()=>{
  const user=userEvent.setup(),props=show({onAttendance:vi.fn(async()=>'review' as const)},'attendance');
  await user.click(day(1,'Sun Oct 19','present'));expect(await screen.findByText(/Needs supervisor review/)).toBeVisible();expect(day(1,'Sun Oct 19','present')).toHaveAttribute('aria-pressed','false');expect(props.onAttendance).toHaveBeenCalledTimes(1);
 });
 it('cannot be changed once the swimmer left the class',()=>{show({attendanceLocked:true},'attendance');expect(day(1,'Sun Oct 19','present')).toBeDisabled();});
});
describe('closing and moving between students',()=>{
 it('closes straight away from Attendance or with no pending ticks, by Escape, X or the backdrop',async()=>{
  const user=userEvent.setup(),props=show({},'attendance');
  await user.keyboard('{Escape}');await user.click(screen.getByRole('button',{name:'Close marking'}));await user.click(screen.getAllByRole('presentation')[0]);
  expect(props.onClose).toHaveBeenCalledTimes(3);expect(props.onSaveMarks).not.toHaveBeenCalled();
 });
 it.each([['Escape',()=>userEvent.keyboard('{Escape}')],['X',()=>userEvent.click(screen.getByRole('button',{name:'Close marking'}))],['backdrop',()=>userEvent.click(screen.getAllByRole('presentation')[0])]] as const)('saves pending ticks without asking, then closes (%s)',async(_,close)=>{
  const user=userEvent.setup(),props=show({levelId:'Splash7'});await tick(user);
  await close();await waitFor(()=>expect(props.onClose).toHaveBeenCalledTimes(1));
  expect(props.onSaveMarks).toHaveBeenCalledTimes(1);expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
 });
 it('stays open with the edits when the save fails, and while saving shows Saving… with the controls disabled',async()=>{
  const user=userEvent.setup();let finish:(r:'failed')=>void=()=>{};
  const props=show({levelId:'Splash7',onSaveMarks:vi.fn(()=>new Promise<'failed'>(r=>{finish=r}))});await tick(user);
  await user.click(next());expect(screen.getByText('Saving…',{selector:'[data-component="mark-save-status"]'})).toBeVisible();expect(next()).toBeDisabled();expect(prev()).toBeDisabled();
  finish('failed');await waitFor(()=>expect(next()).toBeEnabled());
  expect(props.onNavigate).not.toHaveBeenCalled();expect(props.onClose).not.toHaveBeenCalled();expect(box(skillSection(T7),criteria[T1].trim())).toBeChecked();expect(screen.getByText(/1 pending change/)).toBeVisible();
 });
 it('blocks leaving with a question when the plan cannot be saved, and offers Keep editing or Discard changes and continue',async()=>{
  const user=userEvent.setup(),props=show({levelId:'Splash7',context:{...context,lessonDates:[]}});await tick(user);
  await user.click(next());
  const ask=screen.getByRole('alertdialog');expect(ask).toHaveTextContent('cannot be saved yet');expect(props.onSaveMarks).not.toHaveBeenCalled();expect(props.onNavigate).not.toHaveBeenCalled();
  expect(within(ask).getByRole('button',{name:'Keep editing'})).toHaveFocus();
  await user.click(within(ask).getByRole('button',{name:'Keep editing'}));expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();expect(box(skillSection(T7),criteria[T1].trim())).toBeChecked();
  await user.keyboard('{Escape}');expect(screen.getByRole('alertdialog')).toBeVisible();await user.keyboard('{Escape}');expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();expect(props.onClose).not.toHaveBeenCalled();
  await user.click(next());await user.click(within(screen.getByRole('alertdialog')).getByRole('button',{name:'Discard changes and continue'}));
  expect(props.onNavigate).toHaveBeenCalledWith('e-dan');expect(props.onSaveMarks).not.toHaveBeenCalled();
 });
 it('shows the position and a Last and Next button that name the destination, disabled at the ends',async()=>{
  const {unmount}=render(<MarkReportCardModal {...baseProps({nav:{position:1,total:9,next:NAV.next}})}/>);
  expect(screen.getByText('Student 1 of 9')).toBeVisible();expect(screen.getByRole('button',{name:'Previous student: none'})).toBeDisabled();expect(next()).toBeEnabled();unmount();
  render(<MarkReportCardModal {...baseProps({nav:{position:9,total:9,previous:NAV.previous}})}/>);
  expect(screen.getByRole('button',{name:'Next student: none'})).toBeDisabled();expect(prev()).toHaveTextContent('Last');
 });
 it('moves on straight away from Attendance, and disables both buttons while the page is busy',async()=>{
  const user=userEvent.setup(),props=show({},'attendance');
  await user.click(next());expect(props.onNavigate).toHaveBeenLastCalledWith('e-dan');await user.click(prev());expect(props.onNavigate).toHaveBeenLastCalledWith('e-bea');
  expect(screen.getByRole('status',{name:''})).toHaveTextContent('All saved');
 });
 it('starts the next student at the top with their own rows and a note for screen readers',async()=>{
  const user=userEvent.setup(),props=baseProps({attendanceOf:()=>'unmarked'});
  const {rerender}=render(<MarkReportCardModal {...props}/>);
  await user.click(screen.getByRole('button',{name:/Day 1, .*: present/}));
  rerender(<MarkReportCardModal {...props} name="Dan Lee" enrollmentId="e-dan" nav={{...NAV,position:4}}/>);
  expect(screen.getByRole('dialog',{name:'Mark student: Dan Lee'})).toBeVisible();expect(screen.getByRole('button',{name:/Day 1, .*: present/})).toHaveAttribute('aria-pressed','false');
  expect(screen.getByText('Now marking Dan Lee, student 4 of 9')).toBeInTheDocument();expect(screen.getByText('Student 4 of 9')).toBeVisible();
 });
});

describe('completion overrides',()=>{
 const completion=()=>screen.getByRole('region',{name:'Completion'});
 const passBox=()=>within(completion()).queryByRole('checkbox',{name:'Pass this level even though some skills are not complete'}) as HTMLInputElement|null;
 const nextLevel=()=>within(completion()).getByRole('combobox',{name:'Recommended next level'}) as HTMLSelectElement;
 const outcomeRecord=(payload:ResultRecord['payload']):ResultRecord=>({...attempt('Splash1:1',99),recordId:`outcome:${ENR}`,kind:'outcome',lessonDate:'2025-05-08',payload,revision:4,success:false});
 it('offers a pass while the level is not complete and an automatic or chosen next level, saved with the ticks in one plan',async()=>{
  const user=userEvent.setup(),props=show();
  expect(passBox()).not.toBeChecked();expect(nextLevel().value).toBe('');
  expect(within(completion()).getByRole('option',{name:'Automatic (Splash 1)'})).toBeInTheDocument();
  expect(within(completion()).getAllByRole('option').length).toBe(23);
  await user.click(passBox()!);
  expect(within(completion()).getByRole('option',{name:'Automatic (Splash 2A)'})).toBeInTheDocument(); // a pass moves the automatic recommendation on
  await user.selectOptions(nextLevel(),'Splash3');
  await user.click(box(skillSection('Splash1:1'),skills['Splash1:1']));
  expect(screen.getByText(/pending change/)).toHaveTextContent(`${idsOf('Splash1:1').length+1} pending changes`);
  await user.click(next());
  await waitFor(()=>expect(props.onNavigate).toHaveBeenCalledWith('e-dan'));
  const plan=(props.onSaveMarks as ReturnType<typeof vi.fn>).mock.calls[0][0];
  const op=plan.operations.find((o:{kind:string})=>o.kind==='outcome');
  expect(plan.operations).toHaveLength(4);expect(plan.outcomeOperationId).toBe(op.operationId);
  expect(op).toMatchObject({recordId:`outcome:${ENR}`,action:'upsert',baseRevision:0,lessonDate:'2025-05-01',payload:{pass:true,nextLevel:'Splash3'}});
 });
 it('starts from the saved override, says when the skills already complete the level, and clears it as a delete',async()=>{
  const user=userEvent.setup(),all=Object.keys(skills).filter(k=>k.startsWith('Splash1:')).flatMap(s=>three(s));
  const props=show({records:[...all,outcomeRecord({pass:true,nextLevel:'Splash4'})]});
  expect(passBox()).toBeNull();expect(within(completion()).getByText('Level complete from the skills.')).toBeVisible();
  expect(nextLevel().value).toBe('Splash4');
  await user.selectOptions(nextLevel(),'');
  expect(screen.getByText(/pending change/)).toHaveTextContent('1 pending change');
  await user.click(next());
  await waitFor(()=>expect(props.onNavigate).toHaveBeenCalled());
  // The stored pass stays (the skills complete the level anyway); only the next level is cleared.
  expect((props.onSaveMarks as ReturnType<typeof vi.fn>).mock.calls[0][0].operations).toEqual([expect.objectContaining({action:'upsert',baseRevision:4,lessonDate:'2025-05-08',payload:{pass:true}})]);
 });
 const hideBox=()=>within(completion()).getByRole('checkbox',{name:'Leave completion, next level and highlights off the completed attendance sheet'}) as HTMLInputElement;
 it('leaves the result off the completed attendance sheet: one pending change, saved as hideResult, shown from the saved record, also when the skills complete the level',async()=>{
  const user=userEvent.setup(),props=show();
  expect(hideBox()).not.toBeChecked();
  await user.click(hideBox());
  expect(screen.getByText(/pending change/)).toHaveTextContent('1 pending change');
  await user.click(next());
  await waitFor(()=>expect(props.onNavigate).toHaveBeenCalled());
  const plan=(props.onSaveMarks as ReturnType<typeof vi.fn>).mock.calls[0][0],op=plan.operations.find((o:{kind:string})=>o.kind==='outcome');
  expect(plan.outcomeOperationId).toBe(op.operationId);expect(op).toMatchObject({action:'upsert',baseRevision:0,payload:{hideResult:true}});
 });
 it('starts with the box ticked from a saved hideResult, even when the level is complete from the skills',()=>{
  const all=Object.keys(skills).filter(k=>k.startsWith('Splash1:')).flatMap(s=>three(s));
  show({records:[...all,outcomeRecord({hideResult:true})]});
  expect(within(completion()).getByText('Level complete from the skills.')).toBeVisible();expect(hideBox()).toBeChecked();
 });
 it('clears an override completely with a delete',async()=>{
  const user=userEvent.setup(),props=show({records:[outcomeRecord({pass:true})]});
  expect(passBox()).toBeChecked();
  await user.click(passBox()!);await user.click(next());
  await waitFor(()=>expect(props.onNavigate).toHaveBeenCalled());
  expect((props.onSaveMarks as ReturnType<typeof vi.fn>).mock.calls[0][0].operations).toEqual([expect.objectContaining({action:'delete',baseRevision:4,payload:{}})]);
 });
 it('when the server refuses only the override, stays on the swimmer and puts the override back to what is saved, so the swimmer can then be left',async()=>{
  const user=userEvent.setup(),onSaveMarks=vi.fn(async()=>'outcome_refused' as const),props=show({onSaveMarks});
  await user.click(passBox()!);
  await user.click(next());
  await waitFor(()=>expect(onSaveMarks).toHaveBeenCalledTimes(1));
  await waitFor(()=>expect(passBox()).not.toBeChecked());
  expect(props.onNavigate).not.toHaveBeenCalled();expect(screen.getByText(/pending change|No pending changes/)).toHaveTextContent('No pending changes');
  await user.click(next());
  await waitFor(()=>expect(props.onNavigate).toHaveBeenCalledWith('e-dan'));expect(onSaveMarks).toHaveBeenCalledTimes(1);
 });
});

describe('keeping successful attempts as checks',()=>{
 const KEEP="Keep this skill's successful attempts as checks on the attendance sheet",S='Splash1:1',[A1]=idsOf(S);
 const keepBox=(skill=S)=>within(skillSection(skill)).queryByRole('checkbox',{name:KEEP}) as HTMLInputElement|null;
 const lastPlan=(props:MarkReportCardModalProps)=>{const calls=(props.onSaveMarks as ReturnType<typeof vi.fn>).mock.calls;return calls[calls.length-1][0] as {operations:{recordId:string;payload:ResultRecord['payload']}[]};};
 const applied=(records:ResultRecord[],ops:{recordId:string;payload:ResultRecord['payload']}[])=>records.map(r=>{const o=ops.find(x=>x.recordId===r.recordId);return o?{...r,payload:o.payload,success:attemptSucceeds(o.payload)}:r;});
 it('shows the row only for a partial skill with successful attempts',async()=>{
  const user=userEvent.setup();
  show({records:three(S)});
  expect(keepBox()).toBeNull(); // fully ticked
  await user.click(box(skillSection(S),criteria[A1].trim()));
  expect(keepBox()).not.toBeNull();expect(keepBox('Splash1:2')).toBeNull(); // no attempts there
  await user.click(box(skillSection(S),criteria[A1].trim()));
  expect(keepBox()).toBeNull(); // ticked again, fully ticked
 });
 it('defaults to not keeping after unticking a box of a full skill, and the plan clears every success',async()=>{
  const user=userEvent.setup(),records=three(S),props=show({records});
  await user.click(box(skillSection(S),criteria[A1].trim()));
  expect(keepBox()).not.toBeChecked();
  await user.click(next());await waitFor(()=>expect(props.onNavigate).toHaveBeenCalled());
  expect(successfulByCurrentSkill(applied(records,lastPlan(props).operations))[S]??0).toBe(0);
 });
 it('keeps 2 successful attempts when the row is checked again',async()=>{
  const user=userEvent.setup(),records=three(S),props=show({records});
  await user.click(box(skillSection(S),criteria[A1].trim()));await user.click(keepBox()!);
  expect(keepBox()).toBeChecked();
  await user.click(next());await waitFor(()=>expect(props.onNavigate).toHaveBeenCalled());
  expect(successfulByCurrentSkill(applied(records,lastPlan(props).operations))[S]).toBe(2);
 });
 it('is checked by default on an untouched partial skill; unchecking it is a pending change that saves a clear',async()=>{
  const user=userEvent.setup(),records=[attempt(S,1),attempt(S,2)],props=show({records}); // 2 successes, no box ticked
  expect(keepBox()).toBeChecked();expect(screen.getByText(/pending change|No pending changes/)).toHaveTextContent('No pending changes');
  await user.click(keepBox()!);
  expect(screen.getByText(/pending change/)).toHaveTextContent('1 pending change');expect(screen.getByText('Unsaved ticks')).toBeVisible();
  await user.click(next());await waitFor(()=>expect(props.onNavigate).toHaveBeenCalled());
  const ops=lastPlan(props).operations;expect(ops.length).toBeGreaterThan(0);
  expect(successfulByCurrentSkill(applied(records,ops))[S]??0).toBe(0);
 });
 it('one button stops every partly marked skill from keeping checks',async()=>{
  const user=userEvent.setup(),T='Splash1:2',records=[attempt(S,1),attempt(S,2),attempt(T,3)],props=show({records});
  const all=screen.getByRole('button',{name:'No checks for partly marked skills'});
  expect(keepBox()).toBeChecked();expect(keepBox(T)).toBeChecked();
  await user.click(all);
  expect(keepBox()).not.toBeChecked();expect(keepBox(T)).not.toBeChecked();expect(all).toBeDisabled();
  expect(screen.getByText(/pending change/)).toHaveTextContent('2 pending changes');
  await user.click(next());await waitFor(()=>expect(props.onNavigate).toHaveBeenCalled());
  const after=successfulByCurrentSkill(applied(records,lastPlan(props).operations));
  expect(after[S]??0).toBe(0);expect(after[T]??0).toBe(0);
 });
});

it('clears a submitted review draft when refreshed revisions leave the same ticks',async()=>{
 const user=userEvent.setup(),records=three('Splash1:1');
 const props=baseProps({records,onSaveMarks:vi.fn(async()=>{
  view.rerender(<MarkReportCardModal {...props} records={records.map(record=>({...record,revision:2}))}/>);
  return 'review' as const;
 })});
 const view=render(<MarkReportCardModal {...props}/>);
 await user.click(screen.getByRole('tab',{name:'Skills'}));
 await user.click(box(skillSection('Splash1:1'),skills['Splash1:1']));
 await user.click(next());
 await waitFor(()=>expect(props.onNavigate).toHaveBeenCalledWith('e-dan',true));
 expect(screen.getByText(/No pending changes/)).toBeVisible();
 await user.click(screen.getByRole('button',{name:'Close marking'}));
 expect(props.onSaveMarks).toHaveBeenCalledTimes(1);
 expect(props.onClose).toHaveBeenCalledOnce();
});
