import {useEffect,useMemo,useRef,useState} from 'react';
import {ActionButton,ModalShell,Notice} from '../../general-components';
import type {ResultRecord} from '../../lib/resultsApi';
import {reportCardMap} from '../../shared/report-cards/reportCards';
import {criterionNameFor,skillNameFor} from './translate';
import type {FixContext} from './oddities';
import {currentCardTicks,levelCriteria,planCardMarks,type CardMarkPlan} from './cardMarking';

const boxClass='h-5 w-5 shrink-0';
const rowClass='flex min-h-11 items-start gap-2 rounded-lg px-2 py-1 text-sm';

export type MarkReportCardModalProps={
 name:string;details:string;
 /** Curriculum level of the swimmer's card; leave empty with `unavailable` when it cannot be resolved. */
 levelId?:string;unavailable?:string;
 classId:string;enrollmentId:string;records:ResultRecord[];context:FixContext;
 busy:boolean;error?:string;notice?:string;
 onClose:()=>void;onSave:(plan:CardMarkPlan,print:boolean)=>void;
 /** Prints the card from what is SAVED, whatever is pending in the form. */
 onPrint:()=>void;
};

function SkillBox({label,state,disabled,onChange}:{label:string;state:'all'|'some'|'none';disabled:boolean;onChange:()=>void}){
 const ref=useRef<HTMLInputElement>(null);
 // Every render: a click clears the browser's own mixed state even when the state did not change.
 useEffect(()=>{if(ref.current)ref.current.indeterminate=state==='some'});
 return <label className="flex min-h-11 items-center gap-2 font-semibold"><input ref={ref} type="checkbox" className={boxClass} checked={state==='all'} disabled={disabled} onChange={onChange}/>{label}</label>;
}

function MarkForm({levelId,classId,enrollmentId,records,context,busy,onSave,onPrint,onPending}:Pick<MarkReportCardModalProps,'classId'|'enrollmentId'|'records'|'context'|'busy'|'onSave'|'onPrint'>&{levelId:string;onPending:(n:number)=>void}){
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
  </div>
  <p id="mark-print-hint" className="mt-2 text-sm text-secondary/80">{pending>0?`Print card prints what is saved. Your ${pending} unsaved ${pending===1?'change is':'changes are'} not printed.`:'Print card prints the marks that are saved.'}</p>
 </>;
}

/** Temporary marking of one swimmer's report card from the website: tick skills or single subskills, then save as ordinary attempts. */
export function MarkReportCardModal({name,details,levelId,unavailable,classId,enrollmentId,records,context,busy,error,notice,onClose,onSave,onPrint}:MarkReportCardModalProps){
 // The panel scrolls (ModalShell), so a result that arrives after pressing Save at the bottom is brought into view.
 const status=useRef<HTMLDivElement>(null);
 useEffect(()=>{if(error||notice)status.current?.scrollIntoView?.({block:'nearest'})},[error,notice]);
 // Closing (Escape, X, backdrop) with unsaved edits asks first; nothing closes while a save is in flight, so it cannot be lost.
 const [pending,setPending]=useState(0),[confirming,setConfirming]=useState(false);
 const close=()=>{if(confirming)return;if(pending===0)onClose();else if(!busy)setConfirming(true);};
 const closeRef=useRef(close);closeRef.current=close;
 useEffect(()=>{const onKey=(e:KeyboardEvent)=>{if(e.key==='Escape'){if(confirming)setConfirming(false);else closeRef.current();}};window.addEventListener('keydown',onKey);return()=>window.removeEventListener('keydown',onKey)},[confirming]);
 useEffect(()=>{if(pending===0)setConfirming(false)},[pending]);

 const usable=!unavailable&&!!levelId&&levelCriteria(levelId).length>0;
 return <ModalShell title={`Mark report card: ${name}`} description={details} onClose={close} closeLabel="Close report card marks" panelClassName="max-h-[90vh] overflow-y-auto max-sm:p-4 [overflow-wrap:anywhere] max-lg:max-h-[min(90vh,calc(100dvh-3rem))]"
  notice={<div ref={status}>{error&&<p role="alert" className="rounded-card border-2 border-danger/30 bg-danger/10 p-3 text-sm font-semibold text-danger">{error}</p>}{notice&&<p role="status" className="rounded-card border-2 border-secondary/20 bg-bg p-3 text-sm font-semibold">{notice}</p>}</div>}>
  {confirming&&<div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-6" role="presentation" onClick={()=>setConfirming(false)}>
   <div role="alertdialog" aria-modal="true" aria-labelledby="mark-discard-title" className="w-full max-w-md rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-xl">
    <p id="mark-discard-title" className="text-lg font-semibold">Discard {pending} unsaved {pending===1?'change':'changes'}?</p>
    <p className="mt-2 text-sm">The marks for {name} that you have not saved will be lost.</p>
    <div className="mt-4 flex flex-wrap gap-3"><ActionButton className="max-lg:min-h-11" autoFocus variant="primary" onClick={()=>setConfirming(false)}>Keep editing</ActionButton><ActionButton className="max-lg:min-h-11" variant="outline" onClick={onClose}>Discard changes</ActionButton></div>
   </div></div>}
  {usable?<MarkForm levelId={levelId!} classId={classId} enrollmentId={enrollmentId} records={records} context={context} busy={busy} onSave={onSave} onPrint={onPrint} onPending={setPending}/>
   :<p className="mt-4">{unavailable??(levelId?`There are no skills to mark for ${levelId}.`:'Marking is not available for this swimmer.')}</p>}
 </ModalShell>;
}
