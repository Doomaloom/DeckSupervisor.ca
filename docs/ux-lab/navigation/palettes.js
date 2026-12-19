// The grouped demo has a light/dark switch. The comparison URL keeps all five candidates.
(() => {
 const url = new URL(location.href);
 document.body.classList.add('study');
 if (!url.searchParams.has('palette')) {
  const root=document.documentElement;
  const storageKey='ds-grouped-colour-mode';
  let saved;
  try { saved=localStorage.getItem(storageKey); } catch {}
  const mode=url.searchParams.get('mode')||saved;
  root.dataset.scheme=mode==='night'?'night':'pool';
  function updateButton(button){
   const dark=root.dataset.scheme==='night';
   const icon=dark
    ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>'
    : '<path d="M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z"/>';
   button.innerHTML='<svg width="18" height="18" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+icon+'</svg>Dark mode';
   button.setAttribute('aria-pressed',String(dark));
   button.title=dark?'Switch to Pool blue':'Switch to Night swim';
  }
  function attachSwitch(){
   const header=document.querySelector('.grouped-header,.ds-setup>header');
   if (!header || header.querySelector('.mode-switch'))return;
   const button=document.createElement('button');
   button.className='mode-switch';
   updateButton(button);
   button.addEventListener('click',()=>{
    const next=root.dataset.scheme==='night'?'pool':'night';
    root.dataset.scheme=next;
    try { localStorage.setItem(storageKey,next); } catch {}
    const address=new URL(location.href);
    if(address.searchParams.has('mode')){
     address.searchParams.delete('mode');
     history.replaceState(history.state,'',address);
    }
    updateButton(button);
   });
   header.querySelector('a').before(button);
  }
  window.addEventListener('navchange',()=>queueMicrotask(attachSwitch));
  return;
 }
 const themes = [
  ['harbour','Harbour','#0A2A4B','#075CC4','Navy navigation, vivid blue actions and a cool grey canvas.'],
  ['pool','Pool blue','#00558C','#D8F2FF','A deeper version of the existing pool blue.'],
  ['ice','Daylight','#1749AE','#E2EEFF','A white sidebar and cobalt header for a lighter workspace.'],
  ['indigo','Indigo','#252E68','#AEBEFD','A warmer page background with indigo navigation.'],
  ['night','Night swim','#06436E','#76D7FF','Ocean blue navigation with a dark slate workspace.']
 ];
 const bar=document.createElement('nav');
 bar.className='palette-bar';
 bar.setAttribute('aria-label','Compare colour palettes');
 bar.innerHTML='<strong>Colour study</strong>'+themes.map(([key,name,a,b,hint])=>
  '<button data-palette="'+key+'" title="'+hint+'"><i aria-hidden="true" style="--chip1:'+a+';--chip2:'+b+'"></i>'+name+'</button>'
 ).join('')+'<button data-palette="original">Original</button><a href="./contrast.html" target="_blank" rel="noopener">Contrast report ↗</a>';
 document.body.prepend(bar);
 function choose(key){
  const option=themes.find(t=>t[0]===key);
  if(!option&&key!=='original')return choose('harbour');
  document.documentElement.dataset.scheme=key;
  bar.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.palette===key)));
  const current=new URL(location.href);
  current.searchParams.set('palette',key);
  history.replaceState(history.state,'',current);
  document.title=(option?.[1]||'Original')+' · DeckSupervisor colour study';
 }
 bar.addEventListener('click',e=>{
  const b=e.target.closest('button');
  if(b)choose(b.dataset.palette);
 });
 window.addEventListener('popstate',()=>choose(new URL(location.href).searchParams.get('palette')));
 choose(url.searchParams.get('palette'));
})();
