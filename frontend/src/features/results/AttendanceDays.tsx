import {useEffect,useMemo,useRef,useState} from 'react';
import {CheckIcon,XMarkIcon} from '@heroicons/react/24/solid';

export type AttendanceStatus='present'|'absent'|'unmarked';
/** 'saved': accepted; 'review': the server kept the old value and a supervisor has to look at the change. A failed save rejects. */
export type AttendanceTapResult='saved'|'review';
const isoOf=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
/** "Mon, Oct 26" for an ISO lesson date (built from its parts, so the time zone cannot shift it). */
export function formatLessonDate(iso:string){const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);if(!m)return iso;return new Date(+m[1],+m[2]-1,+m[3]).toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'});}
const errorText=(e:unknown)=>e instanceof Error?e.message:String(e);
type RowState={kind:'saving'|'saved'|'failed'|'review';message?:string};
const toggleClass=(on:boolean,tone:'present'|'absent')=>`inline-flex min-h-12 flex-1 items-center justify-center gap-1 rounded-2xl border-2 px-3 text-base transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-60 sm:min-w-[7rem] ${on?`font-bold ${tone==='present'?'border-primary bg-primary text-white':'border-danger bg-danger text-accent'}`:'border-secondary/40 bg-bg font-semibold text-secondary hover:border-secondary'}`;

export type AttendanceDaysProps={
 name:string;lessonDates:string[];statusOf:(date:string)=>AttendanceStatus;disabled?:boolean;
 /** The browser's local date (YYYY-MM-DD); tests pass their own. */
 today?:string;
 /** Saves one day at once; the page serialises saves per record and keeps going if this popup moves on. */
 onSet:(date:string,status:AttendanceStatus)=>Promise<AttendanceTapResult>;
 /** How many taps are still being saved. */
 onSaving?:(n:number)=>void;
};

/** One row per lesson day of the class for one swimmer: every tap shows at once and is saved at once. */
export function AttendanceDays({name,lessonDates,statusOf,disabled=false,today,onSet,onSaving}:AttendanceDaysProps){
 const todayIso=today??isoOf(new Date()),dates=useMemo(()=>[...new Set(lessonDates)].sort(),[lessonDates]);
 const [local,setLocal]=useState<Record<string,AttendanceStatus>>({}),[rows,setRows]=useState<Record<string,RowState>>({});
 const inflight=useRef<Record<string,number>>({}),mounted=useRef(true);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
 const shown=(d:string)=>local[d]??statusOf(d);
 const report=()=>onSaving?.(Object.values(inflight.current).reduce((a,b)=>a+b,0));
 const settle=(d:string,state:RowState)=>{
  inflight.current[d]--;if(!mounted.current)return;report();
  if(inflight.current[d]>0)return; // a later tap on this day is still on its way and decides what shows
  setLocal(p=>{const n={...p};delete n[d];return n;});setRows(p=>({...p,[d]:state}));
 };
 const tap=(d:string,tone:'present'|'absent')=>{
  const next:AttendanceStatus=shown(d)===tone?'unmarked':tone;
  inflight.current[d]=(inflight.current[d]??0)+1;setLocal(p=>({...p,[d]:next}));setRows(p=>({...p,[d]:{kind:'saving'}}));report();
  onSet(d,next).then(out=>settle(d,out==='review'?{kind:'review',message:'Needs supervisor review. The saved value is unchanged.'}:{kind:'saved'}),e=>settle(d,{kind:'failed',message:`Not saved: ${errorText(e)}`}));
 };
 const count=(s:AttendanceStatus)=>dates.filter(d=>shown(d)===s).length;
 if(!dates.length)return <p className="mt-4">This class has no lesson dates yet.</p>;
 return <>
  <p aria-live="polite" className="mt-4 text-sm font-semibold tabular-nums">Present {count('present')} · Absent {count('absent')} · Unmarked {count('unmarked')}</p>
  <ul aria-label={`Attendance for ${name}`} className="mt-2 flex flex-col gap-3">{dates.map((d,i)=>{
   const now=shown(d),row=rows[d],label=`Day ${i+1}, ${formatLessonDate(d).replace(',','')}`;
   return <li key={d} data-component="attendance-day" className="grid gap-2 rounded-2xl border-2 border-secondary/20 bg-bg p-3 sm:grid-cols-[1fr_auto] sm:items-center">
    <div className="min-w-0"><p className="text-base font-semibold">Day {i+1}{d===todayIso&&<span className="ml-2 rounded-full bg-primary px-2 py-0.5 align-middle text-xs font-semibold text-white">Today</span>}</p><p className="text-sm text-secondary/80">{formatLessonDate(d)}</p>
     {row&&<p role={row.kind==='failed'?'alert':undefined} aria-live={row.kind==='failed'?undefined:'polite'} className={`text-xs ${row.kind==='failed'?'font-semibold text-danger':'text-secondary/80'}`}>{row.kind==='saving'?'Saving…':row.kind==='saved'?'Saved':row.message}</p>}</div>
    <div className="flex gap-2">
     <button type="button" className={toggleClass(now==='present','present')} aria-pressed={now==='present'} aria-label={`${label}: present`} disabled={disabled} onClick={()=>tap(d,'present')}>{now==='present'&&<CheckIcon aria-hidden="true" className="h-4 w-4"/>}Present</button>
     <button type="button" className={toggleClass(now==='absent','absent')} aria-pressed={now==='absent'} aria-label={`${label}: absent`} disabled={disabled} onClick={()=>tap(d,'absent')}>{now==='absent'&&<XMarkIcon aria-hidden="true" className="h-4 w-4"/>}Absent</button>
    </div>
   </li>;})}</ul>
 </>;
}
