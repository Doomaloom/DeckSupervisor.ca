import {useState} from 'react';
import {ChartBarIcon,PencilSquareIcon,PrinterIcon} from '@heroicons/react/24/outline';
import {selectClass} from '../../../shared/components/formStyles';
import {WEB_MARKING_ENABLED} from '../assessment/cardMarking';

export type ClassCardSwimmer={enrollmentId:string;name:string;active:boolean;present:number;absent:number;mastered:number;attendance:(date:string)=>'present'|'absent'|'unmarked';
 /** At least one box is ticked on the swimmer's own level's report card. */
 hasMarks?:boolean;
 /** No report card can be marked for this swimmer (unresolved name or level, unsupported level, a level without skills): their Skills tab explains why, and they are not counted on the report card line. */
 unmarkable?:boolean;
 /** Why no report card can be printed for this swimmer (shown on the disabled Print button); empty when one can. */
 noCard?:string;
 unresolved?:boolean;
 /** The swimmer's completion override in words (empty when there is none). */
 outcome?:string};
type ResultsClassCardProps={
 classId:string;code:string;title:string;instructor:string;lessonDates:string[];swimmers:ClassCardSwimmer[];busy:boolean;
 /** Opens the print popup on the whole class. */onPrint:()=>void;/** Opens the print popup on one swimmer (report card only). */onPrintStudent?:(enrollmentId:string)=>void;/** The instructor line is dropped on phones when it would always say the same name. */hideInstructorOnPhone?:boolean;onOpen:(enrollmentId:string)=>void;/** Opens the student popup on one swimmer. */onMark?:(enrollmentId:string)=>void;/** Opens the student popup on the first active swimmer. */onMarkClass?:()=>void;onAttendance:(enrollmentId:string,date:string,status:'present'|'absent'|'unmarked')=>void;
};
const printButtonClass='inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-1 text-white transition hover:-translate-y-0.5 hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0 max-lg:min-h-11';
const bigButtonClass=' max-md:min-h-12 max-md:justify-center max-md:text-base max-md:font-semibold';
const progressButtonClass='inline-flex min-h-9 items-center gap-1 rounded-lg border-2 border-secondary px-3 py-1 text-sm font-semibold text-secondary transition hover:-translate-y-0.5 hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary max-lg:min-h-11';

/** A registered class laid out like a Rosters card: print, instructor, then each swimmer with a progress button. */
export function ResultsClassCard({classId,code,title,instructor,lessonDates,swimmers,busy,onPrint,onPrintStudent,hideInstructorOnPhone,onOpen,onMark,onMarkClass,onAttendance}:ResultsClassCardProps){
 const [date,setDate]=useState('');
 const active=swimmers.filter(s=>s.active),inactive=swimmers.filter(s=>!s.active),markable=active.filter(s=>!s.unmarkable),withoutCard=active.length-markable.length;
 const row=(s:ClassCardSwimmer)=><li key={s.enrollmentId} data-component="results-student-row" className="grid grid-cols-[1fr_auto] items-center gap-2 py-2">
  <div className="min-w-0"><strong className="text-base text-text">{s.name}</strong><p className="text-xs text-secondary/80 max-md:hidden">Present {s.present} · Absent {s.absent} · {s.mastered} {s.mastered===1?'skill':'skills'} at 3 / 3{s.outcome?` · ${s.outcome}`:''}</p></div>
  <div className="flex flex-wrap items-center gap-2">
   {date&&s.active&&<select aria-label={`Attendance for ${s.name}`} className={`${selectClass} w-auto max-lg:text-base max-md:hidden`} disabled={busy||!!s.unresolved} value={s.attendance(date)} onChange={e=>onAttendance(s.enrollmentId,date,e.target.value as 'present'|'absent'|'unmarked')}><option value="unmarked">Unmarked</option><option value="present">Present</option><option value="absent">Absent</option></select>}
   {WEB_MARKING_ENABLED&&onMark&&s.active&&<button type="button" className={progressButtonClass} aria-label={`Mark ${s.name}`} disabled={busy||!!s.unresolved} onClick={()=>onMark(s.enrollmentId)}><PencilSquareIcon aria-hidden="true" className="h-4 w-4"/>Mark</button>}
   {onPrintStudent&&s.active&&<button type="button" className={progressButtonClass} aria-label={`Print report card for ${s.name}`} title={s.noCard||undefined} disabled={busy||!!s.noCard} onClick={()=>onPrintStudent(s.enrollmentId)}><PrinterIcon aria-hidden="true" className="h-4 w-4"/>Print</button>}
   <button type="button" data-component="progress-button" className={`${progressButtonClass} max-md:hidden`} aria-label={`Open skill progress for ${s.name}`} disabled={busy||!!s.unresolved} onClick={()=>onOpen(s.enrollmentId)}><ChartBarIcon aria-hidden="true" className="h-4 w-4"/>Progress</button>
  </div>
 </li>;
 return <section id={`results-class-${code}`} data-component="results-class-card" data-class-id={classId} aria-label={`${title} (${code})`} className="rounded-2xl border-2 border-secondary/20 bg-accent p-4 text-secondary shadow-md md:p-6">
  <div className="flex flex-wrap items-center justify-between gap-3">
   <h3 className="text-lg font-semibold text-secondary max-md:flex max-md:w-full max-md:items-center max-md:justify-between max-md:gap-2">{title} <span className="ml-1 inline-block shrink-0 rounded-full bg-bg px-2 py-0.5 align-middle text-xs font-medium">{code}</span></h3>
   <div className="flex flex-wrap gap-2 max-md:grid max-md:w-full max-md:grid-cols-2">
    {WEB_MARKING_ENABLED&&onMarkClass&&active.length>0&&<button type="button" className={printButtonClass+bigButtonClass} disabled={busy||!active.some(s=>!s.unresolved)} aria-label={`Mark class ${code}`} onClick={onMarkClass}><PencilSquareIcon aria-hidden="true" className="h-4 w-4"/>Mark</button>}
    <button type="button" className={printButtonClass+bigButtonClass+' max-md:first:col-span-2'} disabled={busy} aria-label={`Print for ${code}`} onClick={onPrint}><PrinterIcon aria-hidden="true" className="h-4 w-4"/>Print</button>
   </div>
  </div>
  <div className={`mt-4 grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto] sm:items-end${hideInstructorOnPhone?' max-md:hidden':''}`}>
   <p className="rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-sm">Instructor: {instructor}</p>
   <label className="flex flex-col gap-1 text-sm font-semibold max-md:hidden">Mark attendance for<select aria-label={`Lesson date for ${code}`} className={`${selectClass} max-lg:text-base`} value={date} onChange={e=>setDate(e.target.value)}><option value="">Choose a lesson date</option>{lessonDates.map(d=><option key={d}>{d}</option>)}</select></label>
  </div>
  <h4 className="mt-4 text-sm font-semibold">Swimmers ({active.length})</h4>
  {WEB_MARKING_ENABLED&&onMark&&<p className="text-xs text-secondary/80">{`Report cards: ${markable.filter(s=>s.hasMarks).length} of ${markable.length} swimmers have marks${withoutCard?` · ${withoutCard} without a report card`:''}`}</p>}
  {active.length===0?<p className="text-sm">No active swimmers.</p>:<ul className="mt-1 divide-y divide-secondary/15 border-y border-secondary/15">{active.map(row)}</ul>}
  {inactive.length>0&&<><h4 className="mt-4 text-sm font-semibold">No longer in this class ({inactive.length})</h4><ul className="mt-1 divide-y divide-secondary/15 border-y border-secondary/15">{inactive.map(row)}</ul></>}
 </section>;
}
