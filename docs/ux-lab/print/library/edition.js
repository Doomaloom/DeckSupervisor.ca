// The library studies share the same print jobs and the same static sample pages.
// Production renderers generated these pages locally with the four fake classes in ../app.js.
const editions = [
 ['index.html','Quiet shelf'],
 ['index.html?pack','Pack preview'],
 ['rows.html','Compact list'],
 ['reader.html','Side preview'],
 ['../library.html','Original']
];
const originalDraw = draw;
draw = function (top=false) {
 originalDraw(top);
 const main = document.querySelector('.pc-head');
 const suffix = instructor ? '?instructor' : '';
 main.querySelector('.eyebrow').textContent = 'Document library · Demo';
 main.querySelector('a').href = '../../navigation/grouped.html';
 document.querySelector('.pc-brand').href = '../../navigation/grouped.html';
 document.querySelector('.pc-all').href = '../index.html'+suffix;
 main.querySelector('div').insertAdjacentHTML('afterend',`<nav class="ed-compare" aria-label="Compare document libraries">
  ${editions.map(([url,label])=>`<a href="${url+(url.includes("?")?suffix.replace("?","&"):suffix)}" ${label===studyName?'aria-current="page"':''}>${label}</a>`).join('')}
 </nav>`);
};
function specimen(job){
 const file = job==='sheets'?'3041':job;
 return `<img class="ed-sample" alt="" src="pages/${file}-1.webp">`;
}
function renderedPage(label,file,wide=false,percent=100){
 const width=wide?1056:816;
 const height=wide?816:1056;
 const img=`<img class="ed-full" alt="" width="${width}" height="${height}" style="transform:scale(${percent/100})" src="pages/${file}.webp">`;
 return paper(label,img,wide);
}
schematic = function(who='',dir=s.orientation,cover=false){
 const wide=dir==='Landscape';
 const file='map'+(wide?'-wide':'')+(who?'-'+staff.indexOf(who):'')+'-1';
 return renderedPage((cover?'Cover':'Schematic')+(who?' · '+who:''),file,wide,s.scale);
};
const simulatedList = masterlist;
masterlist = function(o){
 if(o.sort===defaults.sort && o.font===defaults.font && !o.time && !o.course && !o.borders)
  return [renderedPage('Masterlist · Class & time','list-1')];
 // Non-default formatting stays interactive without loading React PDF in the lab.
 return simulatedList(o).map((page,i)=>({
  ...page,html:page.html.replace(/<div class="pc-pagehead">.*?<\/div>/,
   i?'':'<div class="ed-list-heading">Lakeside Pool · Saturday - Week 1 - July 4, 2026</div>')
   .replace('font-size:'+o.font+'pt','font-size:'+o.font+'px')
 }));
};
const simulatedSheet=sheet;
sheet=function(c,marking=false){
 if(marking)return simulatedSheet(c,true);
 const sides=['Attendance','Skills guide'].map((label,i)=>
  renderedPage(`${c.teacher} · ${c.level} · ${label}`,c.code+'-'+(i+1),true));
 // A single-class reprint uses the complete sheet. The preview pages are separate.
 return {sides,html:sides.map(p=>p.html).join('')};
};
const originalSamples=samples;
samples=job=>originalSamples(job).flatMap(p=>p.sides||p);

const originalProof=proof;
proof=function(large=false){
 const html=originalProof(large);
 if(large || s.job!=='day')return html;
 const docs=pages();
 const parts=[['Schematic',0],['Masterlist',1],['Instructor sheets',1+docs.filter(d=>d.bundle==='list').length]];
 return `<div class="ed-pack"><div class="ed-parts" role="group" aria-label="Preview a section">${parts.map(([label,start],i)=>{
 const active=s.index>=start&&s.index<(parts[i+1]?.[1]??docs.length);
 return `<button type="button" data-focus="section-${i}" onclick="s.index=${start};draw()" aria-pressed="${active}">${label}</button>`
 }).join('')}</div>${html}</div>`
};
// Wait for all pages, including the unseen reverse sides, before opening Print.
const originalSend=sendPages;
sendPages=async function(docs){
 const job=printPending;
 const temp=document.createElement('template');
 temp.innerHTML=docs.map(d=>d.html).join('');
 const urls=[...new Set([...temp.content.querySelectorAll('img')].map(i=>i.getAttribute('src')))];
 try{
  await Promise.all(urls.map(src=>{const im=new Image(); im.src=src;return im.decode()}));
 }catch{
  printPending=null;
  notice('Couldn’t load the sample pages','Your selections are still here. Please try printing again.','Back to preview');
  return
 }
 if(job&&job===printPending)originalSend(docs);
};
