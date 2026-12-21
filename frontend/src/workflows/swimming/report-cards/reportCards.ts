import curriculum from '../curriculum/results/curriculum.json';
import type {ResultRecord} from '../../../lib/api/results/results';
import {toCurrentRecords} from '../curriculum/results/translate';
import {levelName,levelPassed,type Outcome} from '../curriculum/progression/outcome';

type CardPage='outside'|'inside';
type CardRect={x:number;y:number;w:number;h:number};
type CardPoint={page:CardPage;x:number;y:number;highlight?:CardRect};
export type ReportCardMap={
 level:string;images:Record<CardPage,string>;source?:{pdf:string;outsidePage:number;insidePage:number};
 fields:Partial<Record<'participant'|'instructor'|'date'|'session',CardPoint>>;
 nextLevel:(CardPoint&{level:string})[];criteria:Record<string,CardPoint>;
 /** Skill headings on the card, highlighted while the skill is not achieved. */
 skills?:Record<string,(CardRect&{page:CardPage})|(CardRect&{page:CardPage})[]>;
 unmapped?:{criterionId:string;reason:string}[];
 /** Boxes with no criterion of their own. One with `ticksWith` ticks when all (or, with match "any", one) of those criteria are ticked. */
 extraBoxes?:(CardPoint&{label:string;ticksWith?:string[];match?:'all'|'any'})[];
};
const maps=import.meta.glob<ReportCardMap>('./maps/*.json',{eager:true,import:'default'});
const byLevel=new Map(Object.values(maps).map(m=>[m.level.toLowerCase(),m]));
export const reportCardMap=(levelId:string)=>byLevel.get(levelId.toLowerCase());

/** Successful marks needed on one criterion before its box is ticked, matching the 3 successful attempts that complete a skill. */
export const CRITERION_TICK_THRESHOLD=3;

// Build the two ordered indexes once from the shipped curriculum. Never cache
// participant data or return a mutable reference to a shared list.
function indexChildren(ids:string[]){
 const index=new Map<string,string[]>();
 for(const id of ids){
  const parent=id.slice(0,id.lastIndexOf(':'));
  const children=index.get(parent);
  if(children)children.push(id);else index.set(parent,[id]);
 }
 return index;
}
const skillsByLevel=indexChildren(Object.keys(curriculum.skills));
const criteriaBySkill=indexChildren(Object.keys(curriculum.criteria));
export const levelSkills=(levelId:string)=>skillsByLevel.get(levelId)?.slice()??[];
export const skillCriteria=(skillId:string)=>criteriaBySkill.get(skillId)?.slice()??[];

type ReportCardMarks={ticked:Set<string>;completeSkills:Set<string>;levelComplete:boolean};
/**
 * Accepted, nondeleted attempts of the given (current) curriculum version decide the ticks; previous-version attempts
 * count through translation (idempotent for records that were already translated). A criterion is ticked once it was
 * marked successful on CRITERION_TICK_THRESHOLD attempts; a skill with that many successful attempts ticks all its criteria.
 */
export function reportCardMarks(records:ResultRecord[],levelId:string,curriculumVersion:string):ReportCardMarks{
 const skillSuccess=new Map<string,number>(),criterionSuccess=new Map<string,number>();
 for(const r of toCurrentRecords(records)){
  if(r.deleted||r.kind!=='attempt'||r.curriculumVersion!==curriculumVersion||!r.payload.skillId?.startsWith(`${levelId}:`))continue;
  if(r.success)skillSuccess.set(r.payload.skillId,(skillSuccess.get(r.payload.skillId)??0)+1);
  for(const c of r.payload.results??[])if(c.status==='successful')criterionSuccess.set(c.subskillId,(criterionSuccess.get(c.subskillId)??0)+1);
 }
 const skills=skillsByLevel.get(levelId)??[];
 const completeSkills=new Set(skills.filter(s=>(skillSuccess.get(s)??0)>=CRITERION_TICK_THRESHOLD));
 const ticked=new Set<string>();
 for(const s of skills)for(const c of criteriaBySkill.get(s)??[])if(completeSkills.has(s)||(criterionSuccess.get(c)??0)>=CRITERION_TICK_THRESHOLD)ticked.add(c);
 return {ticked,completeSkills,levelComplete:skills.length>0&&skills.every(s=>completeSkills.has(s))};
}
/** A swimmer who completed every skill is recommended the next level printed on the card; otherwise the same level again. */
export function recommendedNextLevel(map:ReportCardMap,levelComplete:boolean){
 const same=map.nextLevel.find(o=>o.level.toLowerCase()===map.level.toLowerCase());
 return levelComplete?map.nextLevel.find(o=>o!==same):same;
}
const levelKey=(level:string)=>level.toLowerCase().replace(/[^a-z0-9]/g,'');
/**
 * What the Recommended Next Level area shows. Without an override: the box of recommendedNextLevel (a pass counts as complete).
 * With a `nextLevel` override: its box when the card prints one for that level, otherwise its name written below the card's boxes
 * (one and a half box spacings under the last box, level with the boxes' left edge) and no box ticked. Cards with no boxes print nothing.
 */
function nextLevelMark(map:ReportCardMap,levelComplete:boolean,outcome?:Outcome):{box?:ReportCardMap['nextLevel'][number];text?:CardPoint&{level:string;name:string}}{
 if(!outcome?.nextLevel)return {box:recommendedNextLevel(map,levelPassed(levelComplete,outcome))};
 const box=map.nextLevel.find(o=>levelKey(o.level)===levelKey(outcome.nextLevel!));
 if(box)return {box};
 const last=map.nextLevel.at(-1),before=map.nextLevel.at(-2);
 if(!last)return {};
 const gap=before&&before.page===last.page&&last.y>before.y?last.y-before.y:4;
 const round=(v:number)=>Math.round(v*100)/100;
 return {text:{page:last.page,x:round(last.x-1.2),y:round(last.y+gap*1.5),level:outcome.nextLevel,name:levelName(outcome.nextLevel)}};
}

/** `outcome`: the swimmer's completion override, which changes only the Recommended Next Level mark (never a skill box). */
export type ReportCardPrint={map:ReportCardMap;participant:string;instructor:string;date:string;session:string;marks:ReportCardMarks;outcome?:Outcome};
export type ReportCardPaper='blank'|'preprinted';
const esc=(v:string)=>v.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]!);
const at=(p:CardPoint)=>`left:${p.x}%;top:${p.y}%`;
/**
 * Every card prints as two landscape letter pages, outside then inside, for duplex printing (flip on the short edge).
 * On blank paper the scan prints behind the marks; on pre-printed cards only the marks print.
 * Firefox keeps the printer's unprintable edges as page margins and shrinks a full-letter page to fit between them,
 * which pulls every mark toward the centre. There each page fills only the area Firefox offers and the full-size sheet
 * is centred in it (its edges clipped), so the marks stay at true size and position.
 */
const linkedTicked=(b:NonNullable<ReportCardMap['extraBoxes']>[number],ticked:Set<string>)=>!!b.ticksWith?.length&&(b.match==='any'?b.ticksWith.some(id=>ticked.has(id)):b.ticksWith.every(id=>ticked.has(id)));
/** A skill heading stays highlighted until every one of its criteria printed on the card is ticked (or, with none printed, the skill is complete). */
function skillAchieved(map:ReportCardMap,skillId:string,marks:ReportCardMarks){
 const onCard=Object.keys(map.criteria).filter(id=>id.startsWith(`${skillId}:`));
 return onCard.length?onCard.every(id=>marks.ticked.has(id)):marks.completeSkills.has(skillId);
}
/** What a printed card contains. `frontPage` false leaves out the outside page (inside pages only); `checkMarks` false prints no ticks (criteria, linked boxes, next level box or written next level); `highlight` marks what is not achieved yet. The name/instructor/date/session fields always print on the pages that are printed. */
/** Adjustment for printing onto pre-printed cards: moves each side's marks (mm; right and down are positive) and stretches them across the width about the centre (percent, 100 = none). */
export type ReportCardAlign={frontX:number;frontY:number;insideX:number;insideY:number;stretch:number};
type ReportCardContent={frontPage?:boolean;checkMarks?:boolean;highlight?:boolean;align?:ReportCardAlign};
export function buildReportCardHtml(cards:ReportCardPrint[],{paper,imageBase,title,highlight=false,frontPage=true,checkMarks=true,align}:{paper:ReportCardPaper;imageBase:string;title:string}&ReportCardContent){
 const num=(v:number)=>Number.isFinite(v)?v:0;
 const sheetStyle=(side:CardPage)=>{
  if(!align)return '';
  const x=num(side==='outside'?align.frontX:align.insideX),y=num(side==='outside'?align.frontY:align.insideY),s=(num(align.stretch)||100)/100;
  return x||y||s!==1?` style="transform:translate(${x}mm,${y}mm) scaleX(${s})"`:'';
 };
 const page=(card:ReportCardPrint,side:CardPage)=>{
  const {map,marks}=card,next=nextLevelMark(map,marks.levelComplete,card.outcome);
  const linked=(map.extraBoxes??[]).filter(b=>b.page===side&&linkedTicked(b,marks.ticked));
  // Highlights mark what is not achieved yet: unticked criteria and linked boxes, and the headings of unfinished skills.
  const areas=new Map<string,string>();
  if(highlight){
   const add=(r:CardRect|undefined,kind:string,id:string)=>{if(!r)return;const key=`${r.x}:${r.y}:${r.w}:${r.h}`;if(!areas.has(key))areas.set(key,`<span class="rc-hl" data-${kind}="${esc(id)}" style="left:${r.x}%;top:${r.y}%;width:${r.w}%;height:${r.h}%"></span>`);};
   for(const [id,p] of Object.entries(map.criteria))if(p.page===side&&!marks.ticked.has(id))add(p.highlight,'hl-criterion',id);
   for(const b of map.extraBoxes??[])if(b.page===side&&b.ticksWith?.length&&!linkedTicked(b,marks.ticked))add(b.highlight,'hl-linked',b.ticksWith.join(' '));
   for(const [id,value] of Object.entries(map.skills??{}))for(const r of Array.isArray(value)?value:[value])if(r.page===side&&!skillAchieved(map,id,marks))add(r,'hl-skill',id);
  }
  const ticks=!checkMarks?[]:[...Object.entries(map.criteria).filter(([id,p])=>p.page===side&&marks.ticked.has(id)).map(([id,p])=>`<span class="rc-tick" data-criterion="${esc(id)}" style="${at(p)}">✓</span>`),
   ...linked.map(b=>`<span class="rc-tick" data-linked="${esc(b.ticksWith!.join(' '))}" style="${at(b)}">✓</span>`),
   ...(next.box&&next.box.page===side?[`<span class="rc-tick rc-next" data-next-level="${esc(next.box.level)}" style="${at(next.box)}">✓</span>`]:[]),
   ...(next.text&&next.text.page===side?[`<span class="rc-field rc-next-text" data-next-level-text="${esc(next.text.level)}" style="${at(next.text)}">${esc(next.text.name)}</span>`]:[])];
  const fields=(['participant','instructor','date','session'] as const).flatMap(name=>{const p=map.fields[name];return p&&p.page===side?[`<span class="rc-field" data-field="${name}" style="${at(p)}">${esc(card[name])}</span>`]:[]});
  return `<section class="rc-page" data-level="${esc(map.level)}" data-side="${side}"><div class="rc-sheet"${sheetStyle(side)}>${paper==='blank'?`<img class="rc-scan" alt="" src="${esc(imageBase+map.images[side])}">`:''}${[...areas.values()].join('')}${fields.join('')}${ticks.join('')}</div></section>`;
 };
 return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
@page{size:11in 8.5in;margin:0}
*{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff}
.rc-page{position:relative;width:11in;height:8.5in;overflow:hidden;break-after:page;page-break-after:always}
.rc-page:last-child{break-after:auto;page-break-after:auto}
.rc-sheet{position:absolute;left:50%;top:50%;width:11in;height:8.5in;margin:-4.25in 0 0 -5.5in}
@supports (-moz-appearance:none){@media print{html,body{height:100%}.rc-page{width:100%;height:100%}}}
.rc-scan{position:absolute;inset:0;width:100%;height:100%}
.rc-hl{position:absolute;background:rgba(255,222,0,.45);mix-blend-mode:multiply;border-radius:2px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.rc-tick{position:absolute;transform:translate(-45%,-58%);font:700 0.26in/1 Arial,sans-serif;color:#0b2a8a}
.rc-field{position:absolute;transform:translate(0.06in,-55%);font:600 11pt/1 Arial,sans-serif;color:#0b2a8a;white-space:nowrap}
@media screen{body{background:#666}.rc-page{margin:0.25in auto;background:#fff;box-shadow:0 2px 8px #0006}}
</style></head><body>${cards.flatMap(c=>[...(frontPage?[page(c,'outside')]:[]),page(c,'inside')]).join('')}</body></html>`;
}

/** Writes the cards into an already-open window, waits for the scans, then opens the print dialog. */
export async function printReportCards(html:string,printWindow:Window,timeoutMs=20_000){
 printWindow.document.open();printWindow.document.write(html);printWindow.document.close();
 const images=[...printWindow.document.images];
 await Promise.race([
  Promise.all(images.map(img=>img.complete?Promise.resolve():new Promise<void>((resolve,reject)=>{img.addEventListener('load',()=>resolve(),{once:true});img.addEventListener('error',()=>reject(new Error(`Report card scan did not load: ${img.getAttribute('src')}`)),{once:true});}))),
  new Promise((_,reject)=>setTimeout(()=>reject(new Error('Report card scans took too long to load.')),timeoutMs)),
 ]);
 printWindow.addEventListener('afterprint',()=>printWindow.close(),{once:true});
 printWindow.focus();printWindow.print();
}
