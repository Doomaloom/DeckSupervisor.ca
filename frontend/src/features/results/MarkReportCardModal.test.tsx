import {render,screen,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {describe,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({unmapped:[] as {criterionId:string;reason:string}[]}));
vi.mock('../../shared/report-cards/reportCards',async original=>{const real=await original<typeof import('../../shared/report-cards/reportCards')>();
 return {...real,reportCardMap:(id:string)=>{const map=real.reportCardMap(id);return map?{...map,unmapped:mocks.unmapped}:map;}};});
import curriculum from './curriculum.json';
import {MarkReportCardModal,type MarkNav,type MarkReportCardModalProps} from './MarkReportCardModal';
import {attemptSucceeds,type FixContext} from './oddities';
import type {ResultRecord} from '../../lib/resultsApi';

const V=curriculum.version,CLASS='c1',ENR='e1',skills=curriculum.skills as Record<string,string>,criteria=curriculum.criteria as Record<string,string>;
const idsOf=(skill:string)=>Object.keys(criteria).filter(id=>id.startsWith(`${skill}:`));
let n=0;
const context:FixContext={sessionId:'s1',datasetId:'d1',lessonDates:['2025-05-01','2025-05-08'],curriculumVersion:V,now:()=>'2025-06-01T12:00:00.000Z',newId:()=>`00000000-0000-4000-8000-${String(++n).padStart(12,'0')}`};
const attempt=(skill:string,i:number,ok:string[]|'all'='all'):ResultRecord=>{const results=idsOf(skill).map(subskillId=>({subskillId,status:ok==='all'||ok.includes(subskillId)?'successful' as const:'not_yet' as const}));
 const payload={skillId:skill,createdAt:'2025-05-01T10:00:00Z',submittedAt:'2025-05-01T10:05:00Z',results};
 return {operationId:`op${i}`,sessionId:'s1',datasetId:'d1',classId:CLASS,enrollmentId:ENR,recordId:`${skill}-${i}`,kind:'attempt',action:'upsert',baseRevision:0,lessonDate:'2025-05-01',curriculumVersion:V,payload,revision:1,deleted:false,success:attemptSucceeds(payload),updatedAt:'x'};};
const three=(skill:string,ok:string[]|'all'='all')=>[1,2,3].map(i=>attempt(skill,i,ok));
function show(over:Partial<MarkReportCardModalProps>={}){
 const props:MarkReportCardModalProps={name:'Idris Patel',details:'Splash1 · Splash 1 · 004201',levelId:'Splash1',classId:CLASS,enrollmentId:ENR,records:[],context,busy:false,onClose:vi.fn(),onSave:vi.fn(),onPrint:vi.fn(),...over};
 render(<MarkReportCardModal {...props}/>);return props;
}
const skillSection=(id:string)=>screen.getByRole('region',{name:skills[id]});
const box=(section:HTMLElement,label:string)=>within(section).getByRole('checkbox',{name:new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}`)}) as HTMLInputElement;

it('starts from the ticks on the card, with a skill checkbox that is checked, mixed or empty',()=>{
 show({records:[...three('Splash1:1'),...three('Splash1:2',[idsOf('Splash1:2')[0]].filter(Boolean))]});
 expect(box(skillSection('Splash1:1'),skills['Splash1:1'])).toBeChecked();
 for(const id of idsOf('Splash1:1'))expect(box(skillSection('Splash1:1'),criteria[id].trim())).toBeChecked();
 expect(box(skillSection('Splash1:3'),skills['Splash1:3'])).not.toBeChecked();
 expect(screen.getByText(/pending change|No pending changes/)).toHaveTextContent('No pending changes');
 expect(screen.getByRole('button',{name:'Save marks'})).toBeDisabled();expect(screen.getByRole('button',{name:'Save and print card'})).toBeDisabled();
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
it('enables saving once something changed and hands the plan to onSave, with or without printing',async()=>{
 const user=userEvent.setup(),props=show(),sec=skillSection('Splash1:1');
 await user.click(box(sec,skills['Splash1:1']));
 expect(screen.getByText(/pending change|No pending changes/)).toHaveTextContent(`${idsOf('Splash1:1').length} pending changes`);
 await user.click(screen.getByRole('button',{name:'Save marks'}));
 const plan=(props.onSave as ReturnType<typeof vi.fn>).mock.calls[0][0];
 expect(props.onSave).toHaveBeenCalledWith(plan,false);expect(plan.possible).toBe(true);expect(plan.operations).toHaveLength(3);
 await user.click(screen.getByRole('button',{name:'Save and print card'}));
 expect((props.onSave as ReturnType<typeof vi.fn>).mock.calls[1][1]).toBe(true);
 await user.click(box(sec,skills['Splash1:1'])); // back to what is saved
 expect(screen.getByRole('button',{name:'Save marks'})).toBeDisabled();
});
it('marks every skill complete and clears them again',async()=>{
 const user=userEvent.setup();show({records:three('Splash1:1')});
 await user.click(screen.getByRole('button',{name:'Mark all skills complete'}));
 for(const id of Object.keys(skills).filter(k=>k.startsWith('Splash1:')))expect(box(skillSection(id),skills[id])).toBeChecked();
 expect(screen.getByRole('button',{name:'Save marks'})).toBeEnabled();
 await user.click(screen.getByRole('button',{name:'Clear'}));
 for(const id of Object.keys(skills).filter(k=>k.startsWith('Splash1:')))expect(box(skillSection(id),skills[id])).not.toBeChecked();
 expect(screen.getByText(/pending change|No pending changes/)).toHaveTextContent(`${idsOf('Splash1:1').length} pending change`); // the one skill that was saved
 expect(screen.getByRole('button',{name:'Save marks'})).toBeEnabled();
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
it('explains instead of showing a form when the level is unavailable or has no skills, and closes on Escape',async()=>{
 const user=userEvent.setup();
 const a=show({levelId:undefined,unavailable:'The level is unknown.'});
 expect(screen.getByText('The level is unknown.')).toBeVisible();expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();expect(screen.queryByRole('button',{name:'Save marks'})).not.toBeInTheDocument();
 await user.keyboard('{Escape}');expect(a.onClose).toHaveBeenCalled();
});
it('shows the error and notice from the page',()=>{
 show({error:'Correction rejected',notice:'Saved marks for Idris Patel.'});
 expect(screen.getByRole('alert')).toHaveTextContent('Correction rejected');expect(screen.getByText('Saved marks for Idris Patel.')).toBeVisible();
});

const T7='Splash7:10',[T1,T2,T3]=idsOf(T7);
const timedAttempt=(i:number,laps:number,ms:number,ok:string[]):ResultRecord=>{const base=attempt(T7,i,ok),timed={lapsRequired:1,lapsCompleted:laps,elapsedMs:ms};return {...base,payload:{...base.payload,timed},success:attemptSucceeds({...base.payload,timed})};};
const saved=(props:MarkReportCardModalProps,n:number)=>(props.onSave as ReturnType<typeof vi.fn>).mock.calls[n][0].operations as {recordId:string;baseRevision:number;payload:{skillId:string;timed?:{lapsRequired:number;lapsCompleted:number;elapsedMs:number};results:{subskillId:string;status:string}[]}}[];
it('has no time entry on a timed skill: every box is an ordinary checkbox, and the skill checkbox ticks all of them',async()=>{
 const user=userEvent.setup(),props=show({levelId:'Splash7'});
 const sec=skillSection(T7);
 expect(within(sec).queryByLabelText(/time for/i)).not.toBeInTheDocument();expect(within(sec).queryByText(/Benchmark|m:ss|Set by the time/)).not.toBeInTheDocument();
 for(const id of [T1,T2,T3])expect(box(sec,criteria[id].trim())).toBeEnabled();
 await user.click(box(sec,skills[T7]));
 for(const id of [T1,T2,T3])expect(box(sec,criteria[id].trim())).toBeChecked();
 expect(screen.queryByRole('alert')).not.toBeInTheDocument();expect(screen.getByRole('button',{name:'Save marks'})).toBeEnabled();
 await user.click(screen.getByRole('button',{name:'Save marks'}));
 const ops=saved(props,0);expect(ops).toHaveLength(3);
 for(const op of ops){expect(op.baseRevision).toBe(0);expect(op.payload.results.every(x=>x.status==='successful')).toBe(true);expect(op.payload.timed).toEqual({lapsRequired:1,lapsCompleted:1,elapsedMs:180_000});}
});
it('ticks just the chosen boxes of a timed skill and saves them with the matching derived timing',async()=>{
 const user=userEvent.setup(),props=show({levelId:'Splash7'}),sec=skillSection(T7);
 await user.click(box(sec,criteria[T1].trim()));await user.click(box(sec,criteria[T3].trim()));
 expect(box(sec,skills[T7]).indeterminate).toBe(true);
 await user.click(screen.getByRole('button',{name:'Save marks'}));
 for(const op of saved(props,0)){expect(op.payload.results.filter(x=>x.status==='successful').map(x=>x.subskillId)).toEqual([T1,T3]);expect(op.payload.timed).toEqual({lapsRequired:1,lapsCompleted:0,elapsedMs:180_000});}
});
it('Mark all skills complete ticks the timed skill too and adds attempts next to earlier ones with 0 of 1 laps or a slow time',async()=>{
 const user=userEvent.setup(),records=[timedAttempt(1,0,20_000,[T1,T3]),timedAttempt(2,0,20_000,[T1,T3]),timedAttempt(3,1,240_000,[T1,T2])];
 const props=show({levelId:'Splash7',records});
 expect(box(skillSection(T7),skills[T7]).indeterminate).toBe(true);
 await user.click(screen.getByRole('button',{name:'Mark all skills complete'}));
 for(const id of [T1,T2,T3])expect(box(skillSection(T7),criteria[id].trim())).toBeChecked();
 expect(box(skillSection(T7),skills[T7])).toBeChecked();expect(screen.queryByRole('alert')).not.toBeInTheDocument();
 await user.click(screen.getByRole('button',{name:'Save marks'}));
 const ops=saved(props,0).filter(o=>o.payload.skillId===T7);
 expect(ops).toHaveLength(3);expect(ops.every(o=>o.baseRevision===0&&!records.some(r=>r.recordId===o.recordId)&&o.payload.timed!.lapsCompleted===1&&o.payload.timed!.elapsedMs===180_000)).toBe(true);
 await user.click(screen.getByRole('button',{name:'Clear'}));
 for(const id of [T1,T2,T3])expect(box(skillSection(T7),criteria[id].trim())).not.toBeChecked();
});
function show2(over:Partial<MarkReportCardModalProps>={}){return show({levelId:'Splash7',...over});}
async function dirty(user:ReturnType<typeof userEvent.setup>,over:Partial<MarkReportCardModalProps>={}){const props=show2(over);await user.click(box(skillSection(T7),criteria[T1].trim()));return props;}
describe('closing with unsaved changes',()=>{
 it('closes straight away when nothing is pending, by Escape, X or the backdrop',async()=>{
  const user=userEvent.setup(),props=show2();
  await user.keyboard('{Escape}');expect(props.onClose).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole('button',{name:'Close report card marks'}));expect(props.onClose).toHaveBeenCalledTimes(2);
  await user.click(screen.getByRole('presentation'));expect(props.onClose).toHaveBeenCalledTimes(3);
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
 });
 it.each([['Escape',()=>userEvent.keyboard('{Escape}')],['X',()=>userEvent.click(screen.getByRole('button',{name:'Close report card marks'}))],['backdrop',()=>userEvent.click(screen.getAllByRole('presentation')[0])]] as const)('asks first when changes are pending (%s), and Keep editing keeps them',async(_,close)=>{
  const user=userEvent.setup(),props=await dirty(user);
  await close();
  const ask=screen.getByRole('alertdialog');expect(ask).toHaveTextContent('Discard 1 unsaved change?');expect(props.onClose).not.toHaveBeenCalled();
  expect(within(ask).getByRole('button',{name:'Keep editing'})).toHaveFocus();
  await user.click(within(ask).getByRole('button',{name:'Keep editing'}));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();expect(props.onClose).not.toHaveBeenCalled();
  expect(box(skillSection(T7),criteria[T1].trim())).toBeChecked();expect(screen.getByText(/1 pending change/)).toBeVisible();
 });
 it('Discard changes closes, and Escape on the question means keep editing',async()=>{
  const user=userEvent.setup(),props=await dirty(user);
  await user.click(box(skillSection(T7),criteria[T2].trim()));
  await user.keyboard('{Escape}');expect(screen.getByRole('alertdialog')).toHaveTextContent('Discard 2 unsaved changes?');
  await user.keyboard('{Escape}');expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();expect(props.onClose).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button',{name:'Close report card marks'}));
  await user.click(screen.getByRole('button',{name:'Discard changes'}));expect(props.onClose).toHaveBeenCalledTimes(1);
 });
 it('goes back to closing immediately once the pending changes are undone',async()=>{
  const user=userEvent.setup(),props=await dirty(user);
  await user.keyboard('{Escape}');expect(screen.getByRole('alertdialog')).toBeVisible();
  await user.click(screen.getByRole('button',{name:'Keep editing'}));
  await user.click(box(skillSection(T7),criteria[T1].trim())); // back to what is saved
  await user.keyboard('{Escape}');expect(props.onClose).toHaveBeenCalledTimes(1);
 });
 it('ignores a close request while busy with edits pending',async()=>{
  const user=userEvent.setup(),props:MarkReportCardModalProps={name:'Idris Patel',details:'d',levelId:'Splash7',classId:CLASS,enrollmentId:ENR,records:[],context,busy:false,onClose:vi.fn(),onSave:vi.fn(),onPrint:vi.fn()};
  const {rerender}=render(<MarkReportCardModal {...props}/>);
  await user.click(box(skillSection(T7),criteria[T1].trim()));
  rerender(<MarkReportCardModal {...props} busy/>);
  await user.keyboard('{Escape}');await user.click(screen.getByRole('button',{name:'Close report card marks'}));
  expect(props.onClose).not.toHaveBeenCalled();expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
 });
});
describe('Print card',()=>{
 it('is enabled with no pending changes and prints what is saved, without any unsaved-changes warning',async()=>{
  const user=userEvent.setup(),props=show({records:three('Splash1:1')});
  const print=screen.getByRole('button',{name:'Print card'});
  expect(print).toBeEnabled();expect(screen.getByRole('button',{name:'Save marks'})).toBeDisabled();
  expect(screen.queryByText(/not printed/)).not.toBeInTheDocument();
  await user.click(print);expect(props.onPrint).toHaveBeenCalledTimes(1);expect(props.onSave).not.toHaveBeenCalled();
 });
 it('stays enabled with pending changes and says next to it that they are not printed',async()=>{
  const user=userEvent.setup(),props=await dirty(user);
  const print=screen.getByRole('button',{name:'Print card'});
  expect(print).toBeEnabled();expect(print).toHaveAccessibleDescription(/1 unsaved change is not printed/);
  await user.click(print);expect(props.onPrint).toHaveBeenCalledTimes(1);expect(props.onSave).not.toHaveBeenCalled();
  expect(screen.getByRole('button',{name:'Save marks'})).toBeEnabled();expect(screen.getByRole('button',{name:'Save and print card'})).toBeEnabled();
 });
 it('is disabled while busy',()=>{show({busy:true});expect(screen.getByRole('button',{name:'Print card'})).toBeDisabled();});
});
it('brings a new error or notice into view in the scrolling panel, and not when nothing arrives',()=>{
 const scroll=vi.fn();Object.defineProperty(HTMLElement.prototype,'scrollIntoView',{value:scroll,configurable:true,writable:true});
 try{
  const props:MarkReportCardModalProps={name:'Idris Patel',details:'d',levelId:'Splash1',classId:CLASS,enrollmentId:ENR,records:[],context,busy:false,onClose:vi.fn(),onSave:vi.fn(),onPrint:vi.fn()};
  const {rerender}=render(<MarkReportCardModal {...props}/>);
  expect(scroll).not.toHaveBeenCalled();
  rerender(<MarkReportCardModal {...props} notice="Saved marks for Idris Patel."/>);
  expect(scroll).toHaveBeenCalledTimes(1);
  const region=scroll.mock.instances[0] as HTMLElement;expect(region).toContainElement(screen.getByText('Saved marks for Idris Patel.'));
  rerender(<MarkReportCardModal {...props} notice="Saved marks for Idris Patel." busy/>);expect(scroll).toHaveBeenCalledTimes(1);
  rerender(<MarkReportCardModal {...props} error="Correction rejected"/>);expect(scroll).toHaveBeenCalledTimes(2);expect(screen.getByRole('alert')).toHaveTextContent('Correction rejected');
 }finally{delete (HTMLElement.prototype as unknown as {scrollIntoView?:unknown}).scrollIntoView;}
});

const baseProps=(over:Partial<MarkReportCardModalProps>={}):MarkReportCardModalProps=>({name:'Idris Patel',details:'d',levelId:'Splash7',classId:CLASS,enrollmentId:ENR,records:[],context,busy:false,onClose:vi.fn(),onSave:vi.fn(),onPrint:vi.fn(),...over});
describe('moving between students of the class',()=>{
 const showNavProps=(over:Partial<MarkReportCardModalProps>)=>baseProps({nav:{position:3,total:9},onNavigate:vi.fn(),onSaveAndNavigate:vi.fn(),...over});
 const NAV:MarkNav={position:3,total:9,previous:{enrollmentId:'e-bea',name:'Bea Splash1'},next:{enrollmentId:'e-dan',name:'Dan Splash1'}};
 const showNav=(over:Partial<MarkReportCardModalProps>={})=>show2({nav:NAV,onNavigate:vi.fn(),onSaveAndNavigate:vi.fn(),...over}) as MarkReportCardModalProps&{onNavigate:ReturnType<typeof vi.fn>;onSaveAndNavigate:ReturnType<typeof vi.fn>};
 const prev=()=>screen.getByRole('button',{name:'Previous student: Bea Splash1'}),next=()=>screen.getByRole('button',{name:'Next student: Dan Splash1'});
 const tick=(user:ReturnType<typeof userEvent.setup>)=>user.click(box(skillSection(T7),criteria[T1].trim()));
 it('shows the position and a button for each neighbour that names the destination student',()=>{
  showNav();
  expect(screen.getByText('Student 3 of 9')).toBeVisible();expect(prev()).toBeEnabled();expect(next()).toBeEnabled();
  expect(prev()).toHaveTextContent('Previous');expect(next()).toHaveTextContent('Next');
  expect(screen.getByRole('group',{name:'Move between students'})).toBeVisible();
  expect(screen.getByRole('button',{name:'Save marks'})).toBeVisible();expect(screen.getByRole('button',{name:'Save and print card'})).toBeVisible();expect(screen.getByRole('button',{name:'Print card'})).toBeVisible();
 });
 it('disables Previous on the first student and Next on the last, without wrapping',()=>{
  const {unmount}=render(<MarkReportCardModal {...showNavProps({nav:{position:1,total:9,next:NAV.next}})}/>);
  expect(screen.getByRole('button',{name:'Previous student: none'})).toBeDisabled();expect(next()).toBeEnabled();expect(screen.getByText('Student 1 of 9')).toBeVisible();unmount();
  render(<MarkReportCardModal {...showNavProps({nav:{position:9,total:9,previous:NAV.previous}})}/>);
  expect(screen.getByRole('button',{name:'Next student: none'})).toBeDisabled();expect(prev()).toBeEnabled();
 });
 it('shows no controls for a class with a single markable student, or when the page does not wire them',()=>{
  const {unmount}=render(<MarkReportCardModal {...showNavProps({nav:{position:1,total:1}})}/>);
  expect(screen.queryByRole('group',{name:'Move between students'})).not.toBeInTheDocument();expect(screen.queryByText(/Student 1 of 1/)).not.toBeInTheDocument();unmount();
  render(<MarkReportCardModal {...showNavProps({onNavigate:undefined})}/>);expect(screen.queryByRole('group',{name:'Move between students'})).not.toBeInTheDocument();
 });
 it('switches straight away when nothing is pending',async()=>{
  const user=userEvent.setup(),props=showNav();
  await user.click(next());expect(props.onNavigate).toHaveBeenCalledWith('e-dan');
  await user.click(prev());expect(props.onNavigate).toHaveBeenLastCalledWith('e-bea');
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();expect(props.onSaveAndNavigate).not.toHaveBeenCalled();
 });
 it('asks what to do with pending changes and Save and continue hands the plan and the destination to the page',async()=>{
  const user=userEvent.setup(),props=showNav();await tick(user);
  await user.click(next());
  const ask=screen.getByRole('alertdialog');expect(ask).toHaveTextContent('Save changes for Idris Patel before moving on?');expect(props.onNavigate).not.toHaveBeenCalled();
  expect(within(ask).getByRole('button',{name:'Keep editing'})).toHaveFocus();
  await user.click(within(ask).getByRole('button',{name:'Save and continue'}));
  expect(props.onSaveAndNavigate).toHaveBeenCalledTimes(1);
  const [plan,target]=props.onSaveAndNavigate.mock.calls[0];expect(target).toBe('e-dan');expect(plan.possible).toBe(true);expect(plan.operations.length).toBeGreaterThan(0);
  expect(props.onNavigate).not.toHaveBeenCalled();expect(props.onSave).not.toHaveBeenCalled();expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
 });
 it('Discard and continue drops the edits and moves, and works the same way towards the previous student',async()=>{
  const user=userEvent.setup(),props=showNav();await tick(user);
  await user.click(prev());await user.click(within(screen.getByRole('alertdialog')).getByRole('button',{name:'Discard and continue'}));
  expect(props.onNavigate).toHaveBeenCalledWith('e-bea');expect(props.onSaveAndNavigate).not.toHaveBeenCalled();expect(props.onClose).not.toHaveBeenCalled();expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
 });
 it('Keep editing and Escape both stay on the student with the edits, and focus returns to the pressed button',async()=>{
  const user=userEvent.setup(),props=showNav();await tick(user);
  await user.click(next());await user.click(within(screen.getByRole('alertdialog')).getByRole('button',{name:'Keep editing'}));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();expect(next()).toHaveFocus();
  await user.click(next());expect(screen.getByRole('alertdialog')).toBeVisible();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();expect(props.onClose).not.toHaveBeenCalled();expect(props.onNavigate).not.toHaveBeenCalled();expect(props.onSaveAndNavigate).not.toHaveBeenCalled();
  expect(box(skillSection(T7),criteria[T1].trim())).toBeChecked();expect(screen.getByText(/1 pending change/)).toBeVisible();
 });
 it('does not offer Save and continue when the changes cannot be saved, but still lets them be kept or discarded',async()=>{
  const user=userEvent.setup(),props=showNav({context:{...context,lessonDates:[]}});await tick(user);
  await user.click(next());
  const ask=screen.getByRole('alertdialog');expect(within(ask).getByRole('button',{name:'Save and continue'})).toBeDisabled();expect(ask).toHaveTextContent('cannot be saved yet');
  await user.click(within(ask).getByRole('button',{name:'Save and continue'}));expect(props.onSaveAndNavigate).not.toHaveBeenCalled();
  await user.click(within(ask).getByRole('button',{name:'Discard and continue'}));expect(props.onNavigate).toHaveBeenCalledWith('e-dan');
 });
 it('disables both buttons while busy and does not move',async()=>{
  const user=userEvent.setup(),props=showNav({busy:true});
  expect(prev()).toBeDisabled();expect(next()).toBeDisabled();await user.click(next());expect(props.onNavigate).not.toHaveBeenCalled();expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
 });
 it('starts the next student from their own card: nothing pending, the new header, and a note for screen readers',async()=>{
  const user=userEvent.setup(),props:MarkReportCardModalProps={name:'Idris Patel',details:'d',levelId:'Splash7',classId:CLASS,enrollmentId:ENR,records:[],context,busy:false,onClose:vi.fn(),onSave:vi.fn(),onPrint:vi.fn(),nav:NAV,onNavigate:vi.fn(),onSaveAndNavigate:vi.fn()};
  const {rerender}=render(<MarkReportCardModal {...props}/>);
  await tick(user);expect(screen.getByText(/1 pending change/)).toBeVisible();
  const dialog=screen.getByRole('dialog');dialog.scrollTop=250;expect(dialog.scrollTop).toBe(250);
  rerender(<MarkReportCardModal {...props} name="Dan Lee" enrollmentId="e-dan" nav={{...NAV,position:4}}/>);
  expect(screen.getByRole('dialog',{name:'Mark report card: Dan Lee'})).toBeVisible();
  expect(box(skillSection(T7),criteria[T1].trim())).not.toBeChecked();expect(screen.getByText('No pending changes',{exact:false})).toBeVisible();expect(dialog.scrollTop).toBe(0);
  expect(screen.getByText('Now marking Dan Lee, student 4 of 9')).toBeInTheDocument();expect(screen.getByText('Student 4 of 9')).toBeVisible();
 });
});
