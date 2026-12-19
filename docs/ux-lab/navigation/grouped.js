// This demo simulates session access and private data entirely in memory.
labels.home='Home';
labels.past='Past sessions';
labels.tutorials='Watch tutorials';
labels.upload='Upload CSV';
labels.overview='Session overview';
Object.assign(groupedIcons,{
 past:groupedIcons.planning,overview:groupedIcons.home,
 upload:'<path d="M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5"/>',
 tutorials:'<circle cx="12" cy="12" r="9"/><path d="m10 8 6 4-6 4z"/>'
});
const sessions=[
 {pool:'Lakeside Pool',day:'Saturday',hours:'9:00 – 10:30 AM',dates:'Apr 3 – Jun 5',file:'lakeside-sat.csv',creator:'Alex Morgan',loaded:true},
 {pool:'Cedar Pool',day:'Sunday',hours:'1:00 – 2:00 PM',dates:'Apr 4 – Jun 6',file:'cedar-sun.csv',linked:'Alex Morgan',loaded:false},
 {pool:'North Park Pool',day:'Tuesday',hours:'4:00 – 5:30 PM',dates:'Apr 6 – Jun 8',file:'north-park-tue.csv',creator:'Alex Morgan',loaded:false},
 {pool:'Lakeside Pool',day:'Thursday',hours:'5:00 – 6:30 PM',dates:'Apr 8 – Jun 10',file:'lakeside-thu.csv',creator:'Alex Morgan',loaded:false,newSession:true}
];
dsRows[0].slice(0,2).forEach(c=>c.teacher='Jamie Wong');
dsRows[1]=dsRows[1].slice(0,2);
for(const i of [2,3]){
 dsSessions.push(sessions[i].pool+' · '+sessions[i].day);
 dsRows.push(dsRows[0].map((r,j)=>({...r,time:[i+2+':00 PM',i+2+':30 PM',i+3+':00 PM'][j],
  names:[['Mila Li','Evan Kim'],['Ray Ali','Amy Cole'],['Elle Park','Teo Lin']][j]})));
 dsWork.push({marks:{},saved:{},note:'',coverage:{},step:i===2?1:0});
}
dsWork[0].step=2;
const roleFor=s=>s.creator==='Alex Morgan'?'Supervisor':s.linked==='Alex Morgan'?'Instructor':null;
const supervisorGroups=[
 ['Session',['overview','manage','schematic','planning','rosters']],
 ['On deck',['results','cards','notes','print','devices']],
 ['Staff',['coverage','teams','requests','staff','tools']]
];
const instructorGroups=[
 ['My teaching',['classes','lessons','library']],
 ['Class records',['rosters','results','cards']],
 ['Shift tools',['coverage','print','devices']]
];
const globalPages=['home','account','tutorials','past','upload'];
function groups(){
 if(globalPages.includes(page))return [['Session library',['upload','past']],['Help',['tutorials']]];
 return roleFor(sessions[dsSession])==='Supervisor'?supervisorGroups:instructorGroups;
}
function groupedItem(id){
 return `<button type="button" class="grouped-item" data-go="${id}" ${page===id?'aria-current="page"':''}>${groupedIcon(id)}<span>${labels[id]}</span></button>`;
}
function action(id,primary=false){
 return dsBtn(groupedIcon(id)+labels[id],`data-go="${id}"`,primary);
}
function sessionTile(s,i){
 const supervisor=roleFor(s)==='Supervisor';
 const next=supervisor&&dsWork[i].step<2?'Resume setup':'Open session';
 return `<button class="ds-card session-card" data-open="${i}">
 <span class="card-head"><b>${s.day} · Spring</b><span class="badge ${supervisor?'':'teaching'}">${roleFor(s)}</span></span>
 <span class="card-body"><strong>${s.pool}</strong><span>${s.hours}</span><small>${s.dates} · ${dsRows[i].length} classes</small></span>
 <span class="card-foot"><span class="${s.loaded?'loaded':''}">${s.loaded?'Data loaded':'CSV needed'}</span><span class="action">${next}${groupedIcon('account')}</span></span></button>`;
}
function home(){
 return `<div class="work">
 <div class="home-row"><h1 tabindex="-1">Home</h1>
 <div class="home-actions">${action('upload',true)}${action('tutorials') }${dsBtn(groupedIcon('past')+'View past sessions','data-go="past"')}</div></div>
 <h2>Active sessions</h2><p>Choose a session to open your tools.</p>
 <div class="session-grid">${sessions.map((s,i)=>s.newSession?'':sessionTile(s,i)).join('')}</div></div>`;
}
function panel(title,body){
 return `<div class="work"><h1 tabindex="-1">${title}</h1>${body}</div>`;
}
function details(i){
 const s=sessions[i];
 return s.pool+' · '+s.day+' · '+s.hours;
}
function upload(){
 return panel('Upload CSV',`<p>Choose a sample registration file. This demo uses fictional data only.</p>`+
 dsCard('Available sample files',sessions.map((s,i)=>dsItem(s.file,details(i),dsBtn(s.newSession?'Create session':'Load session',`data-load="${i}"`,s.newSession))).join(''))+
 dsCall('Creating a session?','You’ll be the supervisor. Link instructors to invite them to teach.',dsLink('home','Back to Home')));
}
const tutorials=[
 ['Open a session',[
  ['home','Home','Find the session card for your pool and day. Check the role on the card.'],
  ['upload','Upload CSV','If the session needs data, load its matching CSV. Skip this step when the data is already loaded.'],
  ['rosters','Rosters','Open Rosters to see swimmers. Go back to Home to change sessions.']]],
 ['Set up a new session',[
  ['upload','Upload CSV','Select a new session from the file. Creating it makes you the supervisor.'],
  ['staff','Add instructors','Add the staff who will teach and use instructor linking to invite them.'],
  ['schematic','Build schematic','Assign instructors to columns. After setup, print sheets now or return later.']]]
];
function bodyForPage(){
 switch(page){
 case 'home':return home();
 case 'upload':return upload();
 case 'past':return panel('Past sessions','<p>Completed sessions · Winter</p>'+dsCard('January – March',
 dsItem('Lakeside Pool · Saturday','Supervisor · 3 classes · Ended Mar 20')+dsItem('Cedar Pool · Sunday','Instructor · 2 classes · Ended Mar 21'))+dsCall('Looking for a current session?','Active sessions are on Home.',dsLink('home','Back to Home')));
 case 'tutorials':return panel('Watch tutorials',dsCard('Getting started',tutorials.map(([name],i)=>dsItem(name,'Short guided walkthrough',dsBtn('Play tutorial',`data-play="${i}"`,true))).join('')));
 case 'account':return panel('Account',dsCard('Alex Morgan',dsItem('My sessions','Your role is shown on each session card.',dsLink('home','Home'))));
 case 'overview':return panel('Session overview',`<p>${details(dsSession)}</p>`+dsCard('Class schedule',rows().map((r,i)=>dsItem(r.time+' · '+r.level,r.teacher+' · '+r.names.length+' swimmers',dsLink('rosters','View roster',false,i))).join(''),dsLink('schematic','View schematic'))+dsSetupCall());
 case 'manage':return content()+dsCardInWork();
 case 'staff':return panel('Staff',dsCard('Session staff',dsItem('Alex Morgan','Supervisor')+dsItem('Jamie Wong','Instructor')+dsItem('Jordan Lee','Instructor'),dsLink('teams','Teams')));
 case 'requests':return panel('Instructor requests',dsCard('Instructor preferences',rows().map(r=>dsItem(r.time+' · '+r.level,'One family requested '+r.teacher)).join('')));
 default:return content();
 }
}
function dsCardInWork(){
 return `<div class="work" style="padding-top:0">${dsCall('Instructor linking','Jamie Wong and Jordan Lee are linked to this session. Linked instructors get teaching tools only.',dsLink('staff','View staff'))}</div>`;
}
function render(){
 const s=sessions[dsSession];
 const context=globalPages.includes(page)?'<strong>Welcome, Alex</strong>':
 `<strong>${dsSessions[dsSession]}</strong><span class="badge">${roleFor(s)}</span><button class="change" data-go="home">Change session</button>`;
 document.getElementById('app').innerHTML=`<div class="grouped-shell">
 <aside class="grouped-rail"><div class="grouped-masthead">${brand()}</div>
 <nav class="grouped-nav" aria-label="Main navigation"><div class="grouped-home">${groupedItem('home')}</div>
 <div class="grouped-task-list">${groups().map(([heading,ids])=>`<section class="grouped-category"><h2>${heading}</h2><ul>${ids.map(id=>`<li>${groupedItem(id)}</li>`).join('')}</ul></section>`).join('')}</div>
 <div class="grouped-account"><button class="grouped-item" data-go="account" ${page==='account'?'aria-current="page"':''}><span class="grouped-avatar">AM</span><span class="grouped-profile">Alex Morgan<small>Account</small></span>${groupedIcon('account')}</button></div></nav></aside>
 <div class="grouped-app"><header class="grouped-header"><div class="grouped-session">${context}</div><a class="grouped-demos" href="./index.html">All demos</a></header>
 <main>${bodyForPage()}</main></div></div>`;
}
function showDialog(title,body){
 const d=document.createElement('dialog');
 d.className='work';
 d.setAttribute('aria-labelledby','dialog-title');
 d.innerHTML=`<h2 id="dialog-title">${title}</h2>${body}`;
 document.body.append(d);
 d.addEventListener('close',()=>d.remove(),{once:true});
 d.showModal();
 return d;
}
function openSession(i){
 const s=sessions[i];
 if(!s.loaded){
  showDialog('Upload a CSV to continue',`<p>${details(i)}</p><p>Your session data isn’t loaded on this device.</p>
  <div class="sample">${groupedIcon('rosters')}<div><b>${s.file}</b><small>Sample registration file · ${dsRows[i].length} classes</small></div></div>
  <div class="home-actions">${dsBtn('Upload sample CSV',`data-load="${i}"`,true)}${dsBtn('Cancel','data-close')}</div>`);
  return;
 }
 dsSession=i;
 go(roleFor(s)==='Instructor'?'classes':dsState().step===2?'overview':dsState().step?'columns':'setup',0);
}
function playTutorial(i){
 const [title,slides]=tutorials[i];
 const modal=showDialog(title,'<div class="tutorial"></div>');
 let slide=0,playing=true,timer;
 function draw(){
  clearTimeout(timer);
  const [icon,name,desc]=slides[slide];
  modal.querySelector('.tutorial').innerHTML=`<div class="lesson-frame"><span>${groupedIcon(icon)}${name}</span><progress max="${slides.length}" value="${slide+1}"></progress></div><p aria-live="polite">${desc}</p>
   <div class="home-actions">${dsBtn(playing?'Pause':slide===slides.length-1?'Replay':'Play','data-toggle',true)}${dsBtn('Next','data-forward'+(slide===slides.length-1?' disabled':''))}${dsBtn('Close','data-close')}</div>`;
  if(playing)timer=setTimeout(()=>{if(slide<slides.length-1)slide++;else playing=false;draw()},5500);
 }
 modal.addEventListener('click',e=>{
  if(e.target.closest('[data-toggle]')){
   if(!playing&&slide===slides.length-1)slide=0;
   playing=!playing;draw();
  }else if(e.target.closest('[data-forward]')&&slide<slides.length-1){slide++;draw()}
 });
 modal.addEventListener('close',()=>clearTimeout(timer));
 draw();
}
document.addEventListener('click',e=>{
 const b=e.target.closest('button');
 if(!b)return;
 const d=b.dataset;
 if('close' in d)b.closest('dialog').close();
 if('play' in d)playTutorial(Number(d.play));
 if('open' in d)openSession(Number(d.open));
 if('load' in d){
  const i=Number(d.load);
  b.closest('dialog')?.close();
  sessions[i].loaded=true;sessions[i].newSession=false;
  openSession(i);
 }
});
// Apply the same session gate to direct links and browser history.
window.addEventListener('navchange',()=>{
 document.querySelector('dialog[open]')?.close();
 if(globalPages.includes(page))return;
 const s=sessions[dsSession];
 const isSetup=page==='setup'||page==='columns';
 if(!s.loaded || (isSetup?roleFor(s)!=='Supervisor':!groups().some(([,ids])=>ids.includes(page)))){
  const prompt=!s.loaded&&!s.newSession;
  page='home';
  history.replaceState(null,'','#home');
  if(prompt)queueMicrotask(()=>openSession(dsSession));
 }
});
boot(render);
