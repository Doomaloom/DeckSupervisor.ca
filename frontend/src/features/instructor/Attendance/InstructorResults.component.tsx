import {useState} from 'react';
import {usePrivateWorkspace} from '../../../app/providers/PrivateWorkspaceContext';
import HandoffPanel from '../../decksupervisor/Rosters/HandoffPanel';
import {PageShell} from '../../../general-components';
import {useAuth} from '../../../app/providers/AuthContext';
import {useInstructorSession} from '../session/InstructorSessionContext';
import {useCsvImportFlow} from '../../../app/csv-import/CsvImportFlowContext';
import {formatSessionDisplayName} from '../../../shared/session/sessionLabels';
import {ResultsView} from '../../results';
/** The instructor entry point of the Results module: the assigned classes, the roster upload and the session come from the instructor workspace and are passed into ResultsView as props. */
export function InstructorResults(){
 const workspace=usePrivateWorkspace();const [rosterRevision,setRosterRevision]=useState(0);
 const {session,sessionId,loading,classes}=useInstructorSession();const {user,capabilities}=useAuth();const {requestCsvFile}=useCsvImportFlow();
 // The same roster upload as the supervisor's, loaded straight into the selected session instead of asking which one.
 const uploadCsv=(done:()=>void)=>{if(!session)return;requestCsvFile({sessionId:session.id,label:formatSessionDisplayName({sessionDay:session.session_day,sessionSeason:session.session_season,sessionYear:session.session_year,startDate:session.start_date,sessionStartTime24:session.session_start_time24??null,sessionEndTime24:session.session_end_time24??null,fallback:'this session'}),onImported:done});};
 return <PageShell>{loading?<p>Loading session…</p>:session?<>{capabilities&&<><button type="button" onClick={()=>workspace.isLocked?void workspace.unlock().catch(() => {}):workspace.lockNow('manual')}>{workspace.isLocked?'Unlock workspace':'Lock workspace'}</button><HandoffPanel sessionId={session.id} claimOnly allowedClassIds={classes.map(c=>c.id)} onClaimedRoster={()=>setRosterRevision(n=>n+1)}/></>}<ResultsView newMode={!!capabilities} key={`${user?.id}:${sessionId}:${rosterRevision}`} ownClassIds={classes.map(c=>c.id)} onUploadCsv={capabilities?undefined:uploadCsv} session={{...session,team_id:null,created_by:'',source_locations:[],instructors:[],session_start_time24:session.session_start_time24??null,session_end_time24:session.session_end_time24??null}}/></>:<p>Select an instructor session to view attendance and results.</p>}</PageShell>;
}
