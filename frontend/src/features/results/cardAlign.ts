import type {ReportCardAlign} from '../../workflows/swimming/report-cards/reportCards';

/**
 * Printers feed pre-printed cards a little differently, so marks can land slightly off. These adjustments are kept on
 * the device (each printer setup needs its own) and applied only when printing onto pre-printed cards.
 */
export const noCardAlign:ReportCardAlign={frontX:0,frontY:0,insideX:0,insideY:0,stretch:100};
const KEY='decksupervisor.reportCardAlign';
const clamp=(v:unknown,min:number,max:number,fallback:number)=>typeof v==='number'&&Number.isFinite(v)?Math.min(max,Math.max(min,v)):fallback;
export const cleanCardAlign=(v:Partial<ReportCardAlign>|null|undefined):ReportCardAlign=>({frontX:clamp(v?.frontX,-15,15,0),frontY:clamp(v?.frontY,-15,15,0),insideX:clamp(v?.insideX,-15,15,0),insideY:clamp(v?.insideY,-15,15,0),stretch:clamp(v?.stretch,95,105,100)});
export function loadCardAlign():ReportCardAlign{
 try{return cleanCardAlign(JSON.parse(window.localStorage.getItem(KEY)??'null'));}catch{return noCardAlign;}
}
export function saveCardAlign(align:ReportCardAlign){
 try{window.localStorage.setItem(KEY,JSON.stringify(cleanCardAlign(align)));}catch{/* Private windows may refuse storage; the adjustment then lasts for this popup only. */}
}
