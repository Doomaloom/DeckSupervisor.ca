import {acceptedProgress} from './assessment/progress';
import {errorMessage,OutcomeRefused} from './resultsErrors';
import {resultsByClass} from './assessment/resultsByClass';
import {currentResults} from './assessment/currentResults';
import {UncertainResultWrite,summarizeReceipts} from './assessment/uncertainWrite';
import {usePhone} from './components/usePhone';
import type {PrintFor,ClassView} from './resultsTypes';
import {useEffect,useMemo,useRef,useState} from 'react';
import {Card,PageShell,ActionButton,Notice,Select} from '../../general-components';
import {useCurrentSession,type SessionRecord} from '../../app/hooks/useCurrentSession';
import {useAuth} from '../../app/providers/AuthContext';
import {sessionsApi} from '../../lib/serverApi';
import {verifiedReportCardMap} from '../../workflows/swimming/report-cards/verifiedForms';
import {registerWorkspaceClass,usePrivateWorkspace} from '../../app/providers/PrivateWorkspaceContext';
import type {RecordHandle} from '../../platform/private-workspace';
import * as api from '../../lib/api/results/results';
import {getScopedKey} from '../../lib/storage/storageScope';
import {loadExportCourses,loadRegistry,saveRegistry,registryOwnerGuard,newRegistry,recoverRegistry,courseSourceId,type ExportCourse} from './adapters/deviceExport';
import {loadRostersFromWorkspace} from '../../shared/rosters/privateRoster';
import {resolveLocalIdentities,bindLocalAlias,localNamesFromPackage,projectPrivateRoster,type LocalIdentity} from './identity/identity';
import {openAttendancePrintWindow} from '../../workflows/swimming/print/attendance/openAttendancePrintWindow';
import {CURRENT_CURRICULUM_VERSION} from '../../workflows/swimming/curriculum/results/translate';
import type {AttendancePrintItem,CompletedPrintOptions} from '../../workflows/swimming/print/attendance/types';
import {compareStudentNames} from '../../shared/students/compareStudentNames';
import {inputClass,selectClass} from '../../shared/components/formStyles';
import {buildBatch,buildCompletedBatch,buildCompletedClass,buildReportCards,type CompletedClassInput,type PrintBatch} from './printing/completedPrint';
import {buildReportCardHtml,printReportCards,reportCardMap} from '../../workflows/swimming/report-cards/reportCards';
import {RecordValue,StudentProgressModal} from './modals/StudentProgressModal';
import {ResultsClassCard,type ClassCardSwimmer} from './components/ResultsClassCard';
import {findOddities,planOddityFix,loadIgnoredOddities,saveIgnoredOddities,type FixContext,type FixDirection,type FixPlan,type Oddity} from './assessment/oddities';
import {ReportCardOdditiesModal,type OdditiesInstructorGroup} from './modals/ReportCardOdditiesModal';
import {PrintOptionsModal,defaultPrintChoices,type PrintChoices,type PrintTarget} from './modals/PrintOptionsModal';
import {loadCardAlign} from './printing/cardAlign';
import {MarkReportCardModal,type MarkNav,type MarkSaveResult} from './modals/MarkReportCardModal';
import {formatLessonDate,type AttendanceStatus,type AttendanceTapResult} from './components/AttendanceDays';
import {buildSessionTitle} from '../../shared/session/sessionTitle';
import {WEB_MARKING_ENABLED,currentCardTicks,type CardMarkPlan} from './assessment/cardMarking';
import {findCurriculumLevel} from '../../workflows/swimming/curriculum/planning/lessonSkills';
import {describeOutcome,hasCurriculumSkills,hasOutcome,outcomeOf} from './assessment/outcomes';
import {ResultsReadGuard,assignmentKey,snapshotWithout,withoutClasses} from '../../state/api/results/resultsReads';
/** New marks, attendance and fixes save in the current curriculum version; older results are translated when read (see translate.ts). */
const V=CURRENT_CURRICULUM_VERSION;
export function SupervisorResults(){
 const {session,loading,detail}=useCurrentSession({include:'results'});const {isGuest,user,capabilities}=useAuth();
 return <PageShell>{isGuest?<Notice>Guest packages are import-only. Sign in to review submitted results.</Notice>:loading?<p>Loading session…</p>:session?<ResultsView key={`${user?.id}:${session.id}`} session={session} supervisor newMode={!!capabilities} takeResults={detail?.takeResults}/>:<p>Select a session to view results.</p>}</PageShell>;
}
/** `ownClassIds` narrows the page to those classes: the Instructor view passes the classes linked to the signed-in account, so a supervisor in Instructor view sees only their own. */
type ResultsViewProps = {session:SessionRecord;takeResults?:()=>api.ResultsOpening|undefined;supervisor?:boolean;ownClassIds?:string[];newMode?:boolean;onUploadCsv?:(done:()=>void)=>void};
export function ResultsView(props:ResultsViewProps){
 const workspace=usePrivateWorkspace();
 if(workspace.isLocked)return <Notice>{workspace.state==="preparing"?"Loading attendance and results…":"Attendance and results are currently unavailable."}</Notice>;
 return <ResultsContent key={getScopedKey(`results:${props.session.id}:${!!props.newMode}`)} {...props}/>;
}
function ResultsContent({session,takeResults,supervisor=false,ownClassIds,onUploadCsv,newMode=false}:ResultsViewProps){
 const workspace=usePrivateWorkspace();
 const [registry,setRegistry]=useState<api.ResultRegistry|null>(null),[data,setData]=useState<api.Results|null>(null);
 const [identities,setIdentities]=useState<LocalIdentity[]>([]),[grants,setGrants]=useState<api.ResultGrant[]>([]);
 const [instructorFilter,setInstructorFilter]=useState(''),[serviceFilter,setServiceFilter]=useState(''),[search,setSearch]=useState('');
 const [open,setOpen]=useState<{classId:string;enrollmentId:string}|null>(null),[marking,setMarking]=useState<{classId:string;enrollmentId:string}|null>(null),[printReport,setPrintReport]=useState<PrintBatch<unknown>|null>(null);
 const [printFor,setPrintFor]=useState<PrintFor|null>(null),[printChoices,setPrintChoices]=useState<PrintChoices>(defaultPrintChoices);
 const [error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(true),[rosterWarning,setRosterWarning]=useState('');
 const [staleFixClasses,setStaleFixClasses]=useState<string[]>([]);
 const [choices,setChoices]=useState<Record<string,string>>({});const mounted=useRef(true),working=useRef(false);
 // Guards of every read below (account, role, session, dataset, assignment, class): see state/api/results/resultsReads.ts. Holds no data.
 const guardRef=useRef<ResultsReadGuard|null>(null);if(!guardRef.current)guardRef.current=new ResultsReadGuard({supervisor,sessionId:session.id},ownClassIds);
 const guard=guardRef.current;guard.configure({supervisor,sessionId:session.id},ownClassIds);
 const privateEpoch=useRef(0);const uncertainWrite=useRef(new UncertainResultWrite());
 const pendingHandle=useRef<RecordHandle|null>(null);
 const writeTail=useRef(Promise.resolve()),workspaceRef=useRef(workspace.workspace);
 workspaceRef.current=workspace.workspace;
 const [review,setReview]=useState<{handle:RecordHandle;operations:api.ResultOperation[]}|null>(null);
 // Only one request owns the encrypted edit and uncertain retry state at a time.
 function protectedSend(operations:api.ResultOperation[]){
  const first=operations[0],epoch=privateEpoch.current;
  if(!first)throw new Error('No results to submit.');
  const ticket=guard.beginClass(first.classId,first.datasetId);
  const checkAccess=()=>{
   const reg=registryRef.current;
   if(!mounted.current||epoch!==privateEpoch.current||workspace.workspace!==workspaceRef.current||
      !guard.admitsClassRead(ticket,reg&&{datasetId:reg.datasetId,classIds:reg.courses.map(c=>c.classId)})||
      operations.some(op=>op.classId!==first.classId||op.sessionId!==session.id||op.datasetId!==first.datasetId||
       !reg?.courses.some(c=>c.classId===op.classId&&c.swimmers.some(s=>s.enrollmentId===op.enrollmentId))))
    throw new Error('The class is no longer available.');
  };
  const send=async()=>{
   checkAccess();
   let handle=pendingHandle.current;
   if(!handle){
    registerWorkspaceClass(session.id,first.classId);
    handle=await workspace.putPendingEdit({workId:first.classId,editId:crypto.randomUUID(),revision:1,value:{kind:'results',operations}});
    checkAccess();
    pendingHandle.current=handle;
   }
   let response:{receipts:api.ResultReceipt[]};
   try{response=await uncertainWrite.current.send(operations,ops=>api.submitResults(session.id,ops));}
   catch(error){
    if(error instanceof api.ResultRequestError&&error.status>=400&&error.status<500)pendingHandle.current=null;
    if(denied(error)&&mounted.current&&epoch===privateEpoch.current)clearPrivateView();
    throw error;
   }
   const summary=summarizeReceipts(response.receipts,operations);
   if(!summary.complete)throw new Error('The save response was incomplete. Review the pending edit before retrying.');
   pendingHandle.current=null;
   if(summary.delivered)await workspace.discardRecord(handle);
   return response;
  };
  const result=writeTail.current.then(send);
  writeTail.current=result.then(()=>{},()=>{});
  return result;
 }
 async function reviewPending(handle:RecordHandle){
  if(!guard.admits(handle.workId)||!registryRef.current?.courses.some(c=>c.classId===handle.workId))throw new Error('The class is no longer available.');
  registerWorkspaceClass(session.id,handle.workId);
  const saved=await workspace.loadRoster<{kind?:string;operations?:api.ResultOperation[]}>(handle);
  if(saved.kind!=='results'||!Array.isArray(saved.operations)||!saved.operations.length||saved.operations.some(o=>o.classId!==handle.workId||o.sessionId!==session.id||!guard.admits(o.classId)||!registryRef.current?.courses.some(c=>c.classId===o.classId&&c.swimmers.some(s=>s.enrollmentId===o.enrollmentId))))throw new Error('This pending edit is no longer available for the current classes.');
  setReview({handle,operations:saved.operations});
 }
 async function saveReviewed(){
  if(!review)return;
  if(review.operations.some(o=>!guard.admits(o.classId)||!registryRef.current?.courses.some(c=>c.classId===o.classId&&c.swimmers.some(s=>s.enrollmentId===o.enrollmentId))))throw new Error('Access to this pending edit has changed.');
  const response=await api.submitResults(session.id,review.operations);
  const summary=summarizeReceipts(response.receipts,review.operations);
  if(!summary.delivered)throw new Error('Some edits were not accepted. Review current results before retrying.');
  await workspace.discardRecord(review.handle);setReview(null);
  if(summary.pending)setNotice('Submitted reviewed edits. Some changes need supervisor review.');
  if(pendingHandle.current?.id===review.handle.id){pendingHandle.current=null;uncertainWrite.current=new UncertainResultWrite();}
 }
 const displayKey=getScopedKey(`result-display-package:${session.id}`);
 const imports=useRef<unknown[]>([]);
 const [cleanupCopy,setCleanupCopy]=useState<string|null>(null);
 function legacyPackages(text:string|null):unknown[]{
  if(!text)return [];
  const parsed:unknown=JSON.parse(text);
  return Array.isArray(parsed)?parsed:[parsed];
 }
 function removeReviewedCopy(){
  if(!cleanupCopy||getScopedKey(`result-display-package:${session.id}`)!==displayKey)return;
  if(!window.confirm("Remove this session’s matching class packages from browser storage? Keep your original files to reload names after leaving Results."))return;
  if(localStorage.getItem(displayKey)!==cleanupCopy)throw new Error("Saved packages changed. Reload and review the files again.");
  localStorage.removeItem(displayKey);
  setCleanupCopy(null);
 }
 async function refresh(ticket=guard.begin()){
  const epoch=privateEpoch.current;
  const live=()=>mounted.current&&epoch===privateEpoch.current&&guard.live(ticket);
  // Skip the discarded StrictMode mount before preparing a private registry.
  if(newMode){await Promise.resolve();if(!live()||!guard.isLatest(ticket))return;}
  const opening=newMode&&supervisor&&!ownClassIds?takeResults?.():undefined;
  const [all,g]=await Promise.all([opening?.registry??api.fetchResultRegistry(session.id),supervisor&&!newMode?api.fetchResultGrants(session.id):Promise.resolve({grants:[]})]);
  if(newMode&&(!live()||!guard.isLatest(ticket)))return;
  if(newMode&&all&&all.sessionId!==session.id)throw new Error('The session changed. Refresh and try again.');
  const r=all&&ownClassIds?{...all,courses:all.courses.filter(c=>ownClassIds.includes(c.classId))}:all;
  // A class revoked while this load was on its way is not shown (see state/api/results/resultsReads.ts).
  const shown=(x:api.ResultRegistry|null)=>{const drop=guard.revoked(ticket);return x&&drop.size?{...x,courses:withoutClasses(x.courses,drop)}:x;};
  if(live()){setRegistry(shown(r));setGrants(g.grants);}
  const classIds=[...new Set((r?.courses??[]).map(c=>c.classId))];
  const canRead=(id:string)=>live()&&guard.isLatest(ticket)&&guard.admits(id);
  const [d,roster]=await Promise.all([
   r&&newMode?currentResults(session.id,r.datasetId,classIds,canRead,opening?.current):resultsByClass(session.id,classIds),
   r&&newMode&&classIds.some(canRead)?loadRostersFromWorkspace({sessionId:session.id,workspace}):null,
  ]);
  if(!live()||newMode&&!guard.isLatest(ticket))return;
  let resolved:LocalIdentity[]=[],warning='';
  let visibleRegistry=r;
  if(r&&newMode){
   const projection=projectPrivateRoster(roster?.students??[],shown(r)!,workspace.isLocked);
   visibleRegistry=projection.registry;resolved=projection.identities;warning=projection.warning;
  }
  if(r&&!newMode){try{const courses=await loadExportCourses(session,!supervisor);if(supervisor)await recoverRegistry(session.id,courses);resolved=await resolveLocalIdentities(session.id,courses,r)}catch(e){warning=`Load this session’s class package below to resolve names. ${errorMessage(e)}`;}
   for(const pkg of [...imports.current].reverse()){
    try{const imported=localNamesFromPackage(pkg,r);resolved.push(...imported.filter(i=>!resolved.some(j=>j.enrollmentId===i.enrollmentId)));}
    catch{warning='Load a current class package.';}
   }
  }
  if(!mounted.current||epoch!==privateEpoch.current||!guard.claim(ticket))return;const admitted=shown(visibleRegistry);setReview(current=>current&&current.operations.some(op=>!admitted?.courses.some(c=>c.classId===op.classId&&c.swimmers.some(swimmer=>swimmer.enrollmentId===op.enrollmentId)))?null:current);setRegistry(admitted);setData(snapshotWithout(d,guard.revoked(ticket)));setStaleFixClasses([]);setGrants(g.grants);setIdentities(resolved);setRosterWarning(warning);
 }
 useEffect(()=>{mounted.current=true;const ticket=guard.begin();void refresh(ticket).catch(e=>{if(mounted.current&&guard.live(ticket)&&guard.isLatest(ticket)){setError(errorMessage(e));if(denied(e))clearPrivateView()}}).finally(()=>{if(mounted.current&&guard.isLatest(ticket))setBusy(false)});return()=>{mounted.current=false}},[session.id,supervisor,newMode,workspace.isLocked]);
 function clearPrivateView(){
  privateEpoch.current++;guard.begin();
  registryRef.current=null;dataRef.current=null;pendingHandle.current=null;uncertainWrite.current=new UncertainResultWrite();
  setRegistry(null);setData(null);setGrants([]);setIdentities([]);setReview(null);setOpen(null);setMarking(null);
  setPrintFor(null);setPrintReport(null);setOddityOpen(false);setRosterWarning('');setNotice('');setChoices({});
  setSearch('');setInstructorFilter('');setServiceFilter('');setBusy(false);
 }
 const denied=(e:unknown)=>newMode&&e instanceof api.ResultRequestError&&(e.status===401||e.status===403);
 // Printing changes nothing on the server, so it skips the reload that follows every other action.
 async function run(action:()=>Promise<void>,reload=true){if(working.current)return;working.current=true;setBusy(true);setError('');setNotice('');let ticket=guard.begin();try{await action();if(reload)await refresh(ticket)}catch(e){const current=guard.live(ticket)&&guard.isLatest(ticket);if(mounted.current&&current){setError(errorMessage(e));if(denied(e))clearPrivateView();}if(e instanceof api.ResultRequestError&&e.status===409&&current){ticket=guard.begin();await refresh(ticket).catch(()=>{})}}finally{working.current=false;if(mounted.current&&guard.isLatest(ticket))setBusy(false)}}
 const localFor=(id:string)=>{const matches=identities.filter(i=>i.enrollmentId===id);return matches.length===1?matches[0]:undefined};
 const nameFor=(id:string)=>localFor(id)?.name??`Unresolved student (${id.slice(0,8)})`;
 // List swimmers in the blank-sheet order so row N is the same swimmer on blank and completed sheets.
 const byName=<T,>(items:T[],enrollmentId:(item:T)=>string)=>items.map(item=>({item,name:nameFor(enrollmentId(item))})).sort(compareStudentNames).map(({item})=>item);
 const infoBySource=useMemo(()=>{const map=new Map<string,ExportCourse>();for(const i of identities){const key=newMode?registry?.courses.find(c=>c.swimmers.some(s=>s.enrollmentId===i.enrollmentId))?.sourceId:courseSourceId(session.id,i.course.code);if(!key)continue;if(!map.has(key))map.set(key,i.course);}return map;},[identities,session.id,newMode,registry]);
 const classes:ClassView[]=(registry?.courses??[]).map(course=>{const info=infoBySource.get(course.sourceId),code=info?.code??course.sourceId.split(':course:').pop()??course.sourceId;
  return {course,info,code,serviceName:info?.name??'',title:info?`${info.name} : ${info.startTime}`:`Class ${code}`,instructor:info?.instructor||session.instructors.find(i=>i.id===course.instructorId)?.name||'Unassigned'};})
  .sort((a,b)=>(a.info?.startTime??'').localeCompare(b.info?.startTime??'')||a.code.localeCompare(b.code));
 const instructorOptions=[...new Set(classes.map(c=>c.instructor))].sort((a,b)=>a.localeCompare(b));
 const serviceOptions=[...new Set(classes.map(c=>c.serviceName).filter(Boolean))].sort((a,b)=>a.localeCompare(b));
 // On a phone an instructor sees only their own classes and no filters, so whatever was chosen on a wider screen no longer applies.
 const phone=usePhone(),noFilters=phone&&!supervisor,instructorChoice=noFilters?'':instructorFilter,serviceChoice=noFilters?'':serviceFilter,query=noFilters?'':search.trim().toLowerCase();
 const visible=classes.filter(c=>(!instructorChoice||c.instructor===instructorChoice)&&(!serviceChoice||c.serviceName===serviceChoice)&&(!query||c.code.toLowerCase().includes(query)||c.course.swimmers.some(s=>nameFor(s.enrollmentId).toLowerCase().includes(query))));
 const records=data?.records??[];
 const recordById=useMemo(()=>new Map(records.map(r=>[r.recordId,r])),[records]);
 const progress=useMemo(()=>acceptedProgress(records),[records]);
 const attendanceTotals=useMemo(()=>{const map=new Map<string,{present:number;absent:number}>();for(const r of records){if(r.kind!=='attendance'||r.deleted)continue;const t=map.get(r.enrollmentId)??{present:0,absent:0};if(r.payload.status==='present')t.present++;if(r.payload.status==='absent')t.absent++;map.set(r.enrollmentId,t);}return map;},[records]);
 const historyByRecord=useMemo(()=>{const map=new Map<string,api.Results['history']>();for(const h of data?.history??[]){const list=map.get(h.recordId);if(list)list.push(h);else map.set(h.recordId,[h]);}return map;},[data]);
 const attendanceFor=(enrollmentId:string,date:string)=>{const r=recordById.get(`attendance:${enrollmentId}:${date}`);return (!r||r.deleted?'unmarked':r.payload.status??'unmarked') as 'present'|'absent'|'unmarked';};
 const levelFor=(enrollmentId:string)=>{const local=localFor(enrollmentId);return local?findCurriculumLevel(local.level)?.id:undefined;};
 // A swimmer can be marked when the name and a level with skills resolve; otherwise there is no card to mark.
 const canMark=(enrollmentId:string)=>{const level=levelFor(enrollmentId);return !!level&&hasCurriculumSkills(level);};
 // Active swimmers with at least one box ticked on their own level's card, for the per-class line.
 /** Why a swimmer has no report card to print (empty when there is one). */
 const noCardReason=(enrollmentId:string)=>{const local=localFor(enrollmentId);if(!local)return 'Name not resolved yet';const level=findCurriculumLevel(local.level);if(!level)return `“${local.level}” is not a supported curriculum level`;return reportCardMap(level.id)?'':`No report card scan for ${level.id} yet`;};
 const markedSwimmers=useMemo(()=>{
  const out=new Set<string>();if(!WEB_MARKING_ENABLED||!registry)return out;
  const byEnrollment=new Map<string,api.ResultRecord[]>();for(const r of records){const list=byEnrollment.get(r.enrollmentId);if(list)list.push(r);else byEnrollment.set(r.enrollmentId,[r]);}
  // A completion override counts as a mark: it changes what the card prints.
  for(const c of registry.courses)for(const s of c.swimmers){if(s.active===false)continue;const level=levelFor(s.enrollmentId),mine=byEnrollment.get(s.enrollmentId);if(level&&mine&&(currentCardTicks(mine,level,V,{classId:c.classId,enrollmentId:s.enrollmentId}).size>0||hasOutcome(outcomeOf(mine,s.enrollmentId))))out.add(`${c.classId}:${s.enrollmentId}`);}
  return out;
 },[registry,records,identities]);
 const swimmersFor=(c:ClassView):ClassCardSwimmer[]=>byName(c.course.swimmers,s=>s.enrollmentId).map(s=>({enrollmentId:s.enrollmentId,name:nameFor(s.enrollmentId),active:s.active!==false,present:attendanceTotals.get(s.enrollmentId)?.present??0,absent:attendanceTotals.get(s.enrollmentId)?.absent??0,mastered:[...(progress.get(s.enrollmentId)?.values()??[])].filter(n=>n>=3).length,hasMarks:markedSwimmers.has(`${c.course.classId}:${s.enrollmentId}`),unmarkable:!canMark(s.enrollmentId),unresolved:newMode&&!localFor(s.enrollmentId),noCard:noCardReason(s.enrollmentId),outcome:describeOutcome(outcomeOf(records,s.enrollmentId)),attendance:date=>attendanceFor(s.enrollmentId,date)}));
 async function submit(operation:api.ResultOperation,message?:boolean){
  const {receipts}=await (newMode?protectedSend([operation]):api.submitResult(session.id,operation));
  const summary=summarizeReceipts(receipts);
  if(!summary.delivered)throw new Error(receipts[0]?.reason||'Correction rejected');
  if(message!==false)setNotice(summary.pending?'Correction requires supervisor review.':'Saved as a new revision.');
  return receipts[0].status;
 }
 async function correction(record:api.ResultRecord,payload:api.ResultPayload,action:'upsert'|'delete'='upsert'){
  const {revision,deleted:_deleted,success:_success,updatedAt:_updatedAt,...old}=record;
  await submit({...old,operationId:crypto.randomUUID(),baseRevision:revision,action,payload});
  if(newMode)await refreshClass(record.classId);
 }
 async function attendance(view:ClassView,enrollmentId:string,date:string,status:AttendanceStatus){
  const {course}=view;
  if(newMode){
   // Use the same protected queue as the popup. It reports errors on the page
   // and already reconciles this class on conflict, review or refusal.
   const epoch=privateEpoch.current;
   const result=await markAttendanceDay(view,enrollmentId,date,status).catch(()=>undefined);
   if(result==='saved'&&mounted.current&&epoch===privateEpoch.current&&guard.admits(course.classId))setNotice('Saved as a new revision.');
   return;
  }
  if(!registry)throw new Error('Choose a class and lesson date.');
  const recordId=`attendance:${enrollmentId}:${date}`,existing=recordById.get(recordId);
  if(existing)return correction(existing,{status});
  await submit({operationId:crypto.randomUUID(),sessionId:session.id,datasetId:registry.datasetId,classId:course.classId,enrollmentId,recordId,kind:'attendance',action:'upsert',baseRevision:0,lessonDate:date,curriculumVersion:V,payload:{status}});
 }
 const dataRef=useRef<api.Results|null>(null),registryRef=useRef<api.ResultRegistry|null>(null);dataRef.current=data;registryRef.current=registry;
 // The role changed on a mounted view (not a production path: the two pages are separate routes): nothing read for the other role stays.
 const lastSupervisor=useRef(supervisor);
 useEffect(()=>{
  if(lastSupervisor.current===supervisor)return;lastSupervisor.current=supervisor;
  imports.current=[];setCleanupCopy(null);dataRef.current=null;registryRef.current=null;setRegistry(null);setData(null);setGrants([]);setIdentities([]);setRosterWarning('');setOpen(null);setMarking(null);setPrintFor(null);setBusy(true);
 },[supervisor]);
 useEffect(()=>workspace.onClear(()=>{imports.current=[];setCleanupCopy(null);setIgnoredOddities(new Set());clearPrivateView();}),[workspace.onClear,workspace.workspace,newMode]);
 // Reset on revocation: a class that leaves the instructor's assigned classes disappears from the view at once, with what was read for it.
 const assignedKey=assignmentKey(ownClassIds),lastAssigned=useRef(assignedKey);
 useEffect(()=>{
  if(lastAssigned.current===assignedKey)return;lastAssigned.current=assignedKey;
  setReview(current=>current&&current.operations.some(op=>!guard.admits(op.classId))?null:current);
  const drop=new Set((registryRef.current?.courses??[]).map(c=>c.classId).filter(id=>!guard.admits(id)));if(!drop.size)return;
  const removed=new Set((registryRef.current?.courses??[]).filter(c=>drop.has(c.classId)).flatMap(c=>c.swimmers.map(swimmer=>swimmer.enrollmentId)));
  setIdentities(items=>items.filter(item=>!item.enrollmentId||!removed.has(item.enrollmentId)));setPrintReport(null);setOddityOpen(false);setChoices({});
  const reg=registryRef.current;if(reg){registryRef.current={...reg,courses:withoutClasses(reg.courses,drop)};setRegistry(registryRef.current);}
  const d=dataRef.current;if(d){dataRef.current=snapshotWithout(d,drop);setData(dataRef.current);}
  setOpen(o=>o&&drop.has(o.classId)?null:o);setMarking(m=>m&&drop.has(m.classId)?null:m);setPrintFor(p=>{if(!p)return null;if(p.kind!=='batch')return drop.has(p.classId)?null:p;const classIds=p.classIds.filter(id=>!drop.has(id));return classIds.length?{...p,classIds}:null;});
 },[assignedKey]);
 /** Replaces one class's slice of the page data with a fresh fetch of just that class (the rest stays as it is). */
 async function refreshClass(classId:string,afterFix=false){
  if(newMode&&(!mounted.current||!guard.admits(classId)||!registryRef.current?.courses.some(c=>c.classId===classId)))return;
  const ticket=guard.beginClass(classId,registryRef.current?.datasetId);
  let part:api.Results;
  try{part=await api.fetchResults(session.id,classId)}catch(e){if(mounted.current&&denied(e)&&guard.admitsClassRead(ticket,registryRef.current&&{datasetId:registryRef.current.datasetId,classIds:registryRef.current.courses.map(c=>c.classId)}))clearPrivateView();throw e;}
  const d=dataRef.current;if(!mounted.current||!d)return;
  const reg=registryRef.current;if(!guard.admitsClassRead(ticket,reg&&{datasetId:reg.datasetId,classIds:reg.courses.map(c=>c.classId)}))return;
  const next:api.Results={...d,records:[...d.records.filter(r=>r.classId!==classId),...part.records],conflicts:[...d.conflicts.filter(c=>c.operation.classId!==classId),...part.conflicts],history:[...d.history.filter(h=>h.record.classId!==classId),...part.history]};
  dataRef.current=next;setData(next);
  if(afterFix)setStaleFixClasses(ids=>ids.filter(id=>id!==classId));
 }
 /** One small request for one tap. The accepted receipt is applied to the page data directly, so the card counts and the inline select agree without a reload. */
 async function sendAttendance(course:api.ResultCourse,enrollmentId:string,date:string,status:AttendanceStatus):Promise<AttendanceTapResult>{
  const reg=registryRef.current;if(!reg)throw new Error('Choose a class and lesson date.');
  if(newMode&&!localFor(enrollmentId))throw new Error('Resolve the swimmer’s name before marking attendance.');
  const recordId=`attendance:${enrollmentId}:${date}`,existing=dataRef.current?.records.find(r=>r.recordId===recordId);
  if((!existing||existing.deleted?'unmarked':existing.payload.status??'unmarked')===status)return 'saved';
  let operation:api.ResultOperation;
  if(existing){const {revision,deleted:_deleted,success:_success,updatedAt:_updatedAt,...old}=existing;operation={...old,operationId:crypto.randomUUID(),baseRevision:revision,action:'upsert',payload:{status}};}
  else operation={operationId:crypto.randomUUID(),sessionId:session.id,datasetId:reg.datasetId,classId:course.classId,enrollmentId,recordId,kind:'attendance',action:'upsert',baseRevision:0,lessonDate:date,curriculumVersion:V,payload:{status}};
  const ticket=guard.beginClass(course.classId,reg.datasetId);
  let receipt:api.ResultReceipt|undefined;
  try{receipt=(await (newMode?protectedSend([operation]):api.submitResult(session.id,operation))).receipts[0];}
  catch(e){if(mounted.current&&denied(e)&&guard.admits(course.classId))clearPrivateView();if(e instanceof api.ResultRequestError&&e.status===409)await refreshClass(course.classId).catch(()=>{});throw e;}
  if(receipt?.status==='pending_review'){await refreshClass(course.classId).catch(()=>{});return 'review';}
  if(!receipt||!['accepted','already_accepted'].includes(receipt.status)){await refreshClass(course.classId).catch(()=>{});throw new Error(receipt?.reason==='temporarily_unavailable'?api.RESULTS_UNAVAILABLE:receipt?.reason==='unauthorized_or_invalid'?'not allowed or no longer valid':receipt?.reason||'Attendance was not saved');}
  const d=dataRef.current;
  if(d&&mounted.current&&guard.admitsClassRead(ticket,registryRef.current&&{datasetId:registryRef.current.datasetId,classIds:registryRef.current.courses.map(c=>c.classId)})){
   // Receipts omit the server timestamp. Load the authoritative history on opening progress.
   const revision=receipt.revision||operation.baseRevision+1;
   if(d.records.some(r=>r.recordId===recordId&&r.revision>=revision))return 'saved';
   const saved:api.ResultRecord={...operation,revision,deleted:false,success:existing?.success??false,updatedAt:''};
   const next={...d,records:[...d.records.filter(r=>r.recordId!==recordId),saved],
    conflicts:d.conflicts.map(c=>c.operation.recordId===recordId?{...c,current:saved}:c)};
   dataRef.current=next;setData(next);
  }
  return 'saved';
 }
 // The initial private read intentionally omits history. A class detail
 // response includes every revision, so later swimmers share the same read.
 const needsHistory=!!open&&records.some(r=>r.enrollmentId===open.enrollmentId&&(
  r.kind==='attendance'&&r.updatedAt===''||newMode&&!historyByRecord.get(r.recordId)?.some(h=>h.revision===r.revision)));
 useEffect(()=>{
  if(!open||!needsHistory)return;
  void run(()=>refreshClass(open.classId),false);
 },[open,needsHistory]);
 // Taps on one day are sent one after the other, each with the revision the previous one produced; taps that arrive meanwhile are folded into one send of the latest choice.
 const attendanceQueue=useRef(new Map<string,{want:AttendanceStatus;waiters:{ok:(r:AttendanceTapResult)=>void;fail:(e:unknown)=>void}[]}>());
 function queueAttendance(course:api.ResultCourse,enrollmentId:string,date:string,status:AttendanceStatus){
  const key=`attendance:${enrollmentId}:${date}`;
  return new Promise<AttendanceTapResult>((ok,fail)=>{
   const waiting=attendanceQueue.current.get(key);
   if(waiting){waiting.want=status;waiting.waiters.push({ok,fail});return;}
   const entry={want:status,waiters:[{ok,fail}]};attendanceQueue.current.set(key,entry);
   void(async()=>{
    while(entry.waiters.length){
     const want=entry.want,batch=entry.waiters;entry.waiters=[];
     try{const out=await sendAttendance(course,enrollmentId,date,want);batch.forEach(w=>w.ok(out));}catch(e){batch.forEach(w=>w.fail(e));}
    }
    attendanceQueue.current.delete(key);
   })();
  });
 }
 async function reconcile(identity:LocalIdentity){
  if(!registry||identity.ambiguous)throw new Error('Indistinguishable duplicate entries must be corrected in the source roster first.');
  const saved=registry.courses.find(c=>c.sourceId===courseSourceId(session.id,identity.course.code));
  if(!saved)throw new Error('Share this new class first to register its identity.');
  const checkOwner=registryOwnerGuard();
  const choice=choices[identity.matchKey];if(!choice)throw new Error('Choose an existing enrollment or explicitly create a new enrollment.');
  let sourceId:string;
  if(choice==='new'){sourceId=crypto.randomUUID();await api.putResultRegistry({...registry,courses:registry.courses.map(c=>c===saved?{...c,swimmers:[...c.swimmers,{sourceId,enrollmentId:crypto.randomUUID(),matchKey:identity.matchKey}]}:c)});}
  else{const prior=saved.swimmers.find(s=>s.enrollmentId===choice);if(!prior)throw new Error('The selected enrollment changed. Refresh and review again.');sourceId=prior.sourceId;await api.reconcileResultIdentity(session.id,{courseId:saved.sourceId,swimmerId:sourceId,enrollmentId:prior.enrollmentId,matchKey:identity.matchKey});}
  checkOwner();
  const local=loadRegistry(session.id)??{...newRegistry(session.id),datasetId:registry.datasetId};saveRegistry(bindLocalAlias(local,identity,sourceId));
 }
 async function importNames(file:File){
  if(!registry||newMode)return;
  if(file.size>10*1024*1024)throw new Error('Package exceeds 10 MB.');
  const epoch=privateEpoch.current;
  const text=await file.text();
  if(!mounted.current||epoch!==privateEpoch.current||registryRef.current!==registry||getScopedKey(`result-display-package:${session.id}`)!==displayKey)return;
  const pkg:unknown=JSON.parse(text),names=localNamesFromPackage(pkg,registry);
  if(!names.length)throw new Error('No registered swimmers matched this package.');
  imports.current.push(pkg);
  setIdentities(items=>[...names,...items.filter(item=>!names.some(name=>name.enrollmentId===item.enrollmentId))]);setRosterWarning('');setCleanupCopy(null);
  // Offer removal only after every saved package has an exact re-import.
  try{
   const stored=localStorage.getItem(displayKey),saved=legacyPackages(stored);
   const uploaded=new Set(imports.current.map(item=>JSON.stringify(item)));
   if(saved.length&&saved.every(item=>uploaded.has(JSON.stringify(item))))setCleanupCopy(stored);
  }catch{/* An unreadable legacy copy must stay untouched. */}
 }

 // Instructor by instructor, each instructor's classes in time order, like the deck schedule.
 const byInstructor=(targets:ClassView[])=>[...targets].sort((a,b)=>a.instructor.localeCompare(b.instructor)||(a.info?.startTime??'').localeCompare(b.info?.startTime??'')||a.code.localeCompare(b.code));
 const completedInput=(c:ClassView,d:api.Results):CompletedClassInput&{label:string}=>({course:c.course,instructor:c.instructor,data:d,label:`${c.code} ${c.title} (${c.instructor})`,swimmers:byName(c.course.swimmers.filter(s=>s.active!==false),s=>s.enrollmentId).map(s=>({enrollmentId:s.enrollmentId,local:localFor(s.enrollmentId)}))});
 /** One class prints or explains why not; several classes print every ready class and list the rest. */
 async function printCompleted(targets:ClassView[],title:string,batchJob=true,options?:CompletedPrintOptions){
  setPrintReport(null);
  if(!registry||!data)throw new Error('Choose a registered class.');
  let rosters:AttendancePrintItem[];
  if(!batchJob)rosters=buildCompletedClass(completedInput(targets[0],data),options);
  else{
   const batch=buildCompletedBatch(byInstructor(targets).map(c=>completedInput(c,data)),options);setPrintReport(batch);
   if(!batch.items.length)throw new Error('None of these classes can print yet. The reasons are listed below.');
   rosters=batch.items;
  }
  const popup=openAttendancePrintWindow(title);if(!popup)throw new Error('Allow popups to print completed sheets.');
  const {printAttendanceHtml}=await import('../../workflows/swimming/print/attendance/printAttendanceHtml');
  const result=await printAttendanceHtml({session:buildSessionTitle(session,null),title,rosters},popup);
  if(result.status==='failed')throw result.error;if(result.status==='popup-blocked')throw new Error('Allow popups to print completed sheets.');
 }
 const sessionLabel=[session.session_season,session.session_year].filter(Boolean).join(' ');
 /** Report cards print every swimmer who can be printed and list the rest (unresolved conflicts still refuse a class); `only` prints one swimmer's card from a popup. */
 async function printCards(targets:ClassView[],title:string,batchJob:boolean,only?:string,pre?:{popup:Window|null;data:api.Results},content=printChoices.report){
  setPrintReport(null);
  const printData=pre?.data??data;
  if(!registry||!printData)throw new Error('Choose a registered class.');
  const popup=pre?pre.popup:openAttendancePrintWindow(title);if(!popup)throw new Error('Allow popups to print report cards.');
  try {
  const printEpoch=privateEpoch.current;
  let mapForLevel:((level:string)=>ReturnType<typeof reportCardMap>)|undefined;
  if(newMode){
   const current=await sessionsApi.current(session.id);
   const forms=await api.fetchReportCardForms(current.session.program_id);
   if(!mounted.current||privateEpoch.current!==printEpoch||workspace.isLocked||targets.some(c=>!guard.admits(c.course.classId)))throw new Error('The workspace or class access changed. Refresh and retry printing.');
   mapForLevel=(level)=>verifiedReportCardMap(current.session.program_id,V,forms.forms,level);
  }
  const input=(c:ClassView)=>{const base=completedInput(c,printData);return {...base,session:sessionLabel,curriculumVersion:V,mapForLevel,swimmers:only?base.swimmers.filter(s=>s.enrollmentId===only):base.swimmers};};
  let cards;
  if(!batchJob){const one=input(targets[0]),built=buildReportCards(one);cards=built.items;if(built.skippedSwimmers.length)setPrintReport({items:[],printed:[one.label],skipped:[],swimmers:[{label:one.label,skipped:built.skippedSwimmers}]});}
  else{const batch=buildBatch(byInstructor(targets).map(input),buildReportCards);setPrintReport(batch);if(!batch.items.length)throw new Error('None of these classes can print yet. The reasons are listed below.');cards=batch.items;}
  await printReportCards(buildReportCardHtml(cards,{paper:content.paper,highlight:content.highlight,frontPage:content.frontPage,checkMarks:content.checkMarks,align:content.paper==='preprinted'?loadCardAlign():undefined,imageBase:`${window.location.origin}/report-cards/`,title}),popup);
  } catch (error) { if (newMode) popup.close(); throw error; }
 }
 const printTargets=(p:PrintFor)=>p.kind==='batch'?classes.filter(c=>p.classIds.includes(c.course.classId)):classes.filter(c=>c.course.classId===p.classId);
 /** The popup's Print click: the print window opens inside it (before any await); the popup closes when the job went through and shows the error otherwise. */
 async function printJob(p:PrintFor,choices:PrintChoices){
  const targets=printTargets(p);let ok=false;
  await run(async()=>{
   const batch=p.kind==='batch',label=p.kind==='batch'?p.label:targets[0]?.code??'';
   if(choices.tab==='attendance'&&p.kind!=='student')await printCompleted(targets,`Completed sheet${batch?'s':''} – ${label}`,batch,choices.attendance);
   else await printCards(targets,`Report card${p.kind==='student'?'':'s'} – ${p.kind==='student'?nameFor(p.enrollmentId):label}`,batch,p.kind==='student'?p.enrollmentId:undefined,undefined,choices.report);
   ok=true;
  },false);
  if(ok&&mounted.current)setPrintFor(null);
 }
 // Report card oddities: same-wording must-sees ticked for one skill but not another, per swimmer and class.
 const oddityKey=getScopedKey(`results-oddities-ignored:${session.id}`);
 const [ignoredOddities,setIgnoredOddities]=useState<Set<string>>(()=>loadIgnoredOddities(oddityKey)),[oddityOpen,setOddityOpen]=useState(false);
 const planOwners=useRef(new WeakMap<FixPlan,{oddity:Oddity;name:string}>());
 const oddityGroups=useMemo<OdditiesInstructorGroup[]>(()=>{
  const out:OdditiesInstructorGroup[]=[];
  for(const c of byInstructor(classes)){
   const swimmers=byName(c.course.swimmers.filter(s=>s.active!==false),s=>s.enrollmentId).map(s=>({enrollmentId:s.enrollmentId,name:nameFor(s.enrollmentId),oddities:findOddities(records,{classId:c.course.classId,enrollmentId:s.enrollmentId,curriculumVersion:V})})).filter(s=>s.oddities.length);
   if(!swimmers.length)continue;
   let g=out.find(x=>x.instructor===c.instructor);if(!g){g={instructor:c.instructor,classes:[]};out.push(g);}
   g.classes.push({classId:c.course.classId,code:c.code,title:c.title,swimmers,needsRefresh:staleFixClasses.includes(c.course.classId)});
  }
  return out;
 },[registry,records,identities,session.id,staleFixClasses]);
 const oddityCount=oddityGroups.flatMap(g=>g.classes.flatMap(c=>c.swimmers.flatMap(s=>s.oddities))).filter(o=>!ignoredOddities.has(o.id)).length;
 const updateIgnored=(id:string,ignore:boolean)=>{const next=new Set(ignoredOddities);if(ignore)next.add(id);else next.delete(id);setIgnoredOddities(next);saveIgnoredOddities(oddityKey,next);};
 const planFix=(oddity:Oddity,direction:FixDirection):FixPlan=>{
  const course=registry?.courses.find(c=>c.classId===oddity.classId);
  const plan=planOddityFix(oddity,records.filter(r=>r.classId===oddity.classId&&r.enrollmentId===oddity.enrollmentId),direction,{sessionId:session.id,datasetId:registry?.datasetId??'',lessonDates:course?.lessonDates??[],curriculumVersion:V,now:()=>new Date().toISOString(),newId:()=>crypto.randomUUID()});
  planOwners.current.set(plan,{oddity,name:nameFor(oddity.enrollmentId)});return plan;
 };
 async function applyFix(plan:FixPlan){
  const owner=planOwners.current.get(plan);let pending=false;
  if(!owner)throw new Error('Preview the fix again.');
  const {classId}=owner.oddity;
  // A new preview generates fresh attempt IDs. Keep it blocked until an authorized read includes this write.
  setStaleFixClasses(ids=>[...ids,classId]);
  try{
   for(const operation of plan.operations)if(await submit(operation,false)==='pending_review')pending=true;
  }catch(e){
   // run handles conflicts with a full refresh and clears the view on denial.
   if(mounted.current&&!denied(e)&&!(e instanceof api.ResultRequestError&&e.status===409)&&guard.admits(classId)&&registryRef.current?.courses.some(c=>c.classId===classId)){
    await refreshClass(classId,true).catch(()=>{});
   }
   throw e;
  }
  const n=plan.operations.length;
  setNotice(`${pending?'Fix submitted for supervisor review':'Fixed'}: ${owner.oddity.label} for ${owner.name} (${n} ${n===1?'change':'changes'})`);
 }
 // Report card marking: the popup plans the attempts; saving submits them one by one like an oddity fix.
 const markContext=(course?:api.ResultCourse):FixContext=>({sessionId:session.id,datasetId:registry?.datasetId??'',lessonDates:course?.lessonDates??[],curriculumVersion:V,now:()=>new Date().toISOString(),newId:()=>crypto.randomUUID()});
 /** Resolves to true when some of the changes need supervisor review. */
 /** One request for all of a swimmer's changes, then a reload of just that class (the server works out each attempt's success, so the saved records are fetched instead of guessed). */
 async function saveMarks(plan:CardMarkPlan,name:string,classId:string){
  let receipts:api.ResultReceipt[];
  // A 409 is reloaded by run(); any other failure may still have saved part of the request, so show what is really saved.
  try{receipts=(await (newMode?protectedSend(plan.operations):api.submitResults(session.id,plan.operations))).receipts;}
  catch(e){if(!newMode&&!(e instanceof api.ResultRequestError&&e.status===409))await refreshClass(classId).catch(()=>{});throw e;}
  await refreshClass(classId);
  const {refused,complete,delivered,pending}=summarizeReceipts(receipts,plan.operations);
  // Only the override refused (not an outage): say so plainly; the popup puts the override back to what is saved.
  if(complete&&refused.length===1&&refused[0].operationId===plan.outcomeOperationId&&refused[0].reason!=='temporarily_unavailable'){
   const others=plan.operations.length>1;
   throw new OutcomeRefused(`${others?`Saved the skill ticks for ${name}, but not the`:`The`} pass or next level choice${others?'':` for ${name} was not saved`}: the server does not accept these choices yet. It needs an update first; ask the site owner.`);
  }
  if(!delivered)throw new Error(refused[0]?.reason==='temporarily_unavailable'?api.RESULTS_UNAVAILABLE:refused[0]?.reason||'Correction rejected');
  setNotice(pending?`Saved marks for ${name}; some changes need supervisor review.`:`Saved marks for ${name}.`);
  return pending;
 }
 const openClass=open?classes.find(c=>c.course.classId===open.classId):undefined;
 const openSwimmer=openClass?.course.swimmers.find(s=>s.enrollmentId===open?.enrollmentId);
 const markClass=marking?classes.find(c=>c.course.classId===marking.classId):undefined;
 const markSwimmer=markClass?.course.swimmers.find(s=>s.enrollmentId===marking?.enrollmentId);
 // Every active swimmer of the class (in the order of the class card) is in the popup; attendance needs no level. A swimmer who left while the popup was open stays on screen until the popup moves on.
 const markNav:MarkNav|undefined=WEB_MARKING_ENABLED&&marking&&markClass?(()=>{const list=swimmersFor(markClass).filter(s=>(s.active&&!s.unresolved)||s.enrollmentId===marking.enrollmentId),i=list.findIndex(s=>s.enrollmentId===marking.enrollmentId),at=(n:number)=>list[n]&&{enrollmentId:list[n].enrollmentId,name:list[n].name};return i<0?undefined:{position:i+1,total:list.length,previous:at(i-1),next:at(i+1)};})():undefined;
 // Keep the named review notice when a submission advances the popup.
 const markGo=(enrollmentId:string,reviewed=false)=>{if(!marking)return;setError('');if(!reviewed)setNotice('');setMarking({classId:marking.classId,enrollmentId});};
 const markingRef=useRef(marking);markingRef.current=marking;
 /** Saves the ticks of the swimmer on screen through the usual planner path; run() handles the error/notice, and only the swimmer's class is reloaded. */
 async function saveMarksFor(plan:CardMarkPlan,name:string,classId:string):Promise<MarkSaveResult>{let out:MarkSaveResult='failed';await run(async()=>{try{out=(await saveMarks(plan,name,classId))?'review':'saved'}catch(e){if(e instanceof OutcomeRefused)out='outcome_refused';throw e;}},false);return out;}
 /** One attendance tap. If the popup has moved on (or closed) by the time it fails, the page says so, because the row that showed it is gone. */
 async function markAttendanceDay(c:ClassView,enrollmentId:string,date:string,status:AttendanceStatus){
  const epoch=privateEpoch.current;
  const reportOnPage=()=>mounted.current&&epoch===privateEpoch.current&&guard.admits(c.course.classId)&&markingRef.current?.enrollmentId!==enrollmentId;
  try{const out=await queueAttendance(c.course,enrollmentId,date,status);if(out==='review'&&reportOnPage())setNotice(`Attendance for ${nameFor(enrollmentId)} on ${formatLessonDate(date)} needs supervisor review.`);return out;}
  catch(e){if(reportOnPage())setError(`Attendance for ${nameFor(enrollmentId)} on ${formatLessonDate(date)} was not saved: ${errorMessage(e)}`);throw e;}
 }
 const markLocal=marking?localFor(marking.enrollmentId):undefined,markLevel=marking?levelFor(marking.enrollmentId):undefined;
 const behindPopup=!!marking||!!printFor;
 const unresolvedConflicts=(data?.conflicts??[]).filter(c=>!c.resolved);
 const codeFor=(classId:string)=>classes.find(c=>c.course.classId===classId)?.code??classId;
 return <Card variant="plain" className="flex min-w-0 flex-col gap-6 [overflow-wrap:anywhere]">
  {/* While the attendance sheet or the marking popup is up, the page behind it cannot be reached (it is rendered in place, not in a portal, so the page content is wrapped and the popups sit beside the wrapper). */}
  <div className="contents" {...(behindPopup?{inert:''}:{})}>
  <h2 className="text-2xl font-semibold">Attendance and results</h2>
  {newMode&&workspace.pendingEditsSummary.items.filter(i=>registry?.courses.some(c=>c.classId===i.workId&&guard.admits(c.classId))).map(item=><div key={item.editId}><p>Pending edit available for review.</p><ActionButton disabled={busy} onClick={()=>void run(()=>reviewPending(item.handle),false)}>Review pending edit</ActionButton></div>)}
  {review&&review.operations.every(op=>guard.admits(op.classId)&&registry?.courses.some(c=>c.classId===op.classId))&&<div role="dialog" aria-label="Review pending results"><h3>Review pending results</h3>{review.operations.map((op,i)=><div key={i}><p>{nameFor(op.enrollmentId)} · {codeFor(op.classId)} · {op.kind} · {op.lessonDate} · {op.action}</p><RecordValue value={op}/></div>)}<ActionButton disabled={busy} onClick={()=>void run(saveReviewed)}>Save reviewed edits</ActionButton><ActionButton disabled={busy} onClick={()=>void run(async()=>{await workspace.discardRecord(review.handle);setReview(null);if(pendingHandle.current?.id===review.handle.id){pendingHandle.current=null;uncertainWrite.current=new UncertainResultWrite();}},false)}>Discard pending edit</ActionButton><ActionButton onClick={()=>setReview(null)}>Close review</ActionButton></div>}
  {!open&&!oddityOpen&&!marking&&!printFor&&error&&<Notice tone="danger" role="alert">{error}</Notice>}{!open&&!oddityOpen&&!marking&&!printFor&&notice&&<Notice role="status">{notice}</Notice>}{rosterWarning&&<Notice>{rosterWarning}</Notice>}
  <div className="flex flex-wrap items-end gap-3 max-md:flex-col max-md:items-stretch">
   <ActionButton className="max-lg:min-h-11 max-md:order-2" disabled={busy} onClick={()=>void run(async()=>{})}>Refresh submissions</ActionButton>
   {onUploadCsv&&<ActionButton className="max-lg:min-h-11 max-md:order-1 max-md:min-h-12 max-md:text-base" variant="primary" disabled={busy} onClick={()=>onUploadCsv(()=>{void run(async()=>{})})}>Upload CSV</ActionButton>}
   {!newMode&&cleanupCopy&&<Notice>All saved class packages for this session match files you loaded. <button type="button" disabled={busy} onClick={()=>void run(async()=>removeReviewedCopy(),false)}>Remove matching browser copies</button></Notice>}
   {/* Without a roster upload of its own (the supervisor page), a phone shows the package picker as a full-width button: the picker itself is invisible on top of it. */}
   {!newMode&&(onUploadCsv?<label className="flex min-w-0 flex-col gap-1 text-sm font-semibold max-md:hidden"><span>Load local class package to resolve names (this view only)</span><input type="file" accept=".json,application/json" aria-label="Load local class package to resolve names (this view only)" disabled={busy||!registry} onChange={e=>{const file=e.target.files?.[0];if(file)void run(()=>importNames(file))}}/></label>
   :<label className={`flex min-w-0 flex-col gap-1 text-sm font-semibold max-md:relative max-md:order-1 max-md:min-h-12 max-md:items-center max-md:justify-center max-md:rounded-2xl max-md:bg-primary max-md:text-base max-md:text-white ${busy||!registry?'max-md:opacity-60':''}`}><span className="max-md:hidden">Load local class package to resolve names (this view only)</span><span aria-hidden="true" className="md:hidden">Upload CSV</span><input type="file" accept=".json,application/json" aria-label="Load local class package to resolve names (this view only)" className="max-md:absolute max-md:inset-0 max-md:h-full max-md:w-full max-md:cursor-pointer max-md:opacity-0" disabled={busy||!registry} onChange={e=>{const file=e.target.files?.[0];if(file)void run(()=>importNames(file))}}/></label>)}
  </div>
  {!registry?<p>{busy?'Loading classes…':newMode?'No classes available for this session.':'No registered tablet identities yet. Start authenticated sharing in Device Exports.'}</p>:<>
   <div data-component="results-filters-bar" className={`grid min-w-0 gap-4 rounded-card border-2 border-secondary/20 bg-accent p-4 text-secondary shadow-md md:grid-cols-3 md:p-6${supervisor?'':' max-md:hidden'}`}>
    <label className="flex min-w-0 flex-col gap-2 text-sm font-semibold">Instructor<select className={`${selectClass} max-lg:text-base`} value={instructorFilter} onChange={e=>setInstructorFilter(e.target.value)}><option value="">All instructors</option>{instructorOptions.map(i=><option key={i} value={i}>{i}</option>)}</select></label>
    <label className="flex min-w-0 flex-col gap-2 text-sm font-semibold">Service name<select className={`${selectClass} max-lg:text-base`} value={serviceFilter} onChange={e=>setServiceFilter(e.target.value)}><option value="">All services</option>{serviceOptions.map(s=><option key={s} value={s}>{s}</option>)}</select></label>
    <label className="flex min-w-0 flex-col gap-2 text-sm font-semibold">Search<input className={`${inputClass} max-lg:text-base`} type="search" placeholder="Student or course code" value={search} onChange={e=>setSearch(e.target.value)}/></label>
   </div>
   <div data-component="results-print-bar" className="grid grid-cols-2 gap-3 md:flex md:flex-wrap md:items-center">
    <ActionButton className="max-lg:min-h-11 max-md:order-2 max-md:min-h-12 max-md:text-base" variant="primary" disabled={busy||!data||!visible.length} onClick={()=>{if(behindPopup)return;setError('');setNotice('');const label=instructorChoice&&visible.every(c=>c.instructor===instructorChoice)&&visible.length===classes.filter(c=>c.instructor===instructorChoice).length?instructorChoice:visible.length===classes.length?'all instructors':'filtered classes';setPrintFor({kind:'batch',classIds:visible.map(c=>c.course.classId),label})}}>Print</ActionButton>
    <ActionButton className="max-lg:min-h-11 max-md:order-1 max-md:min-h-12 max-md:text-base" variant="outline" aria-label={`Review report card oddities (${oddityCount})`} disabled={busy||!data} onClick={()=>{if(behindPopup)return;setError('');setNotice('');setOddityOpen(true)}}><span className="max-md:hidden">Review report card oddities ({oddityCount})</span><span aria-hidden="true" className="md:hidden">Oddities{oddityCount>0&&<span className="ml-2 inline-block min-w-6 rounded-full bg-primary px-2 text-sm text-white">{oddityCount}</span>}</span></ActionButton>
    <span className={`text-sm text-secondary/80 max-md:col-span-2${supervisor?'':' max-md:hidden'}`}>Showing {visible.length} of {classes.length} classes</span>
   </div>
   {printReport&&<Notice tone={printReport.skipped.length?'danger':printReport.swimmers?.length?'warning':undefined}><p className="font-semibold">Printed {printReport.printed.length} of {printReport.printed.length+printReport.skipped.length} classes.</p>{printReport.skipped.length>0&&<><p>Not printed:</p><ul className="list-disc pl-5">{printReport.skipped.map(s=><li key={s.label}>{s.label}: {s.reason}</li>)}</ul></>}{!!printReport.swimmers?.length&&<><p>Swimmers not printed:</p><ul className="list-disc pl-5">{printReport.swimmers.flatMap(g=>g.skipped.map(s=><li key={`${g.label}:${s.name}`}>{g.label}: {s.name} ({s.reason})</li>))}</ul></>}</Notice>}
   {!supervisor&&unresolvedConflicts.length>0&&<Notice>Some submissions need supervisor review. Accepted results remain displayed until those conflicts are resolved.</Notice>}
   <div data-component="results-class-list" className="flex flex-col gap-6">
    {visible.length===0&&<p>No classes match these filters.</p>}
    {visible.map(c=><ResultsClassCard key={c.course.classId} classId={c.course.classId} code={c.code} title={c.title} instructor={c.instructor} lessonDates={c.course.lessonDates} swimmers={swimmersFor(c)} busy={busy||!data}
     hideInstructorOnPhone={!supervisor} onPrint={()=>{if(behindPopup)return;setError('');setNotice('');setPrintFor({kind:'class',classId:c.course.classId})}} onPrintStudent={enrollmentId=>{if(behindPopup)return;setError('');setNotice('');setPrintFor({kind:'student',classId:c.course.classId,enrollmentId})}} onOpen={enrollmentId=>{if(behindPopup)return;setError('');setNotice('');setOpen({classId:c.course.classId,enrollmentId})}} onMark={enrollmentId=>{if(behindPopup)return;setError('');setNotice('');setMarking({classId:c.course.classId,enrollmentId})}} onMarkClass={()=>{const first=swimmersFor(c).find(x=>x.active&&!x.unresolved);if(behindPopup||!first)return;setError('');setNotice('');setMarking({classId:c.course.classId,enrollmentId:first.enrollmentId})}}
     onAttendance={(enrollmentId,date,status)=>void run(()=>attendance(c,enrollmentId,date,status),!newMode)}/>)}
   </div>
   {supervisor&&<>
    {!newMode&&<><h3 className="text-xl font-semibold">Identity reconciliation</h3><p>Load this session’s roster or original class packages to resolve names. Confirm spelling or contact changes. A transfer creates a new enrollment in its destination class. Earlier results stay in the original class.</p>
    {identities.filter(i=>!i.enrollmentId).map((i,index)=><div key={`${i.matchKey}:${index}`} className="border p-3"><p>{i.course.code}: {i.name} — unresolved</p>{i.ambiguous?<p>Indistinguishable duplicate. Correct the source roster before reconciling.</p>:<><Select className="max-lg:text-base" aria-label={`Identity for ${i.name}`} value={choices[i.matchKey]??''} onChange={e=>setChoices({...choices,[i.matchKey]:e.target.value})}><option value="">Choose identity</option><option value="new">New student or transfer: new enrollment</option>{registry.courses.find(c=>c.sourceId===courseSourceId(session.id,i.course.code))?.swimmers.map(s=><option key={s.enrollmentId} value={s.enrollmentId}>Same student: {nameFor(s.enrollmentId)} [{s.sourceId.slice(0,8)}]</option>)}</Select><ActionButton className="max-lg:min-h-11" disabled={busy} onClick={()=>void run(()=>reconcile(i))}>Confirm reconciliation</ActionButton></>}</div>)}
    </>}<h3 className="text-xl font-semibold">Conflicts requiring review</h3>
    {unresolvedConflicts.length===0&&<p>No conflicts to review.</p>}
    {unresolvedConflicts.map(c=><article key={c.id} className="rounded-2xl border-2 border-secondary/20 p-3"><p>{codeFor(c.operation.classId)} · {nameFor(c.operation.enrollmentId)} · {c.operation.lessonDate}</p><div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><div><h4>Current accepted</h4><RecordValue value={c.current}/><ActionButton className="max-lg:min-h-11" disabled={busy} onClick={()=>void run(async()=>{await api.resolveResultConflict(session.id,c.id,'current',c.current?.revision??0)})}>Keep current</ActionButton></div><div><h4>Incoming submission</h4><RecordValue value={c.operation}/><ActionButton className="max-lg:min-h-11" disabled={busy} onClick={()=>void run(async()=>{await api.resolveResultConflict(session.id,c.id,'incoming',c.current?.revision??0)})}>Accept incoming</ActionButton></div></div></article>)}
    {!newMode&&<><h3 className="text-xl font-semibold">Tablet access grants</h3>{grants.map(g=><div key={g.id}><span>{session.instructors.find(i=>i.id===g.instructorId)?.name??g.instructorId} · expires {g.expiresAt} · {g.revoked?'Revoked':'Active'}</span><ActionButton className="max-lg:min-h-11" disabled={busy||g.revoked} onClick={()=>void run(async()=>{await api.revokeResultGrant(session.id,g.id)})}>Revoke access</ActionButton></div>)}</>}
   </>}
  </>}
  </div>
  {openClass&&openSwimmer&&open&&<StudentProgressModal name={nameFor(open.enrollmentId)} details={`${openClass.title} · ${openClass.code} · Instructor: ${openClass.instructor}`} active={openSwimmer.active!==false} lessonDates={openClass.course.lessonDates}
   progress={progress.get(open.enrollmentId)} records={records.filter(r=>r.enrollmentId===open.enrollmentId)} history={historyByRecord} busy={busy} error={error} notice={notice}
   onClose={()=>setOpen(null)} onPrintReportCard={()=>{setError('');setNotice('');setPrintFor({kind:'student',classId:open.classId,enrollmentId:open.enrollmentId});setOpen(null)}} onCorrect={(r,payload)=>void run(()=>correction(r,payload),!newMode)} onDelete={r=>void run(()=>correction(r,{},'delete'),!newMode)}/>}
  {WEB_MARKING_ENABLED&&marking&&!open&&!oddityOpen&&markClass&&markSwimmer&&markNav&&<MarkReportCardModal name={nameFor(marking.enrollmentId)} details={`${markLevel??markLocal?.level??'Level unknown'} · ${markClass.title} · ${markClass.code}`}
   levelId={markLevel} unavailable={markSwimmer.active===false?`${nameFor(marking.enrollmentId)} is no longer in this class, so their report card cannot be marked here.`:!markLocal?'This swimmer’s name is not resolved yet, so the level of their report card is unknown. Load the class package or reconcile the swimmer first.':!markLevel?`“${markLocal.level}” is not a supported curriculum level, so there is no report card to mark.`:undefined}
   classId={marking.classId} enrollmentId={marking.enrollmentId} records={records.filter(r=>r.enrollmentId===marking.enrollmentId)} context={markContext(markClass.course)} busy={busy||!data} error={error} notice={notice}
   lessonDates={markClass.course.lessonDates} attendanceOf={date=>attendanceFor(marking.enrollmentId,date)} attendanceLocked={markSwimmer.active===false} nav={markNav}
   onClose={()=>setMarking(null)} onNavigate={markGo} onSaveMarks={plan=>saveMarksFor(plan,nameFor(marking.enrollmentId),marking.classId)} onAttendance={(date,status)=>markAttendanceDay(markClass,marking.enrollmentId,date,status)}/>}
  {printFor&&(()=>{
   const targets=printTargets(printFor),first=targets[0];if(!first)return null;
   const target:PrintTarget=printFor.kind==='student'?{kind:'student',name:nameFor(printFor.enrollmentId),details:`${first.title} · ${first.code}`}:printFor.kind==='class'?{kind:'class',name:first.title,details:first.code}:{kind:'batch',name:printFor.label==='all instructors'?`All classes (${targets.length})`:`${printFor.label==='filtered classes'?'Filtered classes':printFor.label} (${targets.length} ${targets.length===1?'class':'classes'})`};
   return <PrintOptionsModal target={target} initial={printChoices} busy={busy||!data} error={error} onChoices={setPrintChoices} onPrint={choices=>void printJob(printFor,choices)} onClose={()=>{setPrintFor(null);setError('')}}/>;})()}
  {oddityOpen&&!open&&<ReportCardOdditiesModal groups={oddityGroups} ignored={ignoredOddities} busy={busy||!data} error={error} notice={notice} planFix={planFix} onApply={plan=>void run(()=>applyFix(plan))} onIgnore={id=>updateIgnored(id,true)} onRestore={id=>updateIgnored(id,false)} onOpenProgress={(classId,enrollmentId)=>{setError('');setNotice('');setOddityOpen(false);setOpen({classId,enrollmentId})}} onClose={()=>setOddityOpen(false)}/>}
 </Card>;
}
