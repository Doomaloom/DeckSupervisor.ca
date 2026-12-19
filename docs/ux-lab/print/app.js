// Static UX study. All people, class numbers, rosters and plans are fictitious.
const staff=['Jamie Wong','Jordan Lee'], titles={day:'Day 1 pack',sheets:'Instructor sheets',list:'Masterlist',map:'Schematic',updates:'Print updates',plans:'Weekly plans'};
const hints={day:'Schematic, masterlist and all instructor sheets.',sheets:'Attendance and skills for one instructor or everyone.',list:'A front desk roster sorted by class or name.',map:'Class times and meeting areas by instructor.',updates:'Reprint sheets for classes whose rosters changed.',plans:'Print saved lessons and marking sheets for your classes.'};
const classes=[
 ['3041','9:00','Splash 1','Red flag',0,['Ivy Chen','Luca Park','Alex Wu','Ava Stone']],
 ['3042','9:00','Splash 3','Blue flag',1,['Maya Singh','Eli Scott','Ben Stone','Nora Dale']],
 ['3043','9:30','Splash 2A','Red flag',0,['Kai Roy','Zoe Bell','Nia Chan','Isla Park']],
 ['3044','9:30','Splash 5','Lane 3',1,['Emil West','Mia Tran','Sam Reed','Finn Lane']]
].map(([code,time,level,area,i,names])=>({code,time,level,area,teacher:staff[i],names}));
const weeks=['5 July','12 July','19 July','26 July'], byCode=code=>classes.find(c=>c.code===code);
const privateCode='3048';
let instructor=false,s,jobs,studyName,states={},printPending=null;
const defaults={sort:'Class & time',basis:'Last name',font:11};
function initial(){return {job:instructor?'plans':'day',teacher:'All instructors',week:2,mode:'Combined',done:{},queue:['3041','3044'],checked:['3041','3044'],index:0,scale:100,orientation:'Portrait',coverDir:'Portrait',sheetDir:'Portrait',target:'One each',...defaults}}
function icon(id){
 const key=({day:'library',list:'rosters',sheets:'staff',map:'schematic',updates:'coverage',plans:'lessons'})[id]||id;
 const d={next:'m9 6 6 6-6 6',back:'m15 6-6 6 6 6',check:'m4 12 5 5L20 6',zoom:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6M7 10h6m-3-3v6',night:'M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z',sun:'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1'};
 return `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">${groupedIcons[key]||`<path d="${d[key]}"/>`}</svg>`
}
function choose(job){if(jobs.includes(job)){s.job=job;s.index=0}}
function openSession(teaching,reset=false){
 instructor=teaching;
 jobs=teaching?['plans']:['day','sheets','list','map','updates'];
 if(reset||!states[teaching])states[teaching]=initial();
 s=states[teaching];choose(jobs[0]);
 if(typeof resetLayout==='function')resetLayout();
 draw(true)
}
const colourKey='ds-grouped-colour-mode';
function theme(night){
 document.documentElement.dataset.scheme=night?'night':'pool';
 try{localStorage.setItem(colourKey,night?'night':'pool')}catch{}
}
try{if(localStorage.getItem(colourKey)==='night')theme(true)}catch{}
function boot(name){
 studyName=name;
 document.body.insertAdjacentHTML('beforeend','<dialog id="pc-dialog" aria-labelledby="pc-heading"></dialog><div id="pc-output"></div>');
 document.querySelector('dialog').addEventListener('cancel',()=>{printPending=null});
 openSession(new URLSearchParams(location.search).has('instructor'));
}
function header(){
 const dark=document.documentElement.dataset.scheme==='night';
 return `<header class="pc-top"><div class="pc-wrap"><a class="pc-brand" href="../navigation/grouped.html">DeckSupervisor.ca</a>
 <select aria-label="Sample session" onchange="openSession(this.selectedIndex===1)"><option>Lakeside · Saturday · Supervisor</option><option ${instructor?'selected':''}>Cedar · Sunday · Instructor</option></select>
 <a class="pc-all" href="./index.html${instructor?"?instructor":""}">All demos</a><button aria-label="${dark?'Pool blue':'Night swim'}" title="${dark?'Pool blue':'Night swim'}" onclick="theme(${!dark});draw()">${icon(dark?'sun':'night')}</button></div></header>`
}
function draw(top=false){
 const focus=document.activeElement?.dataset.focus;
 watch.disconnect();
 document.getElementById('app').innerHTML=header()+`<main class="pc-wrap"><div class="pc-head"><div><span class="eyebrow">${studyName} · Demo</span><h1>Print centre</h1></div><a href="../navigation/grouped.html" class="btn quiet">Leave print centre ${icon('next')}</a></div>${layout()}<footer class="pc-foot"><span>Sample data only</span>
 <button onclick="openSession(instructor,true)">Reset demo</button>
 ${instructor?toggle('locked','Lock private roster'):`<button onclick="simulateChange()">Simulate roster update</button>`}</footer></main>`;
 fit();
 if(focus)document.querySelector(`[data-focus="${focus}"]`)?.focus({preventScroll:true});
 if(top)window.scrollTo(0,0);
}
function simulateChange(){
 s.queue=[...new Set([...s.queue,'3041','3044',privateCode])];s.checked=[...s.queue];s.done.updates=false;choose('updates');if(typeof showUpdateOptions==='function')showUpdateOptions();
 draw(true);notice('Roster updated','Two class sheets have changed. Class 3048 has no local roster. Deselect or dismiss it to print the other sheets.','View updates',()=>draw(true))
}
function modal(content,wide=false){
 const d=document.getElementById('pc-dialog');d.className=wide?'pc-wide':'';
 d.innerHTML=content;if(!d.open)d.showModal();fit()
}
function closePc(){document.querySelector('#pc-dialog').close()}
function notice(title,message,action,fn){
 modal(`<div class="stack"><h2 id="pc-heading">${title}</h2><p>${message}</p><button class="btn primary" id="pc-ok">${action}</button></div>`);
 document.getElementById('pc-ok').onclick=()=>{closePc();fn?.()}
}
// Paper models used by the thumbnails, enlarged proof and print stylesheet.
function paper(name,body,landscape=false){
 return {name,landscape,html:`<div class="pc-paper ${landscape?'pc-land':''}">${body}</div>`}
}
function schematic(who='',dir=s.orientation,cover=false){
 const label=(cover?'Cover':'Schematic')+(who?' · '+who:'');
 const mark=n=>who===n?'class="pc-highlight"':'';
 return paper(label,`<div class="pc-gridmap" style="zoom:${s.scale/120}"><div>Lakeside Pool &nbsp; / &nbsp; Saturday &nbsp; / &nbsp; Summer 2026</div><table>
 <thead><tr><th>Time</th>${staff.map(n=>`<th ${mark(n)}>${n}</th>`).join('')}<th>Time</th></tr></thead>
 <tbody>${['9:00','9:30'].map(t=>`<tr><th>${t}</th>${classes.filter(c=>c.time===t).map(c=>`<td ${mark(c.teacher)}><b>${c.level}</b><br>#${c.code}<br><br>${c.area}<br>${c.code==='3042'?3:4} swimmers</td>`).join('')}<th>${t}</th></tr>`).join('')}</tbody></table></div>`,dir==='Landscape')
}
function covers(who,dir){return [schematic(who,dir,true),paper('Blank back of cover','',dir==='Landscape')]}
function masterlist(o){
 const alpha=o.sort==='Alphabetical', key=x=>x.name.split(' ')[alpha&&o.basis==='First name'?0:1];
 const data=classes.flatMap((c,i)=>c.names.map((name,j)=>({...c,name,age:i+5+j,phone:'555-01'+(10+i*4+j),wait:i===1&&j===3})));
 if(alpha)data.sort((a,b)=>key(a).localeCompare(key(b)));
 else data.sort((a,b)=>a.code.localeCompare(b.code)||a.name.localeCompare(b.name));
 const headers=['EventID','EventTime','Instructor','ServiceName','AttendeeName','Age','AttendeePhone'];
 let rows=[],result=[],size=0;
 function flush(){
  if(!rows.length)return;
  result.push(paper('Masterlist · '+o.sort,`<div class="pc-pagehead">Lakeside Pool &nbsp; / &nbsp; Saturday <span>Week 1 · 4 July 2026</span></div><table class="pc-master ${o.borders?'pc-borders':''}" style="font-size:${o.font}pt"><thead><tr>${headers.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`)); rows=[];size=0
 }
 for(const [i,r] of data.entries()){
  const prev=data[i-1], heading=(title,centre,bold)=>`<tr><td colspan="7" style="text-align:${centre?'center':'left'};font-weight:${bold?700:400};background:#e5eaed">${title}</td></tr>`;
  const group=alpha?(!prev||key(r)[0]!==key(prev)[0]?heading(key(r)[0],false,true):''):
   (o.time&&prev?.time!==r.time?heading(r.time+' am',o.timeCentre,o.timeBold):'')+
   (o.course&&prev?.code!==r.code?heading(r.level+(o.instr?' · '+r.teacher:''),o.courseCentre,o.courseBold):'');
  const height=(group.split('<tr>').length-1)*(o.font*1.65+10)+(o.font*1.62+8)*(r.wait||o.font>12?2:1);
  if(size+height>810)flush();
  size+=height;
  rows.push(group+`<tr>${[r.code,r.time,r.teacher,r.level,r.name+(r.wait?' (Waitlist)':''),r.age,r.phone].map(x=>`<td>${x}</td>`).join('')}</tr>`)
 }
 flush();return result
}
function sheet(c,marking=false){
 const name=marking?'Marking sheet':c.teacher;
 const pupils=c.names.filter(n=>n!=='Nora Dale');
 const skills=['Previous level','Enter and exit','Submerge','Breathe out','Front float','Back float','Roll over','Front glide','Back glide','Flutter kick','Front swim','Back swim','Water safety','Next level'];
 return paper(name+' · '+c.level,`<div class="pc-pagehead">${c.level} <span>${marking?'Skill marking':'Attendance & skills'} · #${c.code}</span></div>
 <div class="pc-meta">${marking?'Alex Morgan · Cedar Pool · Sunday · '+weeks[s.week-1]:c.teacher+' · Lakeside Pool · Saturday'} · ${c.time} am · ${c.area}</div>
 <table class="pc-skills"><tr><th>Swimmer</th>${skills.map(x=>`<th><div>${x}</div></th>`).join('')}</tr>
 ${Array.from({length:8},(_,i)=>`<tr><td>${pupils[i]||'&nbsp;'}</td>${'<td></td>'.repeat(skills.length)}</tr>`).join('')}</table>
 ${marking?'':`<table class="pc-roll"><tr><th>Attendance</th><th>4 July</th><th>11 July</th><th>18 July</th><th>25 July</th><th>Notes</th></tr>${pupils.map(n=>`<tr><td>${n}</td>${'<td></td>'.repeat(5)}</tr>`).join('')}</table>`}`)
}
function plans(){
 if(s.week===4||s.locked&&s.mode!=='Together')return [];
 return [classes[0],classes[1]].slice(0,s.week===3?1:2).flatMap(c=>{
 const aim=['Getting comfortable','Floating and gliding','Building distance'][s.week-1];
 const lesson=paper('Lesson plan · '+c.level,`<div class="pc-pagehead">${c.level} <span>Week ${s.week} · ${weeks[s.week-1]}</span></div><div class="pc-meta">Cedar Pool · Alex Morgan · Sunday · ${c.time} am</div><h2>${aim}</h2><p>${c.area} · ${c.level==='Splash 1'?'Foam noodles and rings':'Kickboards and floating toys'}</p>
 <table class="pc-lesson"><tr><th>Minutes</th><th>Activity</th><th>Teaching cues</th></tr>${[['5','Welcome','Meet at the flag and review signals.'],['5','Warm up','Move along the wall, then blow bubbles.'],['10',aim,c.level==='Splash 1'?'Try star floats with support.':'Push off, glide and add a steady kick.'],['5','Follow the leader','Take turns demonstrating a favourite skill.'],['5','Wrap up','Review progress and exit together.']].map(row=>'<tr>'+row.map(x=>`<td>${x}</td>`).join('')+'</tr>').join('')}</table>`);
 return s.mode==='Together'?[lesson]:s.mode==='Marking'?[sheet(c,true)]:[lesson,sheet(c,true)]
 })
}
function samples(job){
 if(job==='plans')return plans();
 if(job==='updates')return s.checked.includes(privateCode)?[]:s.checked.map(code=>sheet(byCode(code)));
 if(job==='map')return (s.highlight?(s.target==='One each'?staff:[s.target]):['']).map(n=>schematic(n));
 const day=job==='day',result=day?[schematic()]:[];
 if(day||job==='list'){
  if(day?s.dayCover:s.listCover)result.push(...covers('',s.coverDir));
  result.push(...masterlist(day&&!s.custom?defaults:s));
  if(day)result.slice(1).forEach(p=>p.bundle='list')
 }
 if(day||job==='sheets')for(const n of staff){
  if(!day&&s.teacher!=='All instructors'&&s.teacher!==n)continue;
  if(day?s.dayCover:s.sheetCover)result.push(...covers((day?s.dayMark:s.sheetMark)?n:'',day?s.coverDir:s.sheetDir));
  result.push(...classes.filter(c=>c.teacher===n).map(c=>sheet(c)))
 }
 return result
}
function pages(){return samples(s.job)}
function canPrint(){return pages().length>0}
// Options are shared between jobs when the production controls share a draft.
function changePc(key,value){
 s[key]=value;s.index=0;
 if(key==='highlight'&&value)s.target='One each';
 if(key==='mode'||key==='week')s.done.plans=false;
 draw()
}
function toggle(key,label){
 return `<label class="pc-tick"><input type="checkbox" data-focus="${key}" onchange="changePc('${key}',this.checked)" ${s[key]?'checked':''}>${label}</label>`
}
function field(key,label,values,disabled=false){
 return `<label class="pc-field">${label}<select data-focus="${key}" onchange="changePc('${key}',this.value)" ${disabled?'disabled':''}>${values.map(v=>`<option ${s[key]===v?'selected':''}>${v}</option>`).join('')}</select></label>`
}
function numeric(key,label,min,max,step){
 return `<div class="pc-number"><label for="pc-${key}">${label}</label><input id="pc-${key}" type="number" data-focus="${key}" min="${min}" max="${max}" step="${step}" value="${s[key]}" onchange="changePc('${key}',this.value?Math.max(${min},Math.min(${max},Math.round(+this.value/${step})*${step})):${s[key]})"></div>`
}
function scale(){
 return `<div>${numeric('scale','Schematic scale (%)',60,120,5)}<div class="pc-number"><input aria-label="Schematic scale slider" data-focus="slider" type="range" min="60" max="120" step="5" value="${s.scale}" oninput="document.getElementById('pc-scale').value=this.value" onchange="changePc('scale',+this.value)"><button class="btn quiet" onclick="changePc('scale',100)">Reset</button></div></div>`
}
const direction=key=>field(key,key==='orientation'?'Orientation':'Cover orientation',['Portrait','Landscape']);
function formatList(){
 const style=key=>s[key]?`<div class="pc-inset row">${toggle(key+'Centre','Centre')+toggle(key+'Bold','Bold')}</div>`:'';
 return field('sort','Group swimmers by',['Class & time','Alphabetical'])+
 (s.sort==='Alphabetical'?field('basis','Alphabetize by',['Last name','First name']):
 toggle('time','Time headers')+style('time')+toggle('course','Course headers')+style('course')+
 toggle('instr','Instructor headers')+(s.instr&&!s.course?'<small>Turn on course headers to show instructor names in them.</small>':''))+
 toggle('borders','Table borders')+numeric('font','Font size (pt)',8,18,1)
}
function settings({hideTeacher=false}={}){
 let html='';
 switch(s.job){
 case 'day':
 html=`<div class="pc-summary">${['Standalone schematic','Front desk masterlist','Sheets for both instructors'].map(x=>`<span>${icon('check')}${x}</span>`).join('')}</div>`+
 toggle('dayCover','Add schematic covers')+(s.dayCover?`<div class="pc-inset">${toggle('dayMark','Highlight instructor on each cover')+scale()}<small>Each pack and the masterlist get a cover with a blank back.</small></div>`:'')+
 toggle('custom','Customize masterlist')+(s.custom?`<div class="pc-inset">${formatList()}</div>`:'')+
 toggle('separate','Print as three separate jobs')+(s.separate?'<small>Print the schematic first, then the masterlist, then instructor sheets.</small>':'');break;
 case 'sheets':
 html=(hideTeacher?'':field('teacher','Print for',['All instructors',...staff]))+toggle('sheetCover','Add schematic cover')+
 (s.sheetCover?direction('sheetDir')+toggle('sheetMark','Highlight instructor on cover')+scale()+'<small>Each cover has a blank back.</small>':'');break;
 case 'list':
 html=formatList()+toggle('listCover','Add schematic cover')+(s.listCover?direction('coverDir')+scale()+'<small>The cover has a blank back.</small>':'');break;
 case 'map':
 html=direction('orientation')+toggle('highlight','Highlight instructor')+field('target','Instructor',s.highlight?['One each',...staff]:['None'],!s.highlight)+scale();break;
 case 'updates':html=queueUI();break;
 case 'plans':
 html=`<div class="pc-week"><button class="btn" aria-label="Previous week" data-focus="prevWeek" onclick="changePc('week',s.week-1)" ${s.week===1?'disabled':''}>${icon('back')}</button><div>Week ${s.week} of 4<br><small>Sun, ${weeks[s.week-1]}</small></div><button class="btn" aria-label="Next week" data-focus="nextWeek" onclick="changePc('week',s.week+1)" ${s.week===4?'disabled':''}>${icon('next')}</button></div>`+
 field('mode','Print format',['Combined','Together','Marking'])+
 `<p class="muted">${({Together:'All saved lesson plans, without marking sheets.',Combined:'Each lesson followed by its marking sheet.',Marking:'Only marking sheets for enrolled swimmers.'})[s.mode]}</p>
 <div class="pc-summary">${s.week===4?'No saved plans this week. Try an earlier week.':s.week===3?'Splash 1 only. Splash 3 has no saved plan yet.':'2 saved plans · Splash 1 and Splash 3'}</div>
 ${s.locked&&s.mode!=='Together'?'<button class="btn" onclick="changePc(\'locked\',false)">Unlock sample roster</button>':''}`;break
 }
 return `<div class="pc-options">${html}</div>`
}
function selectRow(code,on){
 s.checked=s.queue.filter(c=>code==='all'||code===c?on:s.checked.includes(c));s.index=0;draw()
}
function clearCodes(codes,printed=false){
 s.queue=s.queue.filter(c=>!codes.includes(c));s.checked=s.checked.filter(c=>!codes.includes(c));
 s.index=0;s.done.updates=printed&&!s.queue.length;draw()
}
function queueUI(){
 const all=s.queue.length===s.checked.length;
 return `<div class="pc-number"><b>${s.queue.length} changed ${s.queue.length===1?'class':'classes'}</b><button class="btn quiet" onclick="refreshQueue()">Refresh</button></div>
 ${!s.queue.length?'<p class="pc-summary">All caught up. No sheets are waiting.</p>':`
 <label class="pc-tick"><input data-focus="all" type="checkbox" onchange="selectRow('all',this.checked)" ${all?'checked':''}>Select all (${s.checked.length} selected)</label>
 ${s.queue.map(code=>{
 const c=byCode(code);return `<div class="pc-entry"><label class="pc-tick"><input data-focus="${code}" type="checkbox" onchange="selectRow('${code}',this.checked)" ${s.checked.includes(code)?'checked':''}>
 <span>${c?c.level+' · '+c.time+' am · ':''}#${code}<small>${c?c.teacher:'No local roster. Deselect or dismiss to continue.'}</small></span></label>
 <div class="row"><button class="btn" ${c?'':'disabled'} onclick="runPrint(['${code}'])">Print class</button><button class="btn quiet" onclick="clearCodes(['${code}'])">Dismiss</button></div></div>`}).join('')}
 <button class="btn" ${s.checked.length?'':'disabled'} onclick="clearCodes(s.checked)">Dismiss selected</button>`}
 <span id="pc-refresh" role="status"></span>`
}
function refreshQueue(){
 s.checked=[...s.queue];s.index=0;draw();
 document.getElementById('pc-refresh').textContent='Up to date with the latest sample CSV.'
}
const watch=new ResizeObserver(entries=>entries.forEach(({target,contentRect})=>{
 const doc=target.firstElementChild;
 if(doc)doc.style.zoom=contentRect.width/(doc.classList.contains('pc-land')?1056:816)
}));
function fit(){document.querySelectorAll('.pc-mini').forEach(el=>watch.observe(el))}
function thumb(page){return page?`<div class="pc-mini ${page.landscape?'pc-horizontal':''}" aria-hidden="true">${page.html}</div>`:''}
function proof(large=false){
 const docs=pages();
 s.index=Math.min(s.index,Math.max(0,docs.length-1));
 const p=docs[s.index];
 if(!p)return `<div class="pc-empty">${icon('print')}${s.job==='plans'?s.week===4?'Choose a week with saved plans.':'Unlock the roster for marking sheets.':s.checked.includes(privateCode)?'Class 3048 needs a local roster. Deselect it to print the other classes.':s.queue.length?'Select a class to preview.':'No changes waiting.'}</div>`;
 return `<div class="pc-proof"><div class="pc-bar"><b ${large?'id="pc-heading"':''}>${p.name}</b>
 <button class="btn quiet" onclick="${large?'closePc()':'enlarge()'}">${large?'Close':icon('zoom')+' Enlarge'}</button></div>
 <div class="pc-canvas"><div class="pc-sheetview ${p.landscape?'pc-wideview':''}">${thumb(p)}</div></div>
 <div class="pc-tools"><button class="btn" aria-label="Previous page" data-focus="prev" ${s.index?'':'disabled'} onclick="turn(-1,${large})">${icon('back')}</button>
 <span aria-live="polite">Page ${s.index+1} of ${docs.length}</span><button class="btn" aria-label="Next page" data-focus="next" ${s.index<docs.length-1?'':'disabled'} onclick="turn(1,${large})">${icon('next')}</button></div></div>`
}
function enlarge(){modal(proof(true),true)}
function turn(n,large){s.index+=n;draw();if(large)enlarge()}
function printBtn(){
 const n=pages().length;
 if(s.job==='day'&&s.separate)return `<button class="btn primary pc-print" onclick="runPrint()">${icon('print')} Print schematic (1 of 3)</button>`;
 return `<button class="btn primary pc-print" onclick="runPrint()" ${n?'':'disabled'}>${icon('print')} Print${n?' '+n+(n===1?' page':' pages'):''}</button>`
}
function runPrint(codes=null){
 const docs=codes?codes.map(code=>sheet(byCode(code))):pages();
 if(!docs.length||printPending)return;
 printPending={job:s.job,codes:codes||[...s.checked]};
 if(s.job==='day'&&s.separate){
  const stop=1+docs.filter(p=>p.bundle==='list').length;
  printPending.parts=[docs.slice(0,1),docs.slice(1,stop),docs.slice(stop)];
  printPending.step=0;
  sendPages(printPending.parts[0])
 }else sendPages(docs)
}
function sendPages(docs){
 closePc();
 document.getElementById('pc-output').innerHTML=docs.map(p=>p.html).join('');
 try{window.print()}catch{printPending=null;notice('Print unavailable','The print dialog could not open. Your work is still here.','Go back');return}
 confirmPrint()
}
function confirmPrint(){
 if(!printPending)return;
 if(printPending.parts&&printPending.step<2){
  const i=printPending.step;
  modal(`<div class="stack"><h2 id="pc-heading">Next up · ${i?'Instructor sheets':'Masterlist'}</h2>
  <p>Job ${i+2} of 3. If the last job didn’t print, you can try it again.</p>
  <div class="row"><button class="btn primary" onclick="sendPages(printPending.parts[++printPending.step])">Print ${i?'instructor sheets':'masterlist'}</button>
  <button class="btn" onclick="sendPages(printPending.parts[printPending.step])">Retry last job</button>
  <button class="btn quiet" onclick="finishPrint(false)">Stop printing</button></div></div>`);
  return
 }
 const {job,codes}=printPending,updates=job==='updates';
 modal(`<div class="stack"><h2 id="pc-heading">Did everything print?</h2><p>${updates?`Mark ${codes.map(x=>'#'+x).join(' and ')} printed to remove ${codes.length===1?'it':'them'} from the queue. If you cancelled, keep the sheets queued.`:`Only mark the ${titles[job].toLowerCase()} printed if you received the pages or saved them as a PDF.`}</p>
 <div class="row"><button class="btn primary" onclick="finishPrint(true)">Mark printed</button><button class="btn" onclick="finishPrint(false)">${updates?'Keep queued':'Back to preview'}</button></div></div>`)
}
function finishPrint(ok){
 const {job,codes}=printPending;printPending=null;closePc();
 if(ok){
 if(job==='updates')clearCodes(codes,true);
 else s.done[job]=true;
 if(typeof afterPrinted==='function')afterPrinted(job);
 draw()
 }
}
