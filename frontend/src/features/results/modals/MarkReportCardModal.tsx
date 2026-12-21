import {useEffect,useMemo,useRef,useState,type KeyboardEvent,type MutableRefObject} from 'react';
import {ChevronLeftIcon,ChevronRightIcon,XMarkIcon} from '@heroicons/react/24/outline';
import {ActionButton,Notice} from '../../../general-components';
import type {ResultRecord} from '../../../lib/api/results/results';
import {reportCardMap} from '../../../workflows/swimming/report-cards/reportCards';
import {criterionNameFor,skillNameFor,successfulByCurrentSkill} from '../../../workflows/swimming/curriculum/results/translate';
import type {FixContext} from '../assessment/oddities';
import {currentCardTicks,levelCriteria,planCardMarks,type CardMarkPlan} from '../assessment/cardMarking';
import {AttendanceDays,type AttendanceStatus,type AttendanceTapResult} from '../components/AttendanceDays';
import {hasCurriculumSkills,levelName,outcomeLevels,outcomeOf,planOutcome,recommendedLevel,sameOutcome,type Outcome} from '../assessment/outcomes';
import {selectClass} from '../../../shared/components/formStyles';

const boxClass='h-5 w-5 shrink-0';
const rowClass='flex min-h-11 items-start gap-2 rounded-lg px-2 py-1 text-sm';

type MarkNavTarget={enrollmentId:string;name:string};
/** Where this swimmer sits among the active swimmers of the class, in the order of the class card. */
export type MarkNav={position:number;total:number;previous?:MarkNavTarget;next?:MarkNavTarget};
type MarkTab='attendance'|'skills';
/**
 * 'saved' and 'review' (saved, but a supervisor has to look at some of it) let the popup move on; 'failed' keeps it where it is.
 * 'outcome_refused': everything but the completion override was saved and the server refused the override (for example before
 * its database update); the popup stays and puts the override back to what is saved, so the swimmer can be left afterwards.
 */
export type MarkSaveResult='saved'|'review'|'failed'|'outcome_refused';
export type MarkReportCardModalProps={
 name:string;details:string;
 /** Curriculum level of the swimmer's card; leave empty with `unavailable` when it cannot be resolved. */
 levelId?:string;unavailable?:string;
 classId:string;enrollmentId:string;records:ResultRecord[];context:FixContext;
 busy:boolean;error?:string;notice?:string;
 lessonDates:string[];attendanceOf:(date:string)=>AttendanceStatus;
 /** The swimmer left the class: attendance is shown but cannot be changed. */
 attendanceLocked?:boolean;today?:string;
 nav:MarkNav;
 onClose:()=>void;
 /** Shows another swimmer (or the same one after a tab switch); keep a review notice for the swimmer just submitted. */
 onNavigate:(enrollmentId:string,reviewed?:boolean)=>void;
 /** Saves the skill ticks of the swimmer on screen. */
 onSaveMarks:(plan:CardMarkPlan)=>Promise<MarkSaveResult>;
 /** Saves one attendance day at once; rejects with the reason when it was not saved. */
 onAttendance:(date:string,status:AttendanceStatus)=>Promise<AttendanceTapResult>;
};

function SkillBox({label,state,disabled,onChange}:{label:string;state:'all'|'some'|'none';disabled:boolean;onChange:()=>void}){
 const ref=useRef<HTMLInputElement>(null);
 // Every render: a click clears the browser's own mixed state even when the state did not change.
 useEffect(()=>{if(ref.current)ref.current.indeterminate=state==='some'});
 return <label className="flex min-h-11 items-center gap-2 font-semibold"><input ref={ref} type="checkbox" className={boxClass} checked={state==='all'} disabled={disabled} onChange={onChange}/>{label}</label>;
}

function MarkForm({levelId,classId,enrollmentId,records,context,busy,onPending,planRef,resetOutcomeRef}:Pick<MarkReportCardModalProps,'classId'|'enrollmentId'|'records'|'context'|'busy'>&{levelId:string;onPending:(n:number)=>void;planRef:MutableRefObject<CardMarkPlan|null>;resetOutcomeRef:MutableRefObject<(()=>void)|null>}){
 const skills=useMemo(()=>levelCriteria(levelId),[levelId]);
 const unmapped=useMemo(()=>new Set((reportCardMap(levelId)?.unmapped??[]).map(u=>u.criterionId)),[levelId]);
 const scope=useMemo(()=>records.filter(r=>r.classId===classId&&r.enrollmentId===enrollmentId),[records,classId,enrollmentId]);
 const current=useMemo(()=>currentCardTicks(scope,levelId,context.curriculumVersion),[scope,levelId,context.curriculumVersion]);
 const currentKey=[...current].sort().join('|');
 const [desired,setDesired]=useState<Set<string>>(()=>new Set(current));
 // After a save (or a refresh) the card ticks change; the form then starts again from what is saved.
 const first=useRef(true);
 // The per-skill choice to keep successful attempts as checks (see keepOf) starts again from its default at the same moments.
 const [keepChoice,setKeepChoice]=useState<Map<string,boolean>>(()=>new Map());
 useEffect(()=>{if(first.current){first.current=false;return}setDesired(new Set(current));setKeepChoice(new Map())},[currentKey]);
 const latest=useRef(context);latest.current=context;
 const desiredKey=[...desired].sort().join('|');
 // The completion override is saved with the ticks, in the same request, and starts again from what is saved in the same way.
 const savedOutcome=useMemo(()=>outcomeOf(scope,enrollmentId),[scope,enrollmentId]),savedOutcomeKey=`${!!savedOutcome.pass}|${savedOutcome.nextLevel??''}|${!!savedOutcome.hideResult}`;
 const [outcome,setOutcome]=useState<Outcome>(savedOutcome);
 const firstOutcome=useRef(true);
 useEffect(()=>{if(firstOutcome.current){firstOutcome.current=false;return}setOutcome(savedOutcome)},[savedOutcomeKey]);
 resetOutcomeRef.current=()=>setOutcome(savedOutcome);
 const outcomeKey=`${!!outcome.pass}|${outcome.nextLevel??''}|${!!outcome.hideResult}`;
 const successes=useMemo(()=>successfulByCurrentSkill(scope),[scope]);
 // A skill that is only partly ticked normally keeps no fully successful attempt (no checks on the attendance sheet); the default is to keep them while its boxes are as saved.
 const partial=(criteria:string[])=>criteria.some(id=>!desired.has(id)),changed=(criteria:string[])=>criteria.some(id=>desired.has(id)!==current.has(id));
 const keepOf=(skillId:string,criteria:string[])=>keepChoice.get(skillId)??!changed(criteria);
 const clearList=skills.filter(s=>s.criteria.length&&partial(s.criteria)&&!keepOf(s.skillId,s.criteria)),clearKey=clearList.map(s=>s.skillId).join('|');
 // Partly ticked skills that would still print checks on the attendance sheet; one button stops them all.
 const kept=skills.filter(s=>partial(s.criteria)&&(successes[s.skillId]??0)>0&&keepOf(s.skillId,s.criteria));
 const skillPlan=useMemo<CardMarkPlan>(()=>planCardMarks({records:scope,classId,enrollmentId,levelId,desired,clearSkills:new Set(clearList.map(s=>s.skillId)),context:latest.current}),[scope,classId,enrollmentId,levelId,desiredKey,clearKey]);
 const outcomeOp=useMemo(()=>planOutcome(scope,{classId,enrollmentId,desired:outcome,context:latest.current}),[scope,classId,enrollmentId,outcomeKey]);
 const plan=useMemo<CardMarkPlan>(()=>outcomeOp?{...skillPlan,operations:[...skillPlan.operations,outcomeOp],outcomeOperationId:outcomeOp.operationId}:skillPlan,[skillPlan,outcomeOp]);
 planRef.current=plan;
 const all=skills.flatMap(s=>s.criteria);
 const pending=all.filter(id=>desired.has(id)!==current.has(id)).length+clearList.filter(s=>!changed(s.criteria)&&(successes[s.skillId]??0)>0).length+(sameOutcome(outcome,savedOutcome)?0:1);
 // Every box ticked is how the card reads complete (the plan warns when the attempts behind the boxes would still not complete a skill).
 const completeFromSkills=all.length>0&&all.every(id=>desired.has(id)),automatic=recommendedLevel(levelId,completeFromSkills,{pass:outcome.pass});
 useEffect(()=>{onPending(pending)},[pending]);
 useEffect(()=>()=>{onPending(0);planRef.current=null},[]);
 const set=(ids:string[],on:boolean)=>setDesired(()=>{const n=new Set(desired);for(const id of ids){if(on)n.add(id);else n.delete(id);}return n;});
 const clear=()=>setDesired(new Set());
 const stateOf=(ids:string[])=>{const n=ids.filter(id=>desired.has(id)).length;return n===0?'none' as const:n===ids.length?'all' as const:'some' as const;};
 const tickedSkills=skills.filter(s=>s.criteria.length&&stateOf(s.criteria)==='all').length;
 return <>
  <div className="mt-4 flex flex-wrap items-center gap-3">
   <ActionButton className="min-h-11" variant="outline" size="sm" disabled={busy} onClick={()=>set(all,true)}>Mark all skills complete</ActionButton>
   <ActionButton className="min-h-11" variant="outline" size="sm" disabled={busy} onClick={clear}>Clear</ActionButton>
   <ActionButton className="min-h-11" variant="outline" size="sm" disabled={busy||!kept.length} onClick={()=>{const n=new Map(keepChoice);for(const k of kept)n.set(k.skillId,false);setKeepChoice(n)}}>No checks for partly marked skills</ActionButton>
   <span role="status" className="text-sm text-secondary/80">{tickedSkills} of {skills.length} skills fully ticked · {pending===0?'No pending changes':`${pending} pending ${pending===1?'change':'changes'}`}</span>
  </div>
  {(plan.warnings.length>0||!plan.possible)&&<Notice className="mt-4" tone={plan.possible?'warning':'danger'} role={plan.possible?'status':'alert'}><p>{plan.possible?'Check before moving on:':'This cannot be saved yet:'}</p><ul className="list-disc pl-5">{plan.warnings.map(w=><li key={w}>{w}</li>)}</ul></Notice>}
  <ul className="mt-4 flex flex-col gap-3">{skills.map(({skillId,criteria})=>{
   const title=skillNameFor(undefined,skillId);
   return <li key={skillId}><section aria-label={title} className="rounded-2xl border-2 border-secondary/20 bg-bg p-3">
    <SkillBox label={title} state={stateOf(criteria)} disabled={busy} onChange={()=>set(criteria,stateOf(criteria)!=='all')}/>
    <ul className="ml-7 mt-1 flex flex-col">{criteria.map(id=>{
     const label=criterionNameFor(undefined,id).trim();
     return <li key={id}><label className={rowClass}><input type="checkbox" className={boxClass} checked={desired.has(id)} disabled={busy} onChange={()=>set([id],!desired.has(id))}/>
      <span>{label}{unmapped.has(id)&&<span className="block text-xs text-secondary/80">not on the printed card</span>}</span></label></li>;})}
     {partial(criteria)&&(successes[skillId]??0)>0&&<li><label className={rowClass}><input type="checkbox" className={boxClass} checked={keepOf(skillId,criteria)} disabled={busy} onChange={()=>setKeepChoice(new Map(keepChoice).set(skillId,!keepOf(skillId,criteria)))}/><span>Keep this skill's successful attempts as checks on the attendance sheet</span></label></li>}</ul>
   </section></li>;})}</ul>
  <section aria-labelledby="mark-completion" data-component="mark-completion" className="mt-4 rounded-2xl border-2 border-secondary/20 bg-bg p-3">
   <h4 id="mark-completion" className="font-semibold">Completion</h4>
   {completeFromSkills?<p className="flex min-h-11 items-center px-2 text-sm">Level complete from the skills.</p>
    :<label className={rowClass}><input type="checkbox" className={boxClass} checked={!!outcome.pass} disabled={busy} onChange={e=>setOutcome({...outcome,pass:e.target.checked||undefined})}/><span>Pass this level even though some skills are not complete</span></label>}
   <label className="mt-2 flex flex-col gap-1 px-2 text-sm font-semibold">Recommended next level
    <select className={`${selectClass} min-h-11 max-lg:text-base`} value={outcome.nextLevel??''} disabled={busy} onChange={e=>setOutcome({...outcome,nextLevel:e.target.value||undefined})}>
     <option value="">Automatic ({levelName(automatic)})</option>
     {outcomeLevels.map(id=><option key={id} value={id}>{levelName(id)}</option>)}
    </select></label>
   <label className={rowClass}><input type="checkbox" className={boxClass} checked={!!outcome.hideResult} disabled={busy} onChange={e=>setOutcome({...outcome,hideResult:e.target.checked||undefined})}/><span>Leave completion, next level and highlights off the completed attendance sheet</span></label>
  </section>
 </>;
}

const tabLabel:Record<MarkTab,string>={attendance:'Attendance',skills:'Skills'};
const tabs:MarkTab[]=['attendance','skills'];
const navButtonClass='inline-flex min-h-12 w-24 shrink-0 items-center justify-center gap-1 rounded-2xl border-2 border-secondary bg-bg px-2 text-base font-semibold text-secondary transition hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50 sm:w-32';

/**
 * One popup per student (phones and desktop): an Attendance tab and a Skills tab, Last and Next at the bottom.
 * It is presentational; the page saves. Attendance taps save at once; skill ticks are saved when the popup leaves the student, the tab or closes.
 */
export function MarkReportCardModal({name,details,levelId,unavailable,classId,enrollmentId,records,context,busy,error,notice,lessonDates,attendanceOf,attendanceLocked,today,nav,onClose,onNavigate,onSaveMarks,onAttendance}:MarkReportCardModalProps){
 const [tab,setTab]=useState<MarkTab>('attendance'),[pending,setPending]=useState(0),[saving,setSaving]=useState(false),[attSaving,setAttSaving]=useState(0);
 const [blocked,setBlocked]=useState<{plan:CardMarkPlan|null;go:()=>void}|null>(null);
 const pendingRef=useRef(0),planRef=useRef<CardMarkPlan|null>(null),resetOutcomeRef=useRef<(()=>void)|null>(null),savingRef=useRef(false),mounted=useRef(true),scroller=useRef<HTMLDivElement>(null),tabRefs=useRef<Record<MarkTab,HTMLButtonElement|null>>({attendance:null,skills:null});
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
 const onPending=(n:number)=>{pendingRef.current=n;setPending(n)};
 /** Runs `go` at once, or after the pending skill ticks were saved; a failed or impossible save keeps everything where it is. */
 const [draft,setDraft]=useState(0);
 const navigate=(id:string,reviewed?:boolean)=>reviewed?onNavigate(id,true):onNavigate(id);
 const leave=async(go:(reviewed?:boolean)=>void)=>{
  if(savingRef.current||blocked)return;
  if(tab!=='skills'||pendingRef.current===0){go();return}
  const plan=planRef.current;
  if(!plan||!plan.possible){setBlocked({plan,go});return}
  if(!plan.operations.length){go();return}
  savingRef.current=true;setSaving(true);
  let out:MarkSaveResult='failed';
  try{out=await onSaveMarks(plan)}finally{savingRef.current=false;if(mounted.current)setSaving(false)}
  if(out==='outcome_refused'&&mounted.current)resetOutcomeRef.current?.();
  if((out==='saved'||out==='review')&&mounted.current){
   pendingRef.current=0;planRef.current=null;setPending(0);setDraft(n=>n+1);
   go(out==='review');
  }
 };
 const close=()=>void leave(onClose);
 const closeRef=useRef(close);closeRef.current=close;
 const blockedRef=useRef(blocked);blockedRef.current=blocked;
 useEffect(()=>{const onKey=(e:globalThis.KeyboardEvent)=>{if(e.key!=='Escape')return;if(blockedRef.current)setBlocked(null);else closeRef.current();};window.addEventListener('keydown',onKey);return()=>window.removeEventListener('keydown',onKey)},[]);
 const switchTab=(t:MarkTab)=>{if(t===tab||busy)return;void leave(reviewed=>{setTab(t);navigate(enrollmentId,reviewed)})};
 const onTabKey=(e:KeyboardEvent<HTMLButtonElement>)=>{
  const i=tabs.indexOf(tab),to=e.key==='ArrowRight'?tabs[(i+1)%tabs.length]:e.key==='ArrowLeft'?tabs[(i+tabs.length-1)%tabs.length]:e.key==='Home'?tabs[0]:e.key==='End'?tabs[tabs.length-1]:null;
  if(!to)return;e.preventDefault();tabRefs.current[to]?.focus();switchTab(to);
 };
 const go=(t?:{enrollmentId:string})=>{if(!t||busy)return;void leave(reviewed=>navigate(t.enrollmentId,reviewed))};
 // A new swimmer starts at the top of the scrolling content, and a screen reader is told who is being marked now.
 const [announce,setAnnounce]=useState(''),firstSwimmer=useRef(true);
 useEffect(()=>{if(firstSwimmer.current){firstSwimmer.current=false;tabRefs.current[tab]?.focus();return}if(scroller.current)scroller.current.scrollTop=0;setAnnounce(`Now marking ${name}, student ${nav.position} of ${nav.total}`);
  // A pressed button that is now disabled (the first or last student) hands focus to its partner.
  if(!document.activeElement||document.activeElement===document.body)document.querySelector<HTMLButtonElement>('[data-mark-nav]:not(:disabled)')?.focus();},[enrollmentId]);
 useEffect(()=>{if(error&&scroller.current)scroller.current.scrollTop=0},[error]);
 const usable=!unavailable&&!!levelId&&hasCurriculumSkills(levelId);
 const status=saving||attSaving>0?'Saving…':tab==='skills'&&pending>0?'Unsaved ticks':error?'Not saved':'All saved';
 const navButton=(dir:'previous'|'next')=>{const t=nav[dir],Icon=dir==='previous'?ChevronLeftIcon:ChevronRightIcon,label=dir==='previous'?'Previous':'Next';
  return <button type="button" data-mark-nav={dir} className={navButtonClass} disabled={busy||saving||!t} aria-label={t?`${label} student: ${t.name}`:`${label} student: none`} onClick={()=>go(t)}>
   {dir==='previous'&&<Icon aria-hidden="true" className="h-5 w-5"/>}{dir==='previous'?'Last':'Next'}{dir==='next'&&<Icon aria-hidden="true" className="h-5 w-5"/>}</button>;};
 return <div className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/40 md:items-center md:p-6" role="presentation" onClick={close}>
  <div role="dialog" aria-modal="true" aria-label={`Mark student: ${name}`} className="relative flex h-[100dvh] w-full max-w-3xl flex-col overflow-hidden bg-accent text-secondary shadow-xl [overflow-wrap:anywhere] md:h-[min(90vh,54rem)] md:rounded-card md:border-2 md:border-secondary/20" onClick={e=>e.stopPropagation()}>
   <div role="tablist" aria-label="What to mark" className="grid shrink-0 grid-cols-2 border-b-2 border-secondary/20">{tabs.map(t=><button key={t} ref={el=>{tabRefs.current[t]=el}} type="button" role="tab" id={`mark-tab-${t}`} aria-selected={tab===t} aria-controls="mark-panel" tabIndex={tab===t?0:-1} disabled={busy&&tab!==t} className={`min-h-12 px-3 text-base transition focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${tab===t?'border-b-4 border-primary bg-accent font-bold':'bg-bg font-semibold text-secondary/80 hover:bg-accent'}`} onClick={()=>switchTab(t)} onKeyDown={onTabKey}>{tabLabel[t]}</button>)}</div>
   <header className="flex shrink-0 items-start justify-between gap-3 px-4 pt-3 md:px-6"><div className="min-w-0"><h3 className="text-xl font-semibold">{name}</h3><p className="text-sm text-secondary/80">{details}</p></div>
    <button type="button" aria-label="Close marking" className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border-2 border-danger text-danger transition hover:bg-danger/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-danger" onClick={close}><XMarkIcon aria-hidden="true" className="h-6 w-6"/></button></header>
   <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 md:px-6">
    <div aria-live="polite" className="sr-only">{announce}</div>
    {error&&<p role="alert" className="mt-3 rounded-card border-2 border-danger/30 bg-danger/10 p-3 text-sm font-semibold text-danger">{error}</p>}
    {notice&&<p role="status" className="mt-3 rounded-card border-2 border-secondary/20 bg-bg p-3 text-sm font-semibold">{notice}</p>}
    <div role="tabpanel" id="mark-panel" aria-labelledby={`mark-tab-${tab}`}>
     {tab==='attendance'?<AttendanceDays key={enrollmentId} name={name} lessonDates={lessonDates} statusOf={attendanceOf} disabled={busy||attendanceLocked} today={today} onSet={onAttendance} onSaving={setAttSaving}/>
      :usable?<MarkForm key={`${classId}:${enrollmentId}:${draft}`} levelId={levelId!} classId={classId} enrollmentId={enrollmentId} records={records} context={context} busy={busy||saving} onPending={onPending} planRef={planRef} resetOutcomeRef={resetOutcomeRef}/>
      :<p className="mt-4">{unavailable??(levelId?`There are no skills to mark for ${levelId}.`:'Marking is not available for this swimmer.')}</p>}
    </div>
   </div>
   <div role="group" aria-label="Move between students" data-component="mark-student-nav" className="flex shrink-0 items-center justify-between gap-2 border-t-2 border-secondary/20 bg-accent px-3 py-2 md:px-6">
    {navButton('previous')}
    <div className="min-w-0 text-center leading-tight"><p className="whitespace-nowrap text-sm font-semibold tabular-nums">Student {nav.position} of {nav.total}</p><p role="status" data-component="mark-save-status" className="text-xs text-secondary/80">{status}</p></div>
    {navButton('next')}
   </div>
  </div>
  {blocked&&<div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-6" role="presentation" onClick={e=>{e.stopPropagation();setBlocked(null)}}>
   <div role="alertdialog" aria-modal="true" aria-labelledby="mark-blocked-title" className="w-full max-w-md rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-xl" onClick={e=>e.stopPropagation()}>
    <p id="mark-blocked-title" className="text-lg font-semibold">These ticks for {name} cannot be saved yet</p>
    <ul className="mt-2 list-disc pl-5 text-sm">{(blocked.plan?.warnings??[]).map(w=><li key={w}>{w}</li>)}</ul>
    <div className="mt-4 flex flex-wrap gap-3"><ActionButton className="min-h-11" autoFocus variant="primary" onClick={()=>setBlocked(null)}>Keep editing</ActionButton><ActionButton className="min-h-11" variant="outline" onClick={()=>{const g=blocked.go;setBlocked(null);g()}}>Discard changes and continue</ActionButton></div>
   </div></div>}
 </div>;
}
