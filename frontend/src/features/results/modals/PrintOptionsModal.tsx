import {useEffect,useRef,useState,type KeyboardEvent} from 'react';
import {XMarkIcon} from '@heroicons/react/24/outline';
import {ActionButton} from '../../../general-components';
import {selectClass} from '../../../shared/components/formStyles';
import type {CompletedPrintOptions} from '../../../workflows/swimming/print/attendance/types';
import type {ReportCardAlign,ReportCardPaper} from '../../../workflows/swimming/report-cards/reportCards';
import {loadCardAlign,noCardAlign,saveCardAlign} from '../printing/cardAlign';

type PrintTab='report'|'attendance';
/** What the popup prints for: one swimmer (report card only), one class, or several classes (an instructor's, or all). `details` is the small line under the name. */
export type PrintTarget={kind:'student'|'class'|'batch';name:string;details?:string};
type ReportCardChoices={paper:ReportCardPaper;frontPage:boolean;checkMarks:boolean;highlight:boolean};
export type PrintChoices={tab:PrintTab;report:ReportCardChoices;attendance:Required<CompletedPrintOptions>};
export const defaultPrintChoices:PrintChoices={tab:'report',report:{paper:'blank',frontPage:true,checkMarks:true,highlight:true},attendance:{attendance:true,skillChecks:true,highlights:false,completion:true}};
type PrintOptionsModalProps={
 target:PrintTarget;
 /** Where the boxes start (the last choice made on the page); defaults when not given. */
 initial?:PrintChoices;
 busy?:boolean;error?:string;
 onChoices?:(choices:PrintChoices)=>void;
 /** Called from the click itself, so the page can open the print window before anything is awaited. */
 onPrint:(choices:PrintChoices)=>void;
 onClose:()=>void;
};
const tabLabel:Record<PrintTab,string>={report:'Report Card',attendance:'Attendance'};

function Box({label,checked,onChange,disabled}:{label:string;checked:boolean;onChange:(on:boolean)=>void;disabled?:boolean}){
 return <label className="flex min-h-11 items-center gap-3 text-base font-semibold"><input type="checkbox" className="h-5 w-5 shrink-0" checked={checked} disabled={disabled} onChange={e=>onChange(e.target.checked)}/>{label}</label>;
}

const alignFields:{key:keyof ReportCardAlign;label:string;hint:string;step:number}[]=[
 {key:'frontX',label:'Front page: move right',hint:'mm (negative moves left)',step:0.5},
 {key:'frontY',label:'Front page: move down',hint:'mm (negative moves up)',step:0.5},
 {key:'insideX',label:'Inside page: move right',hint:'mm (negative moves left)',step:0.5},
 {key:'insideY',label:'Inside page: move down',hint:'mm (negative moves up)',step:0.5},
 {key:'stretch',label:'Width',hint:'% (above 100 spreads the marks toward the sides)',step:0.1},
];
/** Fine adjustment of where marks land on pre-printed cards; saved on this device. */
function AlignControls(){
 const [align,setAlign]=useState<ReportCardAlign>(loadCardAlign);
 const [text,setText]=useState<Record<string,string>>(()=>Object.fromEntries(alignFields.map(f=>[f.key,String(loadCardAlign()[f.key])])));
 const change=(key:keyof ReportCardAlign,value:string)=>{setText(t=>({...t,[key]:value}));const n=Number(value);if(value.trim()===''||!Number.isFinite(n))return;const next={...align,[key]:n};setAlign(next);saveCardAlign(next);};
 const reset=()=>{setAlign(noCardAlign);saveCardAlign(noCardAlign);setText(Object.fromEntries(alignFields.map(f=>[f.key,String(noCardAlign[f.key])])));};
 return <details className="mt-3 rounded-card border-2 border-secondary/20 p-3"><summary className="cursor-pointer text-sm font-semibold max-lg:py-2">Adjust alignment for this printer</summary>
  <p className="mt-2 text-sm text-secondary/80">If the marks land slightly off the boxes, move them here and print again. Saved on this device.</p>
  <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">{alignFields.map(f=><label key={f.key} className="flex flex-col gap-1 text-sm font-semibold">{f.label}<input type="number" inputMode="decimal" step={f.step} className={`${selectClass} max-lg:text-base`} value={text[f.key]} onChange={e=>change(f.key,e.target.value)}/><span className="text-xs font-normal text-secondary/80">{f.hint}</span></label>)}</div>
  <button type="button" className="mt-3 min-h-11 rounded-lg border-2 border-secondary px-3 text-sm font-semibold text-secondary hover:bg-bg" onClick={reset}>Reset alignment</button>
 </details>;
}

/** Choose what to print: a Report Card tab and, for a class or several classes, an Attendance tab. Presentational; the page prints. */
export function PrintOptionsModal({target,initial,busy=false,error,onChoices,onPrint,onClose}:PrintOptionsModalProps){
 const student=target.kind==='student',tabs:PrintTab[]=student?['report']:['report','attendance'];
 const [choices,setChoices]=useState<PrintChoices>(()=>({...(initial??defaultPrintChoices),tab:student?'report':(initial??defaultPrintChoices).tab}));
 const {tab,report,attendance}=choices;
 const update=(next:PrintChoices)=>{setChoices(next);onChoices?.(next)};
 const setReport=(patch:Partial<ReportCardChoices>)=>update({...choices,report:{...report,...patch}});
 const setAttendance=(patch:Partial<PrintChoices['attendance']>)=>update({...choices,attendance:{...attendance,...patch}});
 const setTab=(t:PrintTab)=>{if(t!==tab)update({...choices,tab:t})};
 const tabRefs=useRef<Record<PrintTab,HTMLButtonElement|null>>({report:null,attendance:null});
 const closeRef=useRef(onClose);closeRef.current=onClose;
 useEffect(()=>{const onKey=(e:globalThis.KeyboardEvent)=>{if(e.key==='Escape')closeRef.current()};window.addEventListener('keydown',onKey);return()=>window.removeEventListener('keydown',onKey)},[]);
 useEffect(()=>{tabRefs.current[tab]?.focus()},[]);
 const onTabKey=(e:KeyboardEvent<HTMLButtonElement>)=>{
  const i=tabs.indexOf(tab),to=e.key==='ArrowRight'?tabs[(i+1)%tabs.length]:e.key==='ArrowLeft'?tabs[(i+tabs.length-1)%tabs.length]:e.key==='Home'?tabs[0]:e.key==='End'?tabs[tabs.length-1]:null;
  if(!to)return;e.preventDefault();tabRefs.current[to]?.focus();setTab(to);
 };
 const plural=target.kind!=='student',printLabel=tab==='report'?(plural?'Print report cards':'Print report card'):(target.kind==='batch'?'Print attendance sheets':'Print attendance sheet');
 return <div className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/40 md:items-center md:p-6" role="presentation" onClick={onClose}>
  <div role="dialog" aria-modal="true" aria-label={`Print: ${target.name}`} className="relative flex h-[100dvh] w-full max-w-lg flex-col overflow-hidden bg-accent text-secondary shadow-xl [overflow-wrap:anywhere] md:h-auto md:max-h-[90vh] md:rounded-card md:border-2 md:border-secondary/20" onClick={e=>e.stopPropagation()}>
   <div role="tablist" aria-label="What to print" className={`grid shrink-0 border-b-2 border-secondary/20 ${tabs.length>1?'grid-cols-2':'grid-cols-1'}`}>{tabs.map(t=><button key={t} ref={el=>{tabRefs.current[t]=el}} type="button" role="tab" id={`print-tab-${t}`} aria-selected={tab===t} aria-controls="print-panel" tabIndex={tab===t?0:-1} className={`min-h-12 px-3 text-base transition focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${tab===t?'border-b-4 border-primary bg-accent font-bold':'bg-bg font-semibold text-secondary/80 hover:bg-accent'}`} onClick={()=>setTab(t)} onKeyDown={onTabKey}>{tabLabel[t]}</button>)}</div>
   <header className="flex shrink-0 items-start justify-between gap-3 px-4 pt-3 md:px-6"><div className="min-w-0"><h3 className="text-xl font-semibold">{target.name}</h3>{target.details&&<p className="text-sm text-secondary/80">{target.details}</p>}</div>
    <button type="button" aria-label="Close print options" className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border-2 border-danger text-danger transition hover:bg-danger/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-danger" onClick={onClose}><XMarkIcon aria-hidden="true" className="h-6 w-6"/></button></header>
   <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 md:px-6">
    {error&&<p role="alert" className="mt-3 rounded-card border-2 border-danger/30 bg-danger/10 p-3 text-sm font-semibold text-danger">{error}</p>}
    <div role="tabpanel" id="print-panel" aria-labelledby={`print-tab-${tab}`} className="mt-3">
     <p className="text-sm font-semibold text-secondary/80">Select to show</p>
     {tab==='report'?<>
      <Box label="Front page" checked={report.frontPage} onChange={frontPage=>setReport({frontPage})}/>
      {!report.frontPage&&<p className="ml-8 text-sm text-secondary/80">Name, instructor, date and session are printed on the front page.</p>}
      <Box label="Check marks" checked={report.checkMarks} onChange={checkMarks=>setReport({checkMarks})}/>
      <Box label="Highlights for skills not yet achieved" checked={report.highlight} onChange={highlight=>setReport({highlight})}/>
      <label className="mt-3 flex flex-col gap-1 text-sm font-semibold">Report card paper<select className={`${selectClass} max-lg:text-base`} value={report.paper} onChange={e=>setReport({paper:e.target.value as ReportCardPaper})}><option value="blank">Blank paper (prints the whole card)</option><option value="preprinted">Pre-printed cards (ticks and names only)</option></select></label>
      {report.paper==='preprinted'&&<AlignControls/>}
      {student&&<p className="mt-4 text-sm text-secondary/80">Attendance sheets print for a whole class.</p>}
     </>:<>
      <Box label="Attendance" checked={attendance.attendance} onChange={v=>setAttendance({attendance:v})}/>
      <Box label="Skill checks" checked={attendance.skillChecks} onChange={skillChecks=>setAttendance({skillChecks})}/>
      <Box label="Highlights for skills not fully complete" checked={attendance.highlights} onChange={highlights=>setAttendance({highlights})}/>
      <Box label="Completion and next level" checked={attendance.completion} onChange={completion=>setAttendance({completion})}/>
     </>}
    </div>
   </div>
   <div className="shrink-0 border-t-2 border-secondary/20 bg-accent px-4 py-3 md:px-6"><ActionButton variant="primary" fullWidth size="lg" className="min-h-12" disabled={busy} onClick={()=>onPrint(choices)}>{printLabel}</ActionButton></div>
  </div>
 </div>;
}
