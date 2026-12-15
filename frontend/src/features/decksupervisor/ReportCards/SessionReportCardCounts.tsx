import {useEffect,useRef,useState} from 'react';
import {useCurrentSession} from '../../../app/useCurrentSession';
import {resultRequest} from '../../../lib/api/results';

type Count={sessionInstructorId:string;count:number};
type Snapshot={revision:number;counts:Count[]};
/** Counts are replaced as one revision, so two browsers cannot silently overwrite each other. */
export function SessionReportCardCounts(){
 const {session,loading}=useCurrentSession();const [snapshot,setSnapshot]=useState<Snapshot|null>(null);const [draft,setDraft]=useState<Record<string,string>>({});const [error,setError]=useState('');const [busy,setBusy]=useState(false);const [reload,setReload]=useState(0);
 const path=session?`/api/sessions/${encodeURIComponent(session.id)}/report-card-counts`:'';
 const currentPath=useRef(path);currentPath.current=path;
 useEffect(()=>{let active=true;setSnapshot(null);setDraft({});setError('');if(!path)return;setBusy(true);resultRequest<Snapshot>(path).then(value=>{if(!active)return;setSnapshot(value);setDraft(Object.fromEntries(value.counts.map(c=>[c.sessionInstructorId,String(c.count)])));}).catch(()=>{if(active)setError('Could not load report card counts.');}).finally(()=>{if(active)setBusy(false)});return()=>{active=false}},[path,reload]);
 async function save(){if(!snapshot||!session)return;const ids=new Set([...snapshot.counts.map(c=>c.sessionInstructorId),...session.instructors.flatMap(i=>i.id?[i.id]:[])]);const counts=[...ids].map(id=>({sessionInstructorId:id,count:Number(draft[id]??'0')}));if(counts.some(c=>!Number.isSafeInteger(c.count)||c.count<0)){setError('Enter a non-negative whole number for each instructor.');return;}setBusy(true);setError('');try{const result=await resultRequest<{revision:number}>(path,'PUT',{expectedRevision:snapshot.revision,counts});if(currentPath.current===path)setSnapshot({revision:result.revision,counts});}catch{if(currentPath.current===path)setError('Counts were not saved. Refresh and review the latest counts before trying again.');}finally{if(currentPath.current===path)setBusy(false)}}
 return <section><h2 className="text-2xl font-semibold">Report Cards</h2>{loading?<p>Loading session…</p>:!session?<p>Select a session to view report card counts.</p>:<>{error&&<p role="alert">{error} <button type="button" onClick={()=>setReload(n=>n+1)}>Reload counts</button></p>}{busy&&!snapshot?<p>Loading counts…</p>:snapshot&&<><p>Session total: {Object.values(draft).reduce((n,v)=>n+(Number(v)||0),0)}</p>{session.instructors.filter(i=>i.id).map(i=><label key={i.id} className="block">{i.name} <input type="number" min="0" step="1" value={draft[i.id!]??'0'} disabled={busy} onChange={e=>setDraft({...draft,[i.id!]:e.target.value})}/></label>)}<button type="button" disabled={busy} onClick={()=>void save()}>Save counts</button></>}</>}</section>;
}
