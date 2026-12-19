// Fictional Saturday registrations. No roster information is stored or sent.
const classes=[
 ['9:00',2,'Jamie Wong','Lane 1','Maya Chen|Leo Park|Ivy Patel|Noah Bennett|Ravi Singh|Harper Green'],
 ['9:00',4,'Jordan Lee','Lane 3','Avery Adams|Zoe Chen|Hugo Martin|Sam Patel|Theo Wilson|Ben Tran'],
 ['9:30',3,'Jamie Wong','Lane 1','Nina Bell|Sam Reed|Will Khan|Kai Brooks|Saúl García|Lila Chen'],
 ['9:30',1,'Jordan Lee','Shallow end','Jamie Taylor|Amara Ali|Isaac Patel|Nora Blake|Ellie Wong|Milo Wu'],
 ['10:00',5,'Jamie Wong','Lane 2','Avery Campbell|Owen Young|Alice Nguyen|Alex Rivera|Noor Hassan|Aiden Kim'],
 ['10:00',6,'Jordan Lee','Lane 4','Sofia Rossi|Sophie O’Neill|Maya Patel|Vera Laurent|Tessa James|Eli Torres']
].map(([time,level,teacher,area,names],i)=>({time,level,teacher,area,code:4101+i,names:names.split('|')}));
const swimmers=classes.flatMap(c=>c.names.map((name,i)=>({
 id:6*(c.code-4101)+i,name,c,level:c.level,age:4+c.level+i%3,
 phone:'(905) 555-01'+String((c.code-4101)*6+i+10)
})));
const $=id=>document.getElementById(id);
const query=$('query'),scrollArea=$('scroll'),sheet=$('sheet');
const defaults=()=>({teacher:'',time:'',level:'',sort:'last'});
let filters=defaults(), expanded=null, classView=null;
const normalize=s=>String(s).normalize('NFD').replace(/[\u0300-\u036f’']/g,'').toLowerCase().trim();
const last=s=>s.name.split(' ').at(-1);
const icon=name=>`<svg aria-hidden="true"><use href="#${name}"/></svg>`;
const levelName=n=>'Swimmer '+n;
const themeKey='ds-grouped-colour-mode';
function setTheme(dark){
 document.documentElement.dataset.scheme=dark?'night':'pool';
 $('theme').setAttribute('aria-pressed',String(dark));
 $('theme').innerHTML=icon(dark?'sun':'moon');
}
try{setTheme(localStorage.getItem(themeKey)==='night')}catch{setTheme(false)}
$('theme').onclick=()=>{
 setTheme(document.documentElement.dataset.scheme!=='night');
 try{localStorage.setItem(themeKey,document.documentElement.dataset.scheme)}catch{}
};
function timeRange(c){
 const [hour,minute]=c.time.split(':').map(Number);
 return c.time+'–'+(minute===30?(hour+1)+':00':hour+':30')+' AM';
}
// As on desktop, simultaneous classes sort by service name. Course codes identify distinct cards.
const schedule=[...classes].sort((a,b)=>a.time.localeCompare(b.time,'en',{numeric:true})||
 levelName(a.level).localeCompare(levelName(b.level)));
function matches(){
 const text=normalize(query.value).replace(/#(?=\d)/g,'');
 const targetLevel=text.match(/\bswimmer\s*(\d+)\b/);
 const words=text.replace(/\bswimmer\s*\d+\b/,'').split(/\s+/);
 return swimmers.filter(s=>{
  if(classView)return s.c===classView.course;
  const c=s.c;
  const haystack=normalize([s.name,c.teacher,c.code,levelName(s.level),c.area,c.time,c.time.replace(':',''),s.phone.replace(/\D/g,'')].join(' '));
  return (!targetLevel||c.level===Number(targetLevel[1])||s.level===Number(targetLevel[1]))&&(!filters.teacher||c.teacher===filters.teacher)&&(!filters.time||c.time===filters.time)&&(!filters.level||s.level===Number(filters.level))&&words.every(w=>haystack.includes(w));
 }).sort((a,b)=>{
  if(filters.sort!=='first'&&last(a)!==last(b))return last(a).localeCompare(last(b));
  return a.name.localeCompare(b.name);
 });
}
function rosterCard(c,members){
 const total=c.names.length;
 const count=members.length===total?total+' swimmers':members.length+' of '+total+' swimmers';
 return `<section class="roster" aria-labelledby="class-${c.code}" data-course="${c.code}">
  <div class="card-head">
   <div><h2 id="class-${c.code}">${levelName(c.level)} · ${timeRange(c)}</h2>
    <div class="teacher">${c.teacher} · ${c.area}</div>
    <div class="meta">#${c.code} · ${count}</div>
   </div>
   <button class="action" data-print="${c.code}" aria-label="Print full class ${c.code}">Print</button>
  </div>
  ${members.map(row).join('')}
  ${members.length<total&&!members.some(s=>s.id===expanded)?`<button class="full-list" data-full="${members[0].id}">Show all ${total} swimmers</button>`:''}
 </section>`;
}
function details(s){
 return `<div class="details" id="details-${s.id}">
  <dl><dt>Class</dt><dd>${levelName(s.c.level)} · #${s.c.code}</dd>
  <dt>Meet at</dt><dd>${s.c.area}</dd>
  <dt>Age</dt><dd>${s.age} years</dd><dt>Contact</dt><dd>${s.phone}</dd>
  ${s.level!==s.c.level?'<dt>Working level</dt><dd>'+levelName(s.level)+'</dd>':''}</dl>
  <div class="actions"><button class="action" data-edit="${s.id}">Edit level</button>
  ${classView?'':`<button class="action primary" data-class="${s.id}">View class (${s.c.names.length})</button>`}</div></div>`;
}
function row(s){
 const open=s.id===expanded;
 return `<button class="result" id="person-${s.id}" data-person="${s.id}" aria-expanded="${open}" ${open?'aria-controls="details-'+s.id+'"':''}>
 <span class="row-main"><strong>${s.name}</strong>${s.level!==s.c.level?`<small>${levelName(s.level)} · edited</small>`:''}</span>${icon('down')}</button>${open?details(s):''}`;
}
function render(resetScroll=false){
 const list=matches(),count=list.length+' swimmer'+(list.length===1?'':'s');
 const applied=[filters.teacher,filters.time,filters.level].filter(Boolean);
 const filtered=applied.length>0;
 $('clear').hidden=!query.value;
 $('filters').classList.toggle('active',filtered&&!classView);
 $('filters').setAttribute('aria-label',filtered&&!classView?'Filter and sort, '+applied.length+' filters set':'Filter and sort');
 const cards=schedule.map(c=>({c,members:list.filter(s=>s.c===c)})).filter(group=>group.members.length);
 const groupCount=cards.length+' class'+(cards.length===1?'':'es');
 let summary=`<strong>${groupCount} · ${count}</strong>${filtered?`<button id="reset-filters">Clear filters (${applied.length})</button>`:''}`;
 if(classView)summary=`<button id="return-list">‹ Back to results</button><span>Full class roster</span>`;
 $('summary').innerHTML=`<div class="summary-line">${summary}</div>`;
 $('announcement').textContent=classView?count+' in class '+classView.course.code:count+' in '+groupCount;
 let html=cards.map(({c,members})=>rosterCard(c,members)).join('');
 if(!list.length)html=`<div class="empty"><h2>No swimmers found</h2><p>${filtered?'Try removing a filter or shortening the name.':'Try part of a name, a class time or a course code.'}</p><button class="action" id="show-all">Show all swimmers</button></div>`;
 $('results').innerHTML=html;
 if(resetScroll)scrollArea.scrollTop=0;
}
function search(){
 if(classView){classView=null;filters=defaults()}
 expanded=null;
 render(true);
}
query.addEventListener('input',search);
query.addEventListener('keydown',e=>{
 if(e.key==='Enter'){e.preventDefault();query.blur()}
});
$('clear').onclick=()=>{query.value='';search();query.focus()};
function dialog(title,body,save){
 sheet.innerHTML=`<div class="dialog-top"><h2 id="sheetTitle">${title}</h2><button class="icon" aria-label="Close" data-dismiss>${icon('cross')}</button></div><form>${body}</form>`;
 sheet.querySelector('form').onsubmit=e=>{
  e.preventDefault();
  const data=Object.fromEntries(new FormData(e.target));
  sheet.close();
  save?.(data);
 };
 sheet.showModal();
}
function select(label,key,options,value){
 return `<label>${label}<select name="${key}">${options.map(([id,name])=>`<option value="${id}" ${String(id)===String(value)?'selected':''}>${name}</option>`).join('')}</select></label>`;
}
const levels=Array.from({length:6},(_,i)=>[i+1,levelName(i+1)]);
$('filters').onclick=()=>{
 const state=classView?defaults():filters;
 dialog('Filter and sort',`${classView?'<p>Apply filters to search the entire session.</p>':''}
 ${select('Instructor','teacher',[['','All instructors'],['Jamie Wong','Jamie Wong'],['Jordan Lee','Jordan Lee']],state.teacher)}
 ${select('Start time','time',[['','All times'],...['9:00','9:30','10:00'].map(t=>[t,t+' AM'])],state.time)}
 ${select('Swimmer level','level',[['','All levels'],...levels],state.level)}
 ${select('Sort swimmers within each class by','sort',[['last','Last name'],['first','First name']],state.sort)}
 <div class="actions"><button type="button" class="action" data-reset>Reset</button><button class="action primary">Apply filters</button></div>`,data=>{
  filters=data;classView=null;expanded=null;render(true);
 });
};
$('help').onclick=()=>dialog('Quick lookups',`<p>Search by swimmer, instructor, level, class time, code or the last four digits of a contact number. Combine terms in any order.</p>
 <p>Matches stay grouped by class. Tap a swimmer for details. Print always includes the full class. Typing in a class starts a new session search.</p>
 <div class="actions"><button type="button" class="action" data-example="Patel">Patel</button><button type="button" class="action" data-example="9:30 Jamie Wong">9:30 Jamie Wong</button><button type="button" class="action" data-example="4103">4103</button></div><p>This supervisor demo contains fictional data. Edits reset on reload.</p>`);
function reveal(id){
 const el=$('person-'+id);
 if(!el)return;
 el.focus({preventScroll:true});
 const head=el.closest('.roster').querySelector('.card-head');
 const top=scrollArea.getBoundingClientRect().top+(getComputedStyle(head).position==='sticky'?head.offsetHeight:0);
 const bottom=scrollArea.getBoundingClientRect().bottom;
 const box=el.getBoundingClientRect(),end=$('details-'+id)?.getBoundingClientRect().bottom||box.bottom;
 if(box.top<top||end>bottom)scrollArea.scrollTop+=box.top-top-2;
}
document.addEventListener('click',e=>{
 const b=e.target.closest('button');
 if(!b)return;
 const d=b.dataset;
 if('dismiss' in d)sheet.close();
 if('reset' in d){sheet.querySelectorAll('select').forEach(el=>el.selectedIndex=0)}
 if('example' in d){
  if(sheet.open)sheet.close();
  query.value=d.example;filters=defaults();search();
 }
 if(b.id==='show-all'||b.id==='reset-filters'){
  if(b.id==='show-all')query.value='';
  filters=defaults();search();query.focus();
 }
 if('person' in d){
  const id=Number(d.person);
  expanded=expanded===id?null:id;
  render();reveal(id);
 }
 if('class' in d||'full' in d){
  classView={course:swimmers[d.class??d.full].c,trigger:d.full,offset:scrollArea.scrollTop,query:query.value,id:expanded};
  expanded=null;query.value='';render(true);$('return-list').focus({preventScroll:true});
 }
 if(b.id==='return-list'){
  const prev=classView;classView=null;expanded=prev.id;query.value=prev.query;render();
  scrollArea.scrollTop=prev.offset;
  (prev.trigger?document.querySelector(`[data-full="${prev.trigger}"]`)||query:$('person-'+expanded)||query).focus({preventScroll:true});
 }
 if('edit' in d){
  const s=swimmers[d.edit];
  dialog('Edit swimmer level',`<p>${s.name} · ${s.c.time} AM<br>Registered in ${levelName(s.c.level)} with ${s.c.teacher}.</p>
   ${select('Working level','level',levels,s.level)}
   <p>This changes only ${s.name}’s level. Their class stays the same.</p>
   <div class="actions"><button type="button" class="action" data-dismiss>Cancel</button><button class="action primary">Save level</button></div>`,data=>{
    s.level=Number(data.level);render();reveal(s.id);
    $('announcement').textContent=s.name+' saved at '+levelName(s.level);
    if(!$('person-'+s.id))query.focus();
   });
 }
 if('print' in d){
  const c=classes.find(c=>c.code===Number(d.print));
  $('paper').innerHTML=`<h1>${levelName(c.level)} · #${c.code}</h1><h2>Lakeside Pool · Saturday · ${c.time} AM</h2><h3>${c.teacher} · ${c.area}</h3>`+
   swimmers.filter(s=>s.c===c).map(s=>`<p>${s.name} · ${levelName(s.level)}</p>`).join('');
  window.print();
 }
});
render();
