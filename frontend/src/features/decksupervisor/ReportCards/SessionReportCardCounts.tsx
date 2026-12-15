import {useEffect,useState} from 'react';
import {useCurrentSession} from '../../../app/useCurrentSession';
import {usePrivateWorkspace} from '../../../app/PrivateWorkspaceContext';
import {sessionsApi,schematicsV2Api} from '../../../lib/serverApi';
import {resultRequest} from '../../../lib/api/results';
import {loadRostersFromWorkspace} from '../Rosters/v2RosterSync';
import type {SchematicAssignmentV2} from '../../../lib/serverApi';

type Count={sessionInstructorId:string;count:number};
type Snapshot={revision:number;counts:Count[]};
/** Only booked students with an unambiguous saved assignment can contribute to a replacement. */
export function deriveCounts(students:{class_id?:string;waitlist:boolean}[],assignments:SchematicAssignmentV2[]):Count[]{
 const byClass=new Map<string,string>();for(const assignment of assignments)for(const id of assignment.classIds){if(!assignment.instructorId||byClass.has(id))throw new Error('Assign each booked class to one instructor in the saved Schematic.');byClass.set(id,assignment.instructorId);}
 const counts=new Map<string,number>();for(const student of students){if(student.waitlist)continue;const instructor=student.class_id&&byClass.get(student.class_id);if(!instructor)throw new Error('Assign each booked class to one instructor in the saved Schematic.');counts.set(instructor,(counts.get(instructor)??0)+1);}
 return [...counts].map(([sessionInstructorId,count])=>({sessionInstructorId,count}));
}
export function SessionReportCardCounts(){
 const {session,loading}=useCurrentSession();const workspace=usePrivateWorkspace();const [snapshot,setSnapshot]=useState<Snapshot|null>(null);const [names,setNames]=useState<Record<string,string>>({});const [error,setError]=useState('');const [busy,setBusy]=useState(false);const [reload,setReload]=useState(0);
 const id=session?.id??'';const path=`/api/sessions/${encodeURIComponent(id)}/report-card-counts`;
 useEffect(()=>{let active=true;setSnapshot(null);setError('');if(!id)return;setBusy(true);void(async()=>{try{
  const [saved,detail,schematic,roster,handles]=await Promise.all([resultRequest<Snapshot>(path),sessionsApi.current(id),schematicsV2Api.get(id),loadRostersFromWorkspace({sessionId:id,workspace}),workspace.isLocked?Promise.resolve([]):workspace.listRosterHandles()]);
  if(!active)return;setNames(Object.fromEntries(detail.instructors.map(i=>[i.id,i.display_name])));setSnapshot(saved);
  if(!roster||!handles.some(h=>h.workId===id))throw new Error(workspace.isLocked?'Unlock the private workspace to calculate counts.':'Load this session’s roster to calculate counts.');
  const counts=deriveCounts(roster.students,schematic.data.assignments);const allowed=new Set(detail.instructors.map(i=>i.id));if(counts.some(c=>!allowed.has(c.sessionInstructorId)))throw new Error('The saved Schematic contains an unavailable instructor.');
  if(!active)return;const updated=await resultRequest<{revision:number}>(path,'PUT',{expectedRevision:saved.revision,counts});if(active)setSnapshot({revision:updated.revision,counts});
 }catch(e){if(active)setError(e instanceof Error?e.message:'Could not update report card counts.');}finally{if(active)setBusy(false)}})();return()=>{active=false}},[id,path,reload,workspace.isLocked]);
 return <section><h2 className="text-2xl font-semibold">Report Cards</h2>{loading?<p>Loading session…</p>:!session?<p>Select a session to view report card counts.</p>:<>{error&&<p role="alert">Counts were not updated: {error} <button type="button" onClick={()=>setReload(n=>n+1)}>Try again</button></p>}{busy?<p>Calculating counts…</p>:snapshot&&<><p>Session total: {snapshot.counts.reduce((n,c)=>n+c.count,0)}</p>{snapshot.counts.map(c=><p key={c.sessionInstructorId}>{names[c.sessionInstructorId]??'Instructor'}: {c.count}</p>)}{snapshot.counts.length===0&&<p>No booked students.</p>}</>}</>}</section>;
}
