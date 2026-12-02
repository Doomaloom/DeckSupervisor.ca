import {useEffect,useMemo,useRef,useState} from 'react';
import {CheckIcon,ChevronLeftIcon,ChevronRightIcon,XMarkIcon} from '@heroicons/react/24/solid';
import {ActionButton,ModalShell} from '../../general-components';
import {selectClass} from '../decksupervisor/Rosters/constants';

export type AttendanceStatus='present'|'absent'|'unmarked';
export type AttendanceChange={enrollmentId:string;status:AttendanceStatus};
/** 'saved': everything went through; 'review': saved, but some changes wait for a supervisor; 'failed': the page shows why and what really saved; 'stale': the save went through but reloading the latest data failed. */
export type AttendanceSaveResult='saved'|'review'|'failed'|'stale';
/** How long a closed question keeps swallowing input, so a double tap on its button cannot reach the row beneath. */
export const QUESTION_QUIET_MS=350;
export type AttendanceSheetSwimmer={enrollmentId:string;name:string;active:boolean;attendance:(date:string)=>AttendanceStatus};
export type AttendanceSheetModalProps={
 code:string;title:string;instructor:string;lessonDates:string[];swimmers:AttendanceSheetSwimmer[];
 busy:boolean;error?:string;notice?:string;
 /** The last save went through but the reload failed: the rows are not the latest data, so nothing can be saved until Reload works. */
 stale?:boolean;onReload?:()=>void;
 /** Input is ignored for this long after a question closes (0 turns it off); `clock` is the time source, so tests can drive it. */
 quietMs?:number;clock?:()=>number;
 /** The browser's local date (YYYY-MM-DD); tests pass their own. */
 today?:string;
 onClose:()=>void;
 /** Submits only the swimmers whose status differs from what is saved for that date. */
 onSave:(date:string,changes:AttendanceChange[])=>Promise<AttendanceSaveResult>;
};
const isoOf=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
/** "Mon, Oct 26" for an ISO lesson date (built from its parts, so the time zone cannot shift it). */
export function formatLessonDate(iso:string){const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);if(!m)return iso;return new Date(+m[1],+m[2]-1,+m[3]).toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'});}
/** Today when it is a lesson date, else the latest lesson on or before today, else the first lesson. */
export function defaultLessonDate(lessonDates:string[],today:string){const dates=[...new Set(lessonDates)].sort();return dates.includes(today)?today:[...dates].reverse().find(d=>d<today)??dates[0]??'';}
type DateWish={date:string};
const toggleClass=(on:boolean,tone:'present'|'absent')=>`inline-flex min-h-11 min-w-[5.25rem] items-center justify-center gap-1 rounded-2xl border-2 px-2 text-sm transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-60 ${on?`font-bold ${tone==='present'?'border-primary bg-primary text-white':'border-danger bg-danger text-accent'}`:'border-secondary/40 bg-bg font-semibold text-secondary hover:border-secondary'}`;

/** Marks one lesson date for a whole class: edits stay local until Save attendance. */
export function AttendanceSheetModal({code,title,instructor,lessonDates,swimmers,busy,error,notice,stale=false,onReload,quietMs=0,clock=Date.now,today,onClose,onSave}:AttendanceSheetModalProps){
 const todayIso=today??isoOf(new Date());
 const dates=useMemo(()=>[...new Set(lessonDates)].sort(),[lessonDates]);
 const [date,setDate]=useState(()=>defaultLessonDate(lessonDates,todayIso));
 const [edits,setEdits]=useState<Record<string,AttendanceStatus>>({});
 const active=swimmers.filter(s=>s.active);
 const saved=(id:string)=>active.find(s=>s.enrollmentId===id)?.attendance(date)??'unmarked';
 const effective=(s:AttendanceSheetSwimmer)=>edits[s.enrollmentId]??s.attendance(date);
 // Edits that the refreshed saved state already matches (a partly failed save) are not pending any more.
 const changes:AttendanceChange[]=active.filter(s=>effective(s)!==s.attendance(date)).map(s=>({enrollmentId:s.enrollmentId,status:effective(s)}));
 const pending=stale?0:changes.length;
 const locked=busy||stale;
 const count=(status:AttendanceStatus)=>active.filter(s=>effective(s)===status).length;
 const setStatus=(id:string,status:AttendanceStatus)=>quiet()||setEdits(prev=>{const next={...prev};if(status===saved(id))delete next[id];else next[id]=status;return next;});
 // A reload that worked replaces the rows with the server's, so the edits that were kept for display are dropped.
 useEffect(()=>{if(!stale)setEdits(prev=>Object.keys(prev).length?{}:prev)},[stale]);
 const mounted=useRef(true);useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
 // The panel scrolls (ModalShell), so a result that arrives after pressing Save at the bottom is brought into view.
 const statusRegion=useRef<HTMLDivElement>(null);
 useEffect(()=>{if(error||notice)statusRegion.current?.scrollIntoView?.({block:'nearest'})},[error,notice]);
 // Closing and changing the date with unsaved edits each ask first; only one question is open at a time.
 const [confirming,setConfirming]=useState(false),[moving,setMoving]=useState<DateWish|null>(null);
 const asking=confirming||!!moving;
 // A second tap on a question's button arrives after the question is gone and would land on the row beneath it.
 const quietUntil=useRef(0),quiet=()=>quietMs>0&&clock()<quietUntil.current,endQuestion=()=>{quietUntil.current=clock()+quietMs;setConfirming(false);setMoving(null)};
 const close=()=>{if(asking||quiet())return;if(pending===0)onClose();else if(!busy)setConfirming(true);};
 const closeRef=useRef(close);closeRef.current=close;
 useEffect(()=>{const onKey=(e:KeyboardEvent)=>{if(e.key==='Escape'){if(confirming||moving)endQuestion();else closeRef.current();}};window.addEventListener('keydown',onKey);return()=>window.removeEventListener('keydown',onKey)},[confirming,moving]);
 useEffect(()=>{if(pending===0){setConfirming(false);setMoving(null)}},[pending]);
 const top=useRef<HTMLDivElement>(null),[announce,setAnnounce]=useState('');
 const go=(to:string)=>{if(asking)endQuestion();setEdits({});setDate(to);const panel=top.current?.closest('[role="dialog"]');if(panel)panel.scrollTop=0;setAnnounce(`Now taking attendance for ${formatLessonDate(to)}${to===todayIso?', today':''}`);};
 const wish=(to:string)=>{if(locked||asking||quiet()||to===date||!dates.includes(to))return;if(pending===0)go(to);else setMoving({date:to});};
 const index=dates.indexOf(date),previous=dates[index-1],next=dates[index+1];
 const save=async(then?:string)=>{if(!then&&quiet())return;const result=await onSave(date,changes);if(!mounted.current)return;if(result==='saved'||result==='review'){setEdits({});if(then&&result==='saved')go(then);}};
 const label=formatLessonDate(date),isToday=date===todayIso;
 const dateButton=(dir:'previous'|'next',target?:string)=>{const Icon=dir==='previous'?ChevronLeftIcon:ChevronRightIcon,word=dir==='previous'?'Previous':'Next';
  return <ActionButton data-date-nav={dir} variant="outline" className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1 px-2 max-sm:flex-1 sm:px-3" disabled={locked||!target} aria-label={target?`${word} lesson date: ${formatLessonDate(target)}`:`${word} lesson date: none`} onClick={()=>target&&wish(target)}>
   {dir==='previous'&&<Icon aria-hidden="true" className="h-5 w-5"/>}<span className="max-sm:hidden">{word}</span>{dir==='next'&&<Icon aria-hidden="true" className="h-5 w-5"/>}</ActionButton>;};
 const canSave=!locked&&pending>0;
 return <ModalShell title={`Take attendance: ${code}`} description={`${title} · ${code} · Instructor: ${instructor}`} onClose={close} closeLabel="Close attendance" panelClassName="max-h-[90vh] overflow-y-auto max-sm:p-4 [overflow-wrap:anywhere] max-lg:max-h-[min(90vh,calc(100dvh-3rem))]"
  notice={<div ref={statusRegion}>{error&&<p role="alert" className="rounded-card border-2 border-danger/30 bg-danger/10 p-3 text-sm font-semibold text-danger">{error}</p>}{notice&&<p role="status" className="rounded-card border-2 border-secondary/20 bg-bg p-3 text-sm font-semibold">{notice}</p>}</div>}>
  <div ref={top} aria-live="polite" className="sr-only">{announce}</div>
  {moving&&<div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-6" role="presentation" onClick={endQuestion}>
   <div role="alertdialog" aria-modal="true" aria-labelledby="attendance-move-title" className="w-full max-w-md rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-xl" onClick={e=>e.stopPropagation()}>
    <p id="attendance-move-title" className="text-lg font-semibold">Save attendance for {label} before moving on?</p>
    <p className="mt-2 text-sm">You have {pending} unsaved {pending===1?'change':'changes'}. Moving on to {formatLessonDate(moving.date)}.</p>
    <div className="mt-4 flex flex-wrap gap-3"><ActionButton className="max-lg:min-h-11" variant="primary" disabled={busy} onClick={()=>{const to=moving.date;endQuestion();void save(to)}}>Save and continue</ActionButton><ActionButton className="max-lg:min-h-11" variant="outline" disabled={busy} onClick={()=>go(moving.date)}>Discard and continue</ActionButton><ActionButton className="max-lg:min-h-11" autoFocus variant="outline" onClick={endQuestion}>Keep editing</ActionButton></div>
   </div></div>}
  {confirming&&<div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-6" role="presentation" onClick={endQuestion}>
   <div role="alertdialog" aria-modal="true" aria-labelledby="attendance-discard-title" className="w-full max-w-md rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-xl" onClick={e=>e.stopPropagation()}>
    <p id="attendance-discard-title" className="text-lg font-semibold">Discard {pending} unsaved {pending===1?'change':'changes'}?</p>
    <p className="mt-2 text-sm">The attendance for {label} that you have not saved will be lost.</p>
    <div className="mt-4 flex flex-wrap gap-3"><ActionButton className="max-lg:min-h-11" autoFocus variant="primary" onClick={endQuestion}>Keep editing</ActionButton><ActionButton className="max-lg:min-h-11" variant="outline" onClick={onClose}>Discard changes</ActionButton></div>
   </div></div>}
  <div role="group" aria-label="Lesson date" className="mt-4 flex items-end gap-2 max-sm:flex-wrap">
   {dateButton('previous',previous)}
   <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm font-semibold max-sm:order-first max-sm:basis-full"><span className="flex flex-wrap items-center gap-x-2">Lesson date{isToday&&<span className="rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-white">Today</span>}<span className="font-normal text-secondary/80">{index+1} of {dates.length}</span></span>
    <select className={`${selectClass} w-full max-lg:min-h-11 max-lg:text-base`} value={date} disabled={locked} onChange={e=>wish(e.target.value)}>{dates.map(d=><option key={d} value={d} title={d}>{formatLessonDate(d)}</option>)}</select></label>
   {dateButton('next',next)}
  </div>
  <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
   <ActionButton variant="outline" size="sm" className="max-md:min-h-11" disabled={locked||active.every(s=>effective(s)!=='unmarked')} aria-describedby="attendance-rest-hint" onClick={()=>quiet()||setEdits(prev=>{const next={...prev};for(const s of active)if((prev[s.enrollmentId]??s.attendance(date))==='unmarked'){if(s.attendance(date)==='present')delete next[s.enrollmentId];else next[s.enrollmentId]='present';}return next;})}>Mark all present</ActionButton>
   <span id="attendance-rest-hint" className="sr-only">Marks the rest present. Swimmers already marked absent stay absent.</span>
   <span aria-live="polite" className="text-sm font-semibold tabular-nums">Present {count('present')} · Absent {count('absent')} · Unmarked {count('unmarked')}</span>
  </div>
  <ul aria-label={`Swimmers in ${code}`} className="mt-2 divide-y divide-secondary/15 border-y border-secondary/15">{active.map(s=>{const now=effective(s),changed=!stale&&now!==s.attendance(date);
   return <li key={s.enrollmentId} data-component="attendance-row" data-changed={changed||undefined} className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-2 ${changed?'border-l-4 border-primary pl-2':''}`}>
    <span className="min-w-0 text-base font-semibold text-text">{s.name}{changed&&<span className="block text-xs font-normal text-secondary/80">Not saved yet</span>}</span>
    <div className="flex gap-2">
     <button type="button" className={toggleClass(now==='present','present')} aria-pressed={now==='present'} aria-label={`${s.name} present`} disabled={locked} onClick={()=>setStatus(s.enrollmentId,now==='present'?'unmarked':'present')}>{now==='present'&&<CheckIcon aria-hidden="true" className="h-4 w-4"/>}Present</button>
     <button type="button" className={toggleClass(now==='absent','absent')} aria-pressed={now==='absent'} aria-label={`${s.name} absent`} disabled={locked} onClick={()=>setStatus(s.enrollmentId,now==='absent'?'unmarked':'absent')}>{now==='absent'&&<XMarkIcon aria-hidden="true" className="h-4 w-4"/>}Absent</button>
    </div>
   </li>;})}</ul>
  <div data-component="attendance-save-bar" className="sticky -bottom-4 z-10 -mx-4 mt-4 flex items-center justify-between gap-3 border-t-2 border-secondary/20 bg-accent px-4 py-2 md:-bottom-8 md:-mx-8 md:px-8">
   <span role="status" className="text-sm font-semibold">{stale?'Saved, not reloaded':pending===0?'No changes':`${pending} unsaved ${pending===1?'change':'changes'}`}</span>
   <div className="flex items-center gap-2">{stale&&<ActionButton variant="primary" disabled={busy} onClick={()=>onReload?.()}>Reload</ActionButton>}
   <ActionButton variant={stale?'outline':'primary'} disabled={!canSave} onClick={()=>void save()}>Save attendance</ActionButton></div>
  </div>
 </ModalShell>;
}
