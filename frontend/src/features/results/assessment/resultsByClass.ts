import * as api from '../../../lib/api/results/results';
// A whole-session snapshot grows with every record and revision and outgrows the database's
// statement time limit within one term. Per-class snapshots stay small: fetch a few at a time and merge.
export async function resultsByClass(sessionId:string,classIds:string[],concurrency=4):Promise<api.Results>{
 const parts:api.Results[]=new Array(classIds.length);let next=0;
 const worker=async()=>{while(next<classIds.length){const i=next++;parts[i]=await api.fetchResults(sessionId,classIds[i]);}};
 await Promise.all(Array.from({length:Math.min(concurrency,classIds.length)},worker));
 return {schemaVersion:1,records:parts.flatMap(p=>p.records),conflicts:parts.flatMap(p=>p.conflicts),history:parts.flatMap(p=>p.history)};
}
