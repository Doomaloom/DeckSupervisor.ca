const {tables, graphs, pages} = data;
const $ = id => document.getElementById(id);
const esc = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const groups = {
  'Application foundations':['01','02','03','04'],
  'People and scheduling':['05','06','07','11'],
  'Roster and planning':['08','09','10','12','13'],
  'Teaching and assessment':['14','15','16','17'],
  'Output and exchange':['18','19'],
  'Service and database':['20','21','22','23','24']
};
const order = Object.values(groups).flat().filter(id=>pages[id]);
const domains = 'Access Exchange Teams Operations Schedule Teams Schedule Rosters Rosters Rosters Schedule Schedule Reports Teaching Teaching Results Teaching Rosters Exchange Operations Access Operations Schedule Schedule'.split(' ');
const allEdges = tables.flatMap(t=>t.keys.filter(k=>k.target).map(k=>({from:t.name,...k})));
const tableByName = name=>tables.find(t=>t.name===name);
const tableLink = name=>'#table/'+name;
const byGroup = fn=>Object.entries(groups).map(([group,ids])=>fn(group,ids.filter(id=>pages[id]))).join('');
const view=$('view');
const headings = text=>text.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const textOnly = html=>new DOMParser().parseFromString(html,'text/html').body.textContent.replace(/\s+/g,' ');
const index = [
  ...order.map(id=>({url:'#guide/'+id,title:pages[id][0],type:'Guide '+id,text:textOnly(pages[id][1])})),
  ...tables.map(t=>({url:tableLink(t.name),title:t.name,type:t.group+' · Table',text:t.columns.map(c=>c[0]).join(' ')}))
];
function results(){
  const q=$('term').value.trim().toLowerCase();
  const matches=index.filter(i=>(i.title+' '+i.text+' '+i.type).toLowerCase().includes(q));
  matches.sort((a,b)=>Number(b.title.toLowerCase().includes(q))-Number(a.title.toLowerCase().includes(q)));
  $('hits').innerHTML=matches.map(i=>{
    const pos=i.text.toLowerCase().indexOf(q);
    const start=Math.max(0,pos-40);
    return '<a href="'+i.url+'"><small>'+esc(i.type)+'</small><b>'+esc(i.title)+'</b><span>'+(start?'…':'')+esc(i.text.slice(start,start+130))+'…</span></a>';
  }).join('') || '<p>No matches. Try a table name, route or feature.</p>';
}
$('find').onclick=()=>{ $('term').value=''; results(); $('search').showModal(); $('term').focus(); };
$('term').oninput=results;
$('term').onkeydown=e=>{ if(e.key==='Enter') $('hits').querySelector('a')?.click(); };
$('hits').onclick=e=>{ if(e.target.closest('a')) $('search').close(); };
$('close').onclick=()=>$('search').close();
document.addEventListener('keydown',e=>{
  if(e.key==='/' && !$('search').open && !e.ctrlKey && !e.metaKey){e.preventDefault();$('find').click();}
});
function home(){
  view.innerHTML=`<div class="wrap"><section class="hero"><div><div class="eyebrow">COB Aquatics / Swimming rebuild</div>
  <h1>System design guide</h1><p>Trace a feature from the screen to its data, review the decisions behind it, and see how to verify the behavior.</p>
  <div class="row"><a class="btn" href="#guide/24">System walkthrough →</a><a class="btn" href="#guide/23">How to read the schema →</a></div>
  <div class="eyebrow" style="margin-top:20px">${order.length} design guides · revision f469fff</div></div>
  <a class="promo" href="#erd"><svg viewBox="0 0 310 100" aria-hidden="true"><g stroke="#80c8cc" fill="none" stroke-width="2"><path d="M79 48H113V23H147M79 48H113V77H147M201 23H226V48H252M201 77H226V48"/><g fill="#1c5066"><rect x="10" y="20" width="69" height="56" rx="6"/><rect x="147" y="3" width="54" height="39" rx="5"/><rect x="147" y="58" width="54" height="39" rx="5"/><rect x="252" y="23" width="53" height="49" rx="5"/></g><path d="M21 35H64M21 47H55M21 59H47M157 16H192M157 28H181M157 71H192M157 83H181M262 38H293M262 49H283M262 60H289" stroke="#91ebd9" stroke-width="4"/></g></svg>
  <strong>Explore the database →</strong><span>${tables.length} tables · ${allEdges.length} foreign keys · 10 domains</span></a></section>
  ${byGroup((g,ids)=>'<h2>'+g+'</h2><div class="cards">'+ids.map(id=>'<a class="card" href="#guide/'+id+'"><span class="num">'+id+'</span>'+esc(pages[id][0])+'<span>›</span></a>').join('')+'</div>')}
  <p class="end hint">Offline edition · Press / to search. The chapters describe the implementation at the listed revision. Review notes identify limitations and proposed checks.</p></div>`;
}
function guide(id,section){
  const [title,body]=pages[id], next=order[order.indexOf(id)+1];
  view.innerHTML=`<div class="reader"><aside class="rail"><a href="#home">← All guides</a>
    ${byGroup((g,ids)=>'<small>'+g+'</small>'+ids.map(k=>'<a class="'+(id===k?'active':'')+'" href="#guide/'+k+'">'+k+' · '+esc(pages[k][0])+'</a>').join(''))}</aside>
    <article><div class="row spread"><a href="#home">Guide / ${id}</a><button id="print">Print or save PDF</button></div><h1>${esc(title)}</h1>${body}
    <div class="end row spread"><a href="#erd/${domains[+id-1]}">${domains[+id-1]} ERD</a><a href="#${next?'guide/'+next:'home'}">${next?'Next · '+esc(pages[next][0]):'All guides'} →</a></div></article>
    <aside class="rail toc"><small>On this page</small><div id="sections"></div><small>Related schema</small><a href="#erd/${domains[+id-1]}">${domains[+id-1]} diagram →</a><div id="related"></div></aside></div>`;
  $('print').onclick=()=>window.print();
  view.querySelector('article p')?.classList.add('lead');
  const related=new Set();
  view.querySelectorAll('article code').forEach(c=>{
    const n=c.textContent.trim();
    const t=tableByName(n)||tableByName('public.'+n);
    if(t){related.add(t.name);c.innerHTML='<a href="'+tableLink(t.name)+'">'+esc(n)+'</a>';}
  });
  $('related').innerHTML=[...related].map(n=>'<a href="'+tableLink(n)+'">'+n+'</a>').join('');
  view.querySelectorAll('article table').forEach(el=>{const wrap=document.createElement('div');wrap.className='scroll';el.replaceWith(wrap);wrap.append(el);});
  view.querySelectorAll('article h2').forEach((h,i)=>{
    h.id=(i+1)+'-'+headings(h.textContent);
    $('sections').insertAdjacentHTML('beforeend','<a href="#guide/'+id+'/'+h.id+'">'+esc(h.textContent)+'</a>');
  });
  const current=view.querySelector('.rail a.active');
  current.parentNode.scrollTop=Math.max(0,current.offsetTop-190);
  if(section) $(section)?.scrollIntoView();
  document.title=title+' · Swimming';
}
function picker(selected){
  return '<select id="pick" aria-label="Inspect a table"><option value="">Inspect a table…</option>'+tables.map(t=>'<option '+(selected===t.name?'selected':'')+'>'+t.name+'</option>').join('')+'</select>';
}
function bindPicker(){
  $('pick').onchange=e=>{ if(e.target.value)location.hash=tableLink(e.target.value); };
}
function map(group,focus){
  if(!Object.hasOwn(graphs,group)){group='Schedule';focus='public.sessions';}
  view.innerHTML=`<div class="map"><div class="row spread"><h1>Database relationships</h1><div class="row">
  <select id="domain" aria-label="Diagram domain">${Object.keys(graphs).map(g=>'<option value="'+g+'" '+(g===group?'selected':'')+'>'+(g==='All'?'Full schema':g)+'</option>').join('')}</select>
  ${picker()}<button id="less" aria-label="Zoom out">−</button><button id="more" aria-label="Zoom in">+</button><button id="fit">Fit</button><button id="save">Save SVG</button></div></div>
  <p class="hint">Drag to pan. Scroll to zoom. Select a table for its constraints and indexes. Arrows point to referenced tables. A fork marks many possible children, a bar at most one. Grey headers mark neighboring domains.</p>
  <div id="canvas" class="graph">${graphs[group]}</div>
  <p class="hint">PK primary key · FK foreign key · UQ unique constraint · ? nullable. Tags indicate membership, including composite keys. Neighboring tables and the full schema show key columns only. The auth.users table is a local provider stub. Switch to Full schema for all ${allEdges.length} foreign keys.</p></div>`;
  document.title=group+' · Database ERD';
  bindPicker();
  $('domain').onchange=e=>location.hash='#erd/'+e.target.value;
  const svg=$('canvas').querySelector('svg');
  const box=svg.viewBox.baseVal;
  const original=[box.x,box.y,box.width,box.height];
  const setBox=(x,y,w,h)=>svg.setAttribute('viewBox',[x,y,w,h].join(' '));
  const point=e=>new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse());
  function zoom(f,p={x:box.x+box.width/2,y:box.y+box.height/2}){
    if(box.width*f<100||box.width*f>original[2]*3)return;
    setBox(p.x+(box.x-p.x)*f,p.y+(box.y-p.y)*f,box.width*f,box.height*f);
  }
  $('more').onclick=()=>zoom(.7);
  $('less').onclick=()=>zoom(1.4);
  $('fit').onclick=()=>setBox(...original);
  $('save').onclick=()=>{
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([graphs[group].replace(/xlink:href="#table\/[^"]+"/g,'')],{type:'image/svg+xml'}));
    a.download='Swimming-'+group+'.svg';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
  };
  svg.addEventListener('wheel',e=>{e.preventDefault();zoom(e.deltaY>0?1.16:.86,point(e));},{passive:false});
  let drag,moved=false;
  svg.onpointerdown=e=>{
    if(e.button!==0)return;
    moved=false;drag={x:e.clientX,y:e.clientY,p:point(e)};
  };
  svg.onpointermove=e=>{
    if(!drag)return;
    if(!moved&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<4)return;
    svg.setPointerCapture(e.pointerId);moved=true;
    const p=point(e);setBox(box.x+drag.p.x-p.x,box.y+drag.p.y-p.y,box.width,box.height);
  };
  svg.onpointerup=svg.onpointercancel=svg.onpointerleave=()=>drag=null;
  svg.onclick=e=>{if(moved)e.preventDefault();};
  svg.ondragstart=e=>e.preventDefault();
  if(focus){
    const node=[...svg.querySelectorAll('.node')].find(n=>n.querySelector('title').textContent===focus);
    if(node){
      const b=node.getBBox(), p=new DOMPoint(b.x+b.width/2,b.y+b.height/2).matrixTransform(node.getCTM()).matrixTransform(svg.getCTM().inverse());
      const w=Math.max(780,b.width*2),h=Math.max(510,b.height*1.4);
      setBox(p.x-w/2,p.y-h/2,w,h);
      node.querySelectorAll('polygon').forEach(el=>el.setAttribute('stroke','#009484'));
    }
  }
}
function detail(t){
  const incoming=allEdges.filter(k=>k.target===t.name);
  const outgoing=allEdges.filter(k=>k.from===t.name);
  const links=(list,dir)=>list.map(k=>'<a href="'+tableLink(k[dir])+'"><b>'+esc(k[dir])+'</b> · '+(k.single?'up to one child':'many children possible')+'<code>'+esc(k.sql)+'</code></a>').join('')||'<p>None declared.</p>';
  document.title=t.name+' · Schema';
  view.innerHTML=`<div class="wrap details"><div class="row spread"><a href="#erd/${t.group}/${t.name}">← Locate in ${t.group} diagram</a>${picker(t.name)}</div>
  <h1>${t.name}</h1><div class="eyebrow">${t.columns.length} columns · RLS ${t.forced?'forced':t.rls?'enabled':'off'} · ${incoming.length} incoming · ${outgoing.length} outgoing</div>
  ${t.name==='auth.users'?'<p>Local auth fixture. The hosted provider manages its own schema.</p>':''}
  <h2>Columns</h2><div class="scroll"><table><thead><tr><th>Name</th><th>Type</th><th>Nullable</th><th>Keys</th></tr></thead><tbody>
  ${t.columns.map(([name,type,required])=>'<tr><td>'+name+'</td><td>'+esc(type)+'</td><td>'+(required?'No':'Yes')+'</td><td class="tag">'+['p','f','u'].filter(c=>t.keys.some(k=>k.kind===c&&k.cols.includes(name))).map(c=>({p:'PK',f:'FK',u:'UQ'}[c])).join(' ')+'</td></tr>').join('')}</tbody></table></div>
  <h2>References</h2><div class="links">${links(outgoing,'target')}</div>
  <h2>Referenced by</h2><div class="links">${links(incoming,'from')}</div>
  <h2>Other constraints</h2>${t.keys.filter(k=>k.kind!=='f').map(k=>'<pre><code>'+esc(k.sql)+'</code></pre>').join('')||'None declared.'}
  <h2>Indexes</h2>${(t.indexes||[]).map(i=>'<pre><code>'+esc(i)+'</code></pre>').join('')||'No indexes.'}
  <h2>Related guides</h2><div class="links">${order.filter(id=>domains[+id-1]===t.group||pages[id][1].includes(t.name)).map(id=>'<a href="#guide/'+id+'">'+esc(pages[id][0])+'</a>').join('')||'<a href="#home">All guides</a>'}</div></div>`;
  bindPicker();
}
function render(){
  const [page,id,section]=location.hash.slice(1).split('/');
  const db=page==='erd'||page==='table';
  document.querySelectorAll('nav a').forEach((a,i)=>a.classList.toggle('active',i===Number(db)));
  document.title='Swimming · Design guide';
  window.scrollTo(0,0);
  if(page==='guide'&&order.includes(id))guide(id,section);
  else if(page==='erd')map(id,section);
  else if(page==='table'&&tableByName(id))detail(tableByName(id));
  else home();
}
window.addEventListener('hashchange',render);
render();
