import type {PrivateWorkspaceContextValue} from '../../app/PrivateWorkspaceContext';
export type PrivateStudent={class_id?:string;enrolment_id?:string;name:string;service_name:string;level:string;code:string;time:string;location:string;instructor:string;waitlist:boolean};
type Payload={sessionId:string;updatedAt?:number;students?:PrivateStudent[];classes?:{class_id:string;code:string;level:string;time?:string;students:{enrolment_id?:string;name:string;level:string;waitlist?:boolean}[]}[]};
/** Load protected session and class handoffs, preferring the latest class-specific record. */
export async function loadRostersFromWorkspace({sessionId,workspace}:{sessionId:string;workspace:Pick<PrivateWorkspaceContextValue,'isLocked'|'listRosterHandles'|'loadRoster'>}):Promise<{students:PrivateStudent[]}|null>{
 if(workspace.isLocked)return null;
 let session:Payload|undefined;const classes=new Map<string,Payload>();
 for(const handle of await workspace.listRosterHandles())try{
  const p=await workspace.loadRoster<Payload>(handle);if(p?.sessionId!==sessionId)continue;
  if(handle.workId===sessionId){if(!session||(p.updatedAt??0)>=(session.updatedAt??0))session=p;}
  else if(!classes.has(handle.workId)||(p.updatedAt??0)>=(classes.get(handle.workId)?.updatedAt??0))classes.set(handle.workId,p);
 }catch{/* A revoked or unrelated record cannot supply names. */}
 const active=[...classes.entries()].filter(([,p])=>!session||(p.updatedAt??0)>(session.updatedAt??0));const overridden=new Set(active.map(([id])=>id));
 const expand=(p:Payload):PrivateStudent[]=>p.students??(p.classes??[]).flatMap(c=>c.students.map(s=>({class_id:c.class_id,enrolment_id:s.enrolment_id,name:s.name,service_name:c.level,level:s.level,code:c.code,time:c.time??'',location:'',instructor:'',waitlist:!!s.waitlist})));
 return session||active.length?{students:[...(session?expand(session).filter(s=>!s.class_id||!overridden.has(s.class_id)):[]),...active.flatMap(([,p])=>expand(p))]}:null;
}
