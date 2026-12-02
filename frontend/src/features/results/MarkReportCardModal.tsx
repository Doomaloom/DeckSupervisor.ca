import {useEffect,useMemo,useRef,useState,useSyncExternalStore,type MutableRefObject} from 'react';
import {ChevronLeftIcon,ChevronRightIcon} from '@heroicons/react/24/outline';
import {ActionButton,ModalShell,Notice} from '../../general-components';
import type {ResultRecord} from '../../lib/resultsApi';
import {reportCardMap} from '../../shared/report-cards/reportCards';
import {criterionNameFor,skillNameFor} from './translate';
import type {FixContext} from './oddities';
import {currentCardTicks,levelCriteria,planCardMarks,type CardMarkPlan} from './cardMarking';

const boxClass='h-5 w-5 shrink-0';
const rowClass='flex min-h-11 items-start gap-2 rounded-lg px-2 py-1 text-sm';

export type MarkNavTarget={enrollmentId:string;name:string};
/** Where this swimmer sits among the markable swimmers of the class, in the order of the class card. */
export type MarkNav={position:number;total:number;previous?:MarkNavTarget;next?:MarkNavTarget};
type NavDir='previous'|'next';
export type MarkReportCardModalProps={
 name:string;details:string;
 /** Curriculum level of the swimmer's card; leave empty with `unavailable` when it cannot be resolved. */
 levelId?:string;unavailable?:string;
 classId:string;enrollmentId:string;records:ResultRecord[];context:FixContext;
 busy:boolean;error?:string;notice?:string;
 onClose:()=>void;onSave:(plan:CardMarkPlan,print:boolean)=>void;
 /** Prints the card from what is SAVED, whatever is pending in the form. */
 onPrint:()=>void;
 /** Previous and next markable swimmer of the same class; with fewer than two markable swimmers the controls are not shown. */
 nav?:MarkNav;
 /** Switches to another swimmer; the page shows their card and clears its own notice and error. */
 onNavigate?:(enrollmentId:string)=>void;
 /** Saves the plan like Save marks and moves to the swimmer only when that worked. */
 onSaveAndNavigate?:(plan:CardMarkPlan,enrollmentId:string)=>void;
};
type NavWish={enrollmentId:string;name:string;dir:NavDir};
const desktopQuery='(min-width: 1024px)';
// The page's own lg breakpoint: phones and tablets get the pinned bar at the bottom, desktops a bar that sticks to the top of the popup.
const useDesktop=()=>useSyncExternalStore(cb=>{const m=window.matchMedia?.(desktopQuery);m?.addEventListener?.('change',cb);return()=>m?.removeEventListener?.('change',cb)},()=>!!window.matchMedia?.(desktopQuery).matches,()=>false);

function NavControls({nav,busy,className,onGo}:{nav:MarkNav;busy:boolean;className:string;onGo:(t:MarkNavTarget,dir:NavDir)=>void}){
 const btn=(dir:NavDir)=>{const t=nav[dir],Icon=dir==='previous'?ChevronLeftIcon:ChevronRightIcon,label=dir==='previous'?'Previous':'Next';
  return <ActionButton data-mark-nav={dir} className="inline-flex items-center justify-center gap-1 max-lg:min-h-11 max-lg:min-w-11 max-sm:px-2" variant="outline" size="sm" disabled={busy||!t} aria-label={t?`${label} student: ${t.name}`:`${label} student: none`} onClick={()=>t&&onGo(t,dir)}>
   {dir==='previous'&&<Icon aria-hidden="true" className="h-5 w-5"/>}<span className="max-sm:hidden">{label}</span>{dir==='next'&&<Icon aria-hidden="true" className="h-5 w-5"/>}</ActionButton>;};
 return <div role="group" aria-label="Move between students" data-component="mark-student-nav" className={className}>{btn('previous')}<span className="whitespace-nowrap px-1 text-sm font-semibold tabular-nums">Student {nav.position} of {nav.total}</span>{btn('next')}</div>;
}

function SkillBox({label,state,disabled,onChange}:{label:string;state:'all'|'some'|'none';disabled:boolean;onChange:()=>void}){
 const ref=useRef<HTMLInputElement>(null);
 // Every render: a click clears the browser's own mixed state even when the state did not change.
 useEffect(()=>{if(ref.current)ref.current.indeterminate=state==='some'});
 return <label className="flex min-h-11 items-center gap-2 font-semibold"><input ref={ref} type="checkbox" className={boxClass} checked={state==='all'} disabled={disabled} onChange={onChange}/>{label}</label>;
}

function MarkForm({levelId,classId,enrollmentId,records,context,busy,nav,onSave,onPrint,onPending,onGo,planRef,refocus}:Pick<MarkReportCardModalProps,'classId'|'enrollmentId'|'records'|'context'|'busy'|'onSave'|'onPrint'>&{levelId:string;nav?:MarkNav;onPending:(n:number)=>void;onGo:(t:MarkNavTarget,dir:NavDir)=>void;planRef:MutableRefObject<CardMarkPlan|null>;refocus:MutableRefObject<NavDir|null>}){
 const skills=useMemo(()=>levelCriteria(levelId),[levelId]);
 const unmapped=useMemo(()=>new Set((reportCardMap(levelId)?.unmapped??[]).map(u=>u.criterionId)),[levelId]);
 const scope=useMemo(()=>records.filter(r=>r.classId===classId&&r.enrollmentId===enrollmentId),[records,classId,enrollmentId]);
 const current=useMemo(()=>currentCardTicks(scope,levelId,context.curriculumVersion),[scope,levelId,context.curriculumVersion]);
 const currentKey=[...current].sort().join('|');
 const [desired,setDesired]=useState<Set<string>>(()=>new Set(current));
 // After a save (or a refresh) the card ticks change; the form then starts again from what is saved.
 const first=useRef(true);
 useEffect(()=>{if(first.current){first.current=false;return}setDesired(new Set(current))},[currentKey]);
 const latest=useRef(context);latest.current=context;
 const desiredKey=[...desired].sort().join('|');
 const plan=useMemo<CardMarkPlan>(()=>planCardMarks({records:scope,classId,enrollmentId,levelId,desired,context:latest.current}),[scope,classId,enrollmentId,levelId,desiredKey]);
 planRef.current=plan;
 const desktop=useDesktop();
 // After switching swimmers the form starts again; focus goes back to the button that was pressed (or its partner when that was the last or first swimmer).
 useEffect(()=>{const d=refocus.current;if(!d)return;const q=(x:NavDir)=>document.querySelector<HTMLButtonElement>(`[data-mark-nav="${x}"]:not(:disabled)`);const el=q(d)??q(d==='next'?'previous':'next');if(el){el.focus();refocus.current=null}},[]);
 const all=skills.flatMap(s=>s.criteria);
 const pending=all.filter(id=>desired.has(id)!==current.has(id)).length;
 useEffect(()=>{onPending(pending)},[pending]);
 useEffect(()=>()=>onPending(0),[]);
 const canSave=!busy&&plan.possible&&plan.operations.length>0;
 const set=(ids:string[],on:boolean)=>setDesired(()=>{const n=new Set(desired);for(const id of ids){if(on)n.add(id);else n.delete(id);}return n;});
 const clear=()=>setDesired(new Set());
 const stateOf=(ids:string[])=>{const n=ids.filter(id=>desired.has(id)).length;return n===0?'none' as const:n===ids.length?'all' as const:'some' as const;};
 const tickedSkills=skills.filter(s=>s.criteria.length&&stateOf(s.criteria)==='all').length;
 return <>
  {nav&&desktop&&<NavControls nav={nav} busy={busy} onGo={onGo} className="sticky -top-8 z-10 -mx-8 mt-4 flex items-center justify-between gap-3 border-y-2 border-secondary/20 bg-accent px-8 py-2"/>}
  <div className="mt-4 flex flex-wrap items-center gap-3">
   <ActionButton className="max-lg:min-h-11" variant="outline" size="sm" disabled={busy} onClick={()=>set(all,true)}>Mark all skills complete</ActionButton>
   <ActionButton className="max-lg:min-h-11" variant="outline" size="sm" disabled={busy} onClick={clear}>Clear</ActionButton>
   <span role="status" className="text-sm text-secondary/80">{tickedSkills} of {skills.length} skills fully ticked · {pending===0?'No pending changes':`${pending} pending ${pending===1?'change':'changes'}`}</span>
  </div>
  {(plan.warnings.length>0||!plan.possible)&&<Notice className="mt-4" tone={plan.possible?'warning':'danger'} role={plan.possible?'status':'alert'}><p>{plan.possible?'Check before saving:':'This cannot be saved yet:'}</p><ul className="list-disc pl-5">{plan.warnings.map(w=><li key={w}>{w}</li>)}</ul></Notice>}
  <ul className="mt-4 flex flex-col gap-3">{skills.map(({skillId,criteria})=>{
   const title=skillNameFor(undefined,skillId);
   return <li key={skillId}><section aria-label={title} className="rounded-2xl border-2 border-secondary/20 bg-bg p-3">
    <SkillBox label={title} state={stateOf(criteria)} disabled={busy} onChange={()=>set(criteria,stateOf(criteria)!=='all')}/>
    <ul className="ml-7 mt-1 flex flex-col">{criteria.map(id=>{
     const label=criterionNameFor(undefined,id).trim();
     return <li key={id}><label className={rowClass}><input type="checkbox" className={boxClass} checked={desired.has(id)} disabled={busy} onChange={()=>set([id],!desired.has(id))}/>
      <span>{label}{unmapped.has(id)&&<span className="block text-xs text-secondary/80">not on the printed card</span>}</span></label></li>;})}</ul>
   </section></li>;})}</ul>
  {plan.possible&&plan.changes.length>0&&<details className="mt-4"><summary className="cursor-pointer font-semibold max-lg:py-2.5">What will be saved ({plan.changes.length})</summary><ul className="mt-2 list-disc pl-5 text-sm">{plan.changes.map(c=><li key={c}>{c}</li>)}</ul></details>}
  <div className="mt-6 flex flex-wrap gap-3 max-lg:sticky max-lg:z-10 max-lg:border-t-2 max-lg:border-secondary/20 max-lg:bg-accent max-lg:py-3 max-md:-bottom-4 max-md:-mx-4 max-md:px-4 max-sm:gap-2 md:max-lg:-bottom-8 md:max-lg:-mx-8 md:max-lg:px-8">
   <ActionButton className="max-lg:min-h-11 max-sm:px-3" variant="primary" disabled={!canSave} onClick={()=>onSave(plan,false)}>Save marks</ActionButton>
   <ActionButton className="max-lg:min-h-11 max-sm:px-3" variant="outline" disabled={!canSave} onClick={()=>onSave(plan,true)}>Save and print card</ActionButton>
   <ActionButton className="max-lg:min-h-11 max-sm:px-3" variant="outline" disabled={busy} aria-describedby="mark-print-hint" onClick={onPrint}>Print card</ActionButton>
   {nav&&!desktop&&<NavControls nav={nav} busy={busy} onGo={onGo} className="ml-auto flex items-center"/>}
  </div>
  <p id="mark-print-hint" className="mt-2 text-sm text-secondary/80">{pending>0?`Print card prints what is saved. Your ${pending} unsaved ${pending===1?'change is':'changes are'} not printed.`:'Print card prints the marks that are saved.'}</p>
 </>;
}

/** Temporary marking of one swimmer's report card from the website: tick skills or single subskills, then save as ordinary attempts. */
export function MarkReportCardModal({name,details,levelId,unavailable,classId,enrollmentId,records,context,busy,error,notice,nav,onClose,onSave,onPrint,onNavigate,onSaveAndNavigate}:MarkReportCardModalProps){
 // The panel scrolls (ModalShell), so a result that arrives after pressing Save at the bottom is brought into view.
 const status=useRef<HTMLDivElement>(null);
 useEffect(()=>{if(error||notice)status.current?.scrollIntoView?.({block:'nearest'})},[error,notice]);
 // Closing (Escape, X, backdrop) with unsaved edits asks first; nothing closes while a save is in flight, so it cannot be lost.
 const [pending,setPending]=useState(0),[confirming,setConfirming]=useState(false);
 // Moving to another swimmer with edits pending asks first as well; either question is answered or dismissed before anything else happens.
 const [moving,setMoving]=useState<NavWish|null>(null),planRef=useRef<CardMarkPlan|null>(null),refocus=useRef<NavDir|null>(null),top=useRef<HTMLDivElement>(null);
 const asking=confirming||!!moving;
 const close=()=>{if(asking)return;if(pending===0)onClose();else if(!busy)setConfirming(true);};
 const closeRef=useRef(close);closeRef.current=close;
 useEffect(()=>{const onKey=(e:KeyboardEvent)=>{if(e.key==='Escape'){if(confirming)setConfirming(false);else if(moving)setMoving(null);else closeRef.current();}};window.addEventListener('keydown',onKey);return()=>window.removeEventListener('keydown',onKey)},[confirming,moving]);
 useEffect(()=>{if(pending===0){setConfirming(false);setMoving(null)}},[pending]);
 const focusNav=(d:NavDir)=>{const q=(x:NavDir)=>document.querySelector<HTMLButtonElement>(`[data-mark-nav="${x}"]:not(:disabled)`);(q(d)??q(d==='next'?'previous':'next'))?.focus()};
 // Keeping the edits (or a failed save) leaves focus on the button that was pressed instead of on nothing.
 const wasMoving=useRef(false);
 useEffect(()=>{if(!moving&&wasMoving.current&&refocus.current&&!busy){focusNav(refocus.current);refocus.current=null}wasMoving.current=!!moving},[moving]);
 useEffect(()=>{if(!busy&&refocus.current){focusNav(refocus.current);refocus.current=null}},[busy]);
 const go=(t:NavWish)=>{setMoving(null);refocus.current=t.dir;onNavigate?.(t.enrollmentId)};
 const wish=(t:MarkNavTarget,dir:NavDir)=>{if(busy||asking)return;const w={...t,dir};refocus.current=dir;if(pending===0)go(w);else setMoving(w);};
 // A new swimmer starts at the top of the scrolling popup, and a screen reader is told who is being marked now.
 const [announce,setAnnounce]=useState(''),firstSwimmer=useRef(true);
 useEffect(()=>{if(firstSwimmer.current){firstSwimmer.current=false;return}const panel=top.current?.closest('[role="dialog"]');if(panel)panel.scrollTop=0;setAnnounce(`Now marking ${name}${nav?`, student ${nav.position} of ${nav.total}`:''}`)},[enrollmentId]);
 const navOn=nav&&nav.total>1&&onNavigate&&onSaveAndNavigate?nav:undefined;
 const plan=planRef.current,cannotSave=!plan||!plan.possible||plan.operations.length===0;

 const usable=!unavailable&&!!levelId&&levelCriteria(levelId).length>0;
 return <ModalShell title={`Mark report card: ${name}`} description={details} onClose={close} closeLabel="Close report card marks" panelClassName="max-h-[90vh] overflow-y-auto max-sm:p-4 [overflow-wrap:anywhere] max-lg:max-h-[min(90vh,calc(100dvh-3rem))]"
  notice={<div ref={status}>{error&&<p role="alert" className="rounded-card border-2 border-danger/30 bg-danger/10 p-3 text-sm font-semibold text-danger">{error}</p>}{notice&&<p role="status" className="rounded-card border-2 border-secondary/20 bg-bg p-3 text-sm font-semibold">{notice}</p>}</div>}>
  <div ref={top} aria-live="polite" className="sr-only">{announce}</div>
  {moving&&<div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-6" role="presentation" onClick={()=>setMoving(null)}>
   <div role="alertdialog" aria-modal="true" aria-labelledby="mark-move-title" className="w-full max-w-md rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-xl" onClick={e=>e.stopPropagation()}>
    <p id="mark-move-title" className="text-lg font-semibold">Save changes for {name} before moving on?</p>
    <p className="mt-2 text-sm">You have {pending} unsaved {pending===1?'change':'changes'}. Moving on to {moving.name}.</p>
    {cannotSave&&<p className="mt-2 text-sm font-semibold text-danger">These changes cannot be saved yet, so they can only be kept or discarded.</p>}
    <div className="mt-4 flex flex-wrap gap-3"><ActionButton className="max-lg:min-h-11" variant="primary" disabled={busy||cannotSave} onClick={()=>{if(plan&&onSaveAndNavigate){setMoving(null);refocus.current=moving.dir;onSaveAndNavigate(plan,moving.enrollmentId)}}}>Save and continue</ActionButton><ActionButton className="max-lg:min-h-11" variant="outline" disabled={busy} onClick={()=>go(moving)}>Discard and continue</ActionButton><ActionButton className="max-lg:min-h-11" autoFocus variant="outline" onClick={()=>setMoving(null)}>Keep editing</ActionButton></div>
   </div></div>}
  {confirming&&<div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-6" role="presentation" onClick={()=>setConfirming(false)}>
   <div role="alertdialog" aria-modal="true" aria-labelledby="mark-discard-title" className="w-full max-w-md rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-xl">
    <p id="mark-discard-title" className="text-lg font-semibold">Discard {pending} unsaved {pending===1?'change':'changes'}?</p>
    <p className="mt-2 text-sm">The marks for {name} that you have not saved will be lost.</p>
    <div className="mt-4 flex flex-wrap gap-3"><ActionButton className="max-lg:min-h-11" autoFocus variant="primary" onClick={()=>setConfirming(false)}>Keep editing</ActionButton><ActionButton className="max-lg:min-h-11" variant="outline" onClick={onClose}>Discard changes</ActionButton></div>
   </div></div>}
  {usable?<MarkForm key={`${classId}:${enrollmentId}`} levelId={levelId!} classId={classId} enrollmentId={enrollmentId} records={records} context={context} busy={busy} nav={navOn} onSave={onSave} onPrint={onPrint} onPending={setPending} onGo={wish} planRef={planRef} refocus={refocus}/>
   :<p className="mt-4">{unavailable??(levelId?`There are no skills to mark for ${levelId}.`:'Marking is not available for this swimmer.')}</p>}
 </ModalShell>;
}
