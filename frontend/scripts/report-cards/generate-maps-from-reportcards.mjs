#!/usr/bin/env node
// Rebuilds src/workflows/swimming/report-cards/maps/<Level>.json from rec-tablet's report card transcriptions.
// Usage: node scripts/report-cards/generate-maps-from-reportcards.mjs [path/to/rec-tablet/src/workflows/swimming/curriculum/reportcards]
// Keeps level, images, source, fields and nextLevel from the existing map; criteria, extraBoxes and skills come
// from the transcription (new subskill/skill ids); unmapped is always empty.
// A map whose scans were replaced carries source.transcriptionToScan: per page, one affine [a,b,c,d,e,f] for each fold
// panel (left, middle, right) taking the transcription's positions (x' = a*x + b*y + c, y' = d*x + e*y + f, in % of the
// page) onto the new scan. It is applied here so regenerating keeps the positions on the new scan.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here=path.dirname(fileURLToPath(import.meta.url));
const mapsDir=path.resolve(here,'../../src/workflows/swimming/report-cards/maps');
const cardsDir=path.resolve(process.argv[2]??path.resolve(here,'../../../../rec-tablet/src/workflows/swimming/curriculum/reportcards'));
if(!fs.existsSync(cardsDir)){console.error(`Transcriptions not found: ${cardsDir}`);process.exit(1);}

for(const file of fs.readdirSync(cardsDir).filter(f=>f.endsWith('.json')).sort()){
 const card=JSON.parse(fs.readFileSync(path.join(cardsDir,file),'utf8'));
 const mapFile=path.join(mapsDir,`${card.level}.json`);
 if(!fs.existsSync(mapFile)){console.error(`No existing map for ${card.level}; it supplies images/fields/nextLevel`);process.exit(1);}
 const old=JSON.parse(fs.readFileSync(mapFile,'utf8'));
 const reg=old.source?.transcriptionToScan,r2=v=>Math.round(v*100)/100;
 const move=(page,x,y,cx=x)=>{const t=reg[page][Math.min(2,Math.floor(cx/(100/3)))];return [t[0]*x+t[1]*y+t[2],t[3]*x+t[4]*y+t[5]];};
 const rect=r=>{if(!reg||!r)return r;const c=[0,r.w].flatMap(dx=>[0,r.h].map(dy=>move(r.page??r._page,r.x+dx,r.y+dy,r.x+r.w/2)));const xs=c.map(p=>p[0]),ys=c.map(p=>p[1]),x=Math.min(...xs),y=Math.min(...ys);const {_page,...rest}=r;return {...rest,x:r2(x),y:r2(y),w:r2(Math.max(...xs)-x),h:r2(Math.max(...ys)-y)};};
 const point=p=>{if(!reg)return p;const [x,y]=move(p.page,p.x,p.y);return {...p,x:r2(x),y:r2(y),...(p.highlight?{highlight:rect({...p.highlight,_page:p.page})}:{})};};
 const criteria={},skills={};
 for(const skill of card.skills){
  if(skill.heading)skills[skill.id]=Array.isArray(skill.heading)?skill.heading.map(rect):rect(skill.heading);
  for(const sub of skill.subskills){
   if(criteria[sub.id])throw new Error(`${card.level}: duplicate subskill ${sub.id}`);
   criteria[sub.id]=point(sub.box);
  }
 }
// A shared Water Smart participation box is ticked once the swimmer has any message (as on the hand-made maps).
 const extraBoxes=(card.derivedBoxes??[]).map(d=>({...d,box:point(d.box)})).map(d=>({page:d.box.page,x:d.box.x,y:d.box.y,label:d.label,ticksWith:d.ticksWith,...(/participation|water smart/i.test(d.label)?{match:'any'}:{}),...(d.box.highlight?{highlight:d.box.highlight}:{})}));
 const map={level:old.level,images:old.images,source:old.source,fields:old.fields,nextLevel:old.nextLevel,criteria,unmapped:[],extraBoxes,skills};
 fs.writeFileSync(mapFile,JSON.stringify(map,null,1)+'\n');
 console.log(`${card.level}: ${Object.keys(criteria).length} criteria, ${extraBoxes.length} extra boxes, ${Object.keys(skills).length} skill headings`);
}
