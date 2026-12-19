// In-memory examples shared by the five navigation shells.
const labels = {
 home:'Dashboard',manage:'Manage session',schematic:'Schematic',devices:'Device exports',
 results:'Attendance & results',rosters:'Rosters',print:'Print centre',planning:'Session planning',
 cards:'Report cards',notes:'Notes',coverage:'Coverage',requests:'Requests',tools:'Full-time planning',
 staff:'Staff',teams:'Teams',account:'Account',classes:'My classes',lessons:'Lesson plans',library:'Activity library'
};
const dsSessions=['Lakeside Pool · Saturday','Cedar Pool · Sunday'];
const dsRows=[
 [['9:00 AM','Swimmer 2',['Maya Chen','Leo Park','Ivy Patel']],['9:30 AM','Swimmer 3',['Nina Bell','Sam Reed','Will Khan']],['10:00 AM','Swimmer 4',['Jade Cho','Olive Tan']]],
 [['1:00 PM','Swimmer 1',['Eli Hill','Finn Ray']],['1:30 PM','Swimmer 5',['Ari Kim','Rosa Wong','Noah Cruz']],['2:00 PM','Swimmer 6',['Ada Roy','Hari Singh']]]
].map(list=>list.map(([time,level,names],i)=>({time,level,names,teacher:i===2?'Jordan Lee':'Alex Morgan'})));
let page='home',active=0,dsSession=0,dsRender,dsStart;
const dsWork=dsRows.map(()=>({marks:{},saved:{},note:'',coverage:{},step:0}));
const rows=()=>dsRows[dsSession];
const dsState=()=>dsWork[dsSession];
const leadTeacher=()=>rows()[0].teacher;
const dsEscape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const brand=()=>`<button class="ds-brand" data-go="home">DeckSupervisor.ca</button>`;
const picker=()=>`<select class="session-picker" aria-label="Current session">${dsSessions.map((name,i)=>`<option value="${i}" ${i===dsSession?'selected':''}>${name}</option>`).join('')}</select>`;
function dsBtn(name,attr,primary=false){
 return `<button class="ds-btn${primary?' ds-primary':''}" ${attr}>${name}</button>`;
}
function dsLink(id,name,primary=false,index){
 return dsBtn(name,`data-go="${id}"`+(index===undefined?'':` data-class="${index}"`),primary);
}
const dsItem=(name,detail,tail='')=>`<div class="ds-row"><div class="ds-stretch"><h3>${name}</h3><small>${detail}</small></div>${tail}</div>`;
const dsCard=(name,body,action='')=>`<div class="ds-card"><div class="ds-head"><h2 class="ds-stretch">${name}</h2>${action}</div>${body}</div>`;
const dsCall=(name,detail,action)=>`<div class="ds-call"><div class="ds-stretch"><h3>${name}</h3><p>${detail}</p></div>${action}</div>`;
function dsSetupCall(){
 const s=dsState();
 return s.step<2?dsCall('Session setup in progress',s.step?'Next up · Build the schematic':'Next up · Confirm the instructor list',dsBtn('Resume setup','data-setup',true)):
 dsCall('Session configured','Printing is a separate task. Open a class to prepare its sheet.',dsLink('print','Open print centre',true));
}
function dsBoard(){
 return `<div class="ds-card ds-board">${[...new Set(rows().map(c=>c.teacher))].map(teacher=>`<section><h2>${teacher}</h2>${rows().filter(r=>r.teacher===teacher).map(r=>`<div class="ds-slot"><b>${r.time} · ${r.level}</b><small>${r.names.length} swimmers</small></div>`).join('')}</section>`).join('')}</div>`;
}
function dsDrawSetup(){
 const step=page==='columns'?1:0;
 document.getElementById('app').innerHTML=`<div class="ds-setup"><header>${brand()}<b>${dsSessions[dsSession]}</b><a href="./index.html">All demos</a>${dsBtn('Exit setup','data-go="manage"')}</header>
 <div><aside><b>Session setup</b><button data-go="setup" ${!step?'aria-current="step"':''}>1 &nbsp; Add instructors</button><button data-go="columns" ${step?'aria-current="step"':''} ${dsState().step?'':'disabled'}>2 &nbsp; Build schematic</button></aside>
 <main class="work"><div class="ds-kicker">Step ${step+1} of 2</div><h1>${step?'Build schematic':'Add instructors'}</h1>
 <p>${step?'Review the example instructor columns. This navigation demo uses a prebuilt schematic.':'Check the instructors already added to this session.'}</p>
 ${step?dsBoard():dsCard('Instructors',dsItem(leadTeacher(),'2 classes')+dsItem('Jordan Lee','1 class'))}
 <div class="ds-row">${dsBtn(step?'Finish setup and open print centre':'Confirm instructors','data-next',true)}</div></main></div></div>`;
}
function dsView(){
 const r=rows()[active],s=dsState();
 const choose=`<label class="ds-picker">Class<select id="ds-class">${rows().map((c,i)=>`<option value="${i}" ${active===i?'selected':''}>${c.time} · ${c.level} · ${c.teacher}</option>`).join('')}</select></label>`;
 const roster=r.names.map((n,i)=>dsItem(n,`${r.level} · ${s.marks[active]?.[i]||'Attendance pending'}`)).join('');
 const classes=(mine)=>rows().map((c,i)=>mine&&i===2?'':`<div class="ds-row"><span class="ds-hour">${c.time}</span><div class="ds-stretch"><h3>${c.level}</h3><small>${c.teacher} · ${c.names.length} swimmers</small></div>${s.saved[i]?'<span class="ds-tag">Attendance saved</span>':''}${dsLink('rosters','View roster',false,i)}${dsLink('results','Take attendance',mine,i)}</div>`).join('');
 const list=(...pairs)=>pairs.map(([name,desc,id])=>dsItem(name,desc,id?dsLink(id,labels[id]):'')).join('');
 switch(page){
 case 'home':return `<p>Welcome back, Alex. Here’s your session at a glance.</p><div class="ds-summary">${[[3,'Classes'],[rows().flatMap(c=>c.names).length,'Swimmers'],[2,'Instructors']].map(([n,label])=>`<div><b>${n}</b><small>${label}</small></div>`).join('')}</div>`+dsCard('Class schedule',classes(false),dsLink('schematic','View schematic'))+dsSetupCall();
 case 'classes':return '<p>Your teaching schedule for this session.</p>'+dsCard('Alex Morgan · 2 classes',classes(true),dsLink('lessons','Lesson plans'))+dsCall('Can’t teach a class?','Request a substitute for a single lesson.',dsLink('coverage','Arrange coverage'));
 case 'manage':return dsSetupCall()+dsCard('Assigned instructors',list([leadTeacher(),'2 classes'],['Jordan Lee','1 class']),dsLink('schematic','View schematic'));
 case 'schematic':return '<p>Instructor columns for the selected session.</p>'+dsBoard()+dsCall('Session tools','See the full class lists or review setup.',dsLink('rosters','View rosters')+dsLink('manage','Manage session'));
 case 'rosters':return choose+dsCard(r.level+' · '+r.names.length+' swimmers',roster,dsLink('results','Take attendance')+dsLink('print','Print this class',true));
 case 'print':return choose+dsCard('Attendance sheet',r.names.map(n=>dsItem(n,'____________________________')).join(''),dsBtn('Print sheet','data-print',true))+dsCall(r.teacher,r.level+' · '+r.time+' · '+dsSessions[dsSession],dsLink('rosters','Back to roster'));
 case 'results':{
  const marked=r.names.filter((_,i)=>s.marks[active]?.[i]).length;
  return choose+dsCard('Lesson attendance',r.names.map((n,i)=>dsItem(n,r.level,`<div class="ds-mark" role="group" aria-label="${n}">${['Present','Absent'].map(v=>dsBtn(v,`data-mark="${i}" data-value="${v}" aria-pressed="${s.marks[active]?.[i]===v}"`)).join('')}</div>`)).join('')+`<div class="ds-row"><div class="ds-stretch ds-message" role="status">${s.saved[active]?'Attendance saved for '+r.level:marked+' of '+r.names.length+' marked'}</div>${s.saved[active]?dsLink('cards','View report cards',true):dsBtn('Save attendance','data-save'+(marked<r.names.length?' disabled style="opacity:.5"':''),true)}</div>`);
 }
 case 'coverage':return choose+dsCard('Shift coverage',dsItem(r.level+' · '+r.time,s.coverage[active]?'Request open · Waiting for a substitute':'Assigned to '+r.teacher,dsBtn(s.coverage[active]?'Withdraw request':'Request coverage','data-cover',true)));
 case 'notes':return dsCard('Staff handoff',`<div class="ds-row"><textarea aria-label="Session note" placeholder="Add a note for the next shift…">${dsEscape(s.note)}</textarea><span role="status" class="ds-stretch ds-message">${s.savedNote?'Note saved for this session':''}</span>${dsBtn('Save note','data-note',true)}</div>`);
 case 'cards':return choose+dsCard('Term progress',r.names.map((n,i)=>dsItem(n,i?'Working on front glide':'Front glide completed',`<span class="ds-tag">${i?2:3} of 3 marks</span>`)).join(''),dsLink('results','Attendance & results'));
 case 'staff':return dsCard('Aquatics staff',list(['Alex Morgan','Supervisor · Instructor'],['Jordan Lee','Instructor'],['Morgan Blake','Programmer']),dsLink('teams','View teams'));
 case 'requests':return dsCard('Instructor preferences',dsItem('9:00 AM · Swimmer 2','Two families requested Alex Morgan',dsLink('schematic','Check schematic'))+dsItem('9:30 AM · Swimmer 3','One family requested Jordan Lee',dsLink('planning','View planning')));
 case 'tools':return dsCard('Program planning',list(['Staff availability','Review instructor preferences','requests'],['Session staffing','Check the current assignment list','manage'],['Class reports','Review progress by class','cards']));
 case 'teams':return dsCard('Weekend aquatics',list(['Alex Morgan','Supervisor'],['Jordan Lee','Instructor']),dsLink('staff','Staff directory'));
 case 'account':return dsCard('Alex Morgan',list(['Workspaces','Supervisor and instructor'],['Team','Weekend aquatics'],['Access','Includes program management tools']));
 case 'devices':return dsCard('Tablet delivery',dsItem('Deck tablet 01','Last transfer · Friday 4:15 PM')+dsItem('Deck tablet 02','Awaiting pairing'),dsLink('rosters','Check rosters'));
 case 'lessons':return choose+dsCard(r.level+' · Lesson plan',list(['Warm-up · 5 min','Wall kicks'],['Practice · 15 min','Front glide with a partner'],['Game · 10 min','Collect the rings']),dsLink('library','Activity library'));
 case 'library':return dsCard('Swimming activities',list(['Collect the rings','Submersion · 10 min'],['Wall kicks','Warm-up · 5 min'],['Partner glide','Propulsion · 15 min']),dsLink('lessons','Lesson plans'));
 case 'planning':return dsCard('Session planning',rows().map((c,i)=>dsItem(c.level+' · '+c.time,c.names.length+' enrolled · 6 spaces total',dsLink('rosters','Review roster',false,i))).join(''));
 }
}
function content(){
 return `<div class="work"><div class="ds-kicker">${dsSessions[dsSession]} · Spring</div><h1 tabindex="-1">${labels[page]}</h1>${dsView()}</div>`;
}
function dsPaint(focus=false){
 window.dispatchEvent(new Event('navchange'));
 if(page==='setup'||page==='columns')dsDrawSetup();
 else dsRender();
 if(focus){
  window.scrollTo(0,0);
  const title=document.querySelector('main h1');
  if(title){title.tabIndex=-1;title.focus({preventScroll:true})}
 }
 const selected=document.querySelector('.grouped-task-list [aria-current]');
 if(selected)selected.scrollIntoView({block:'nearest'});
}
function dsRead(focus=true){
 const [id,session,idx]=location.hash.slice(1).split('/');
 page=Object.hasOwn(labels,id)||id==='setup'||id==='columns'?id:dsStart;
 dsSession=dsRows[Number(session)]?Number(session):0;
 active=[1,2].includes(Number(idx))?Number(idx):0;
 if(page==='columns'&&!dsState().step)page='setup';
 dsPaint(focus);
}
function go(id,index=active){
 if(!Object.hasOwn(labels,id)&&id!=='setup'&&id!=='columns')return;
 page=id;
 active=rows()[Number(index)]?Number(index):0;
 const hash='#'+page+'/'+dsSession+'/'+active;
 if(location.hash!==hash)history.pushState(null,'',hash);
 dsPaint(true);
}
function boot(draw,start='home'){
 dsRender=draw;dsStart=start;
 window.addEventListener('popstate',dsRead);
 document.addEventListener('change',e=>{
  if(e.target.matches('.session-picker')){
   dsSession=Number(e.target.value);go(page,0);
  }else if(e.target.id==='ds-class')go(page,Number(e.target.value));
 });
 document.addEventListener('input',e=>{
  if(e.target.matches('.work textarea')){
   dsState().note=e.target.value;
   dsState().savedNote=false;
   document.querySelector('.ds-message').textContent='';
  }
 });
 document.addEventListener('click',e=>{
  const b=e.target.closest('button');
  if(!b||b.disabled)return;
  const d=b.dataset,s=dsState(),r=rows()[active];
  if(d.go)return go(d.go,d.class===undefined?active:Number(d.class));
  if('setup' in d)return go(s.step===2?'manage':s.step?'columns':'setup');
  if('next' in d){
   s.step=Math.max(s.step,page==='columns'?2:1);
   return go(page==='columns'?'print':'columns');
  }
  if('print' in d){
   document.querySelector('.ds-sheet')?.remove();
   const sheet=document.createElement('section');
   sheet.className='ds-sheet';
   sheet.innerHTML=`<h1>${r.level} · Attendance</h1><h2>${dsSessions[dsSession]} · ${r.time} · ${r.teacher}</h2>${r.names.map(n=>`<p>${n}</p>`).join('')}`;
   document.body.append(sheet);
   window.print();sheet.remove();return;
  }
  if(!b.closest('.work'))return;
  if('mark' in d){
   (s.marks[active]??={})[d.mark]=d.value;
   s.saved[active]=false;
  }else if('save' in d)s.saved[active]=true;
  else if('cover' in d)s.coverage[active]=!s.coverage[active];
  else if('note' in d)s.savedNote=true;
  else return;
  const before=window.scrollY;
  const replace=document.querySelector('.work');
  replace.outerHTML=content();
  window.scrollTo(0,before);
  if('mark' in d)document.querySelector(`[data-mark="${d.mark}"][data-value="${d.value}"]`)?.focus({preventScroll:true});
 });
 dsRead(false);
}
