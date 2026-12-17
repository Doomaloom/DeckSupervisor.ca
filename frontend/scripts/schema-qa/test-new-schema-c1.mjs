import { verifyWorkspacePassword } from "../verify-workspace-password.mjs";
// Run against the disposable stack: bash scripts/schema-qa.sh node frontend/scripts/schema-qa/test-new-schema-c1.mjs
import assert from 'node:assert/strict';
import {CEDAR_CENTRE_ID,SWIMMING_PROGRAM_ID,VITE_URL,api,createSwimmingSession,launchBrowser,linkSwimmingClasses,psql,seedSwimmingStaff,signInViaUi,signUp} from './new-schema-qa.mjs';
const {supervisor,instructor}=await seedSwimmingStaff('c1');
const outsider=await signUp('c1-outside@example.test','Outside','Instructor');
const pool=psql(`insert into public.centre_pools (centre_id,name) values ('${CEDAR_CENTRE_ID}','C1 Pool') returning id`);
const session=await createSwimmingSession(supervisor);
await linkSwimmingClasses(supervisor,session,instructor,[{code:'C101',pool_id:pool,start_time:'09:00',end_time:'09:30'}]);
const detail=await api(supervisor,`/api/sessions/current/${session.id}`);const cls=detail.classes[0],teacher=detail.instructors[0];
const shift=psql(`insert into public.shifts (centre_id,program_id,starts_at,ends_at,created_by_account_id) values ('${CEDAR_CENTRE_ID}','${SWIMMING_PROGRAM_ID}','2040-01-07 14:00+00','2040-01-07 17:00+00','${supervisor.id}') returning id`);
psql(`insert into public.meetings (class_id,program_id,centre_id,shift_id,lesson_date,starts_at,ends_at) values ('${cls.id}','${SWIMMING_PROGRAM_ID}','${CEDAR_CENTRE_ID}','${shift}','2040-01-07','2040-01-07 14:00+00','2040-01-07 14:30+00')`);
await api(supervisor,`/api/schematics/${session.id}`,{method:'PUT',body:{expected_revision:0,data:{version:1,cover:false,assignments:[{instructorId:teacher.id,classIds:[cls.id],lane:1,order:0}],spaces:[]}}});
await api(outsider,`/api/sessions/${session.id}/result-identities`,undefined,403);
const browser=await launchBrowser();try{
 const ui=await signInViaUi(browser,supervisor.email);const requests=[];ui.page.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/api/'))requests.push({path:new URL(r.url()).pathname,body:r.postData()??''});});
 await ui.page.goto(`${VITE_URL}/rosters`);const picker=ui.page.getByRole('combobox',{name:'Current session'});await picker.locator(`option[value="${session.id}"]`).waitFor({state:'attached'});await picker.selectOption(session.id);await ui.page.getByRole('button',{name:'Unlock workspace',exact:true}).click();
 await verifyWorkspacePassword(ui.page);
 const csv=['EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName,AttendeePhone','C101,Splash 1,Saturday,9:00 AM - 9:30 AM,From 2040-01-01 to 2040-03-31,Cedar Pool,Synthetic C1 Swimmer,555-0199'].join('\n');
 const [file]=await Promise.all([ui.page.waitForEvent('filechooser'),ui.page.getByRole('button',{name:'Import Roster CSV',exact:true}).click()]);await file.setFiles({name:'c1-private.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});await ui.page.getByText('Synthetic C1 Swimmer',{exact:true}).waitFor();
 await ui.page.getByRole('link',{name:'Attendance and Results',exact:true}).click();await ui.page.getByRole('heading',{name:'Attendance and results'}).waitFor();await ui.page.getByText('Synthetic C1 Swimmer',{exact:true}).waitFor({timeout:6000}).catch(async e=>{console.error('Results view:',(await ui.page.locator('body').innerText()).replaceAll('Synthetic C1 Swimmer','[name]'));const registry=await api(supervisor,`/api/sessions/${session.id}/result-identities`);console.error('Registry:',JSON.stringify(registry));throw e});
 const card=ui.page.locator(`[data-component="results-class-card"][data-class-id="${cls.id}"]`);await card.getByLabel('Lesson date for C101').selectOption('2040-01-07');await card.getByLabel('Attendance for Synthetic C1 Swimmer').selectOption('present');await ui.page.getByText('Present 1 · Absent 0',{exact:false}).waitFor();
 await card.getByRole('button',{name:'Mark Synthetic C1 Swimmer'}).click();const modal=ui.page.getByRole('dialog',{name:'Mark student: Synthetic C1 Swimmer'});await modal.getByRole('tab',{name:'Skills'}).click();await modal.getByLabel('Pass this level even though some skills are not complete').check();await modal.getByRole('button',{name:'Mark all skills complete'}).click();await modal.getByRole('button',{name:'Close marking'}).click();await modal.waitFor({state:'detached'});
 const savedResults=await api(supervisor,`/api/sessions/${session.id}/results?classId=${cls.id}`);
 assert.ok(savedResults.records.some(r=>r.kind==='attempt'&&!r.deleted),'bulk marking saved attempts');
 assert.ok(savedResults.records.some(r=>r.kind==='outcome'&&!r.deleted),'completion override saved');
 await ui.page.getByRole('link',{name:'Report Cards',exact:true}).click();await ui.page.getByText('Proposed total: 1').waitFor();await ui.page.getByRole('button',{name:'Save calculated counts'}).click();await ui.page.getByText('Session total: 1').waitFor();const counts=await api(supervisor,`/api/sessions/${session.id}/report-card-counts`);assert.deepEqual(counts.counts,[{sessionInstructorId:teacher.id,count:1}]);
 for(const request of requests)for(const secret of ['Synthetic C1 Swimmer','555-0199','c1-private.csv'])assert.ok(!`${request.path} ${request.body}`.includes(secret));
 ui.assertClean();
 // Simulate an answer lost after the server commits, then sign out and review the encrypted edit.
 await ui.page.getByRole('link',{name:'Attendance and Results',exact:true}).click();
 const row=ui.page.locator(`[data-component="results-class-card"][data-class-id="${cls.id}"]`);
 await row.getByLabel('Lesson date for C101').selectOption('2040-01-07');
 let dropped=false, lostOperationId;
 await ui.page.route(`**/api/sessions/${session.id}/results`,async route=>{
  if(!dropped&&route.request().method()==='POST'){dropped=true;const operations=route.request().postDataJSON().operations;assert.equal(operations.length,1);lostOperationId=operations[0].operationId;await route.fetch();await route.abort('failed');return;}
  await route.continue();
 });
 await row.getByLabel('Attendance for Synthetic C1 Swimmer').selectOption('absent');
 await ui.page.getByText('Pending edit available for review.').waitFor();await ui.page.getByRole('alert').filter({hasText:'Results could not be reached'}).waitFor();
 assert.match(lostOperationId,/^[0-9a-f-]{36}$/i);
 assert.equal(psql(`select count(*) from public.result_operations where session_id = '${session.id}' and operation_id = '${lostOperationId}' and receipt is not null`),'1','lost answer must be reconciled using its stored operation receipt');
 const afterLostAnswer=await api(supervisor,`/api/sessions/${session.id}/results?classId=${cls.id}`);
 const lostAttendance=afterLostAnswer.records.find(r=>r.kind==='attendance'&&!r.deleted);assert.equal(lostAttendance.payload.status,'absent');
 await ui.page.unroute(`**/api/sessions/${session.id}/results`);
 let warning='';ui.page.once('dialog',dialog=>{warning=dialog.message();});
 await ui.page.getByRole('button',{name:'Logout',exact:true}).click();assert.match(warning,/Pending edits remain encrypted/);
 await ui.page.getByPlaceholder('Email',{exact:true}).fill(supervisor.email);
 await ui.page.getByPlaceholder('Password',{exact:true}).fill('Synthetic-test-only-42!');
 await Promise.all([ui.page.waitForURL(`${VITE_URL}/`),ui.page.getByRole('button',{name:'Sign in',exact:true}).click()]);
 await ui.page.getByRole('link',{name:'Rosters',exact:true}).click();
 const repick=ui.page.getByRole('combobox',{name:'Current session'});await repick.locator(`option[value="${session.id}"]`).waitFor({state:'attached'});await repick.selectOption(session.id);
 // This is same-page navigation after password sign-in. The initial workspace is already verified.
 await ui.page.getByRole('button',{name:'Lock workspace',exact:true}).waitFor();
 assert.equal(await ui.page.getByLabel('Account password').count(),0,'fresh sign-in should only require one password');
 assert.equal(await ui.page.getByText('Synthetic C1 Swimmer',{exact:true}).count(),0,'sign-out must clear the old roster');
 const [fileAgain]=await Promise.all([ui.page.waitForEvent('filechooser'),ui.page.getByRole('button',{name:'Import Roster CSV',exact:true}).click()]);await fileAgain.setFiles({name:'c1-private.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});
 await ui.page.getByText('Synthetic C1 Swimmer',{exact:true}).waitFor();
 await ui.page.getByRole('link',{name:'Attendance and Results',exact:true}).click();
 await ui.page.getByRole('button',{name:'Review pending edit'}).click();
 const review=ui.page.getByRole('dialog',{name:'Review pending results'});await review.getByText('Attendance: absent').waitFor();
 await review.getByRole('button',{name:'Save reviewed edits'}).click();await review.waitFor({state:'detached'});
 const afterRetry=await api(supervisor,`/api/sessions/${session.id}/results?classId=${cls.id}`);
 const retriedAttendance=afterRetry.records.find(r=>r.kind==='attendance'&&!r.deleted);assert.equal(retriedAttendance.payload.status,'absent');assert.equal(retriedAttendance.revision,lostAttendance.revision,'replaying a lost answer must not add a revision');
 await ui.context.close();
}finally{await browser.close()}
console.log('test-new-schema-c1: all assertions passed');
