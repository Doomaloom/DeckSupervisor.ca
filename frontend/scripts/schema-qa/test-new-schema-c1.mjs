// Run against the disposable stack: bash scripts/schema-qa.sh node frontend/scripts/schema-qa/test-new-schema-c1.mjs
import assert from 'node:assert/strict';
import {CEDAR_CENTRE_ID,VITE_URL,api,createSwimmingSession,launchBrowser,linkSwimmingClasses,psql,seedSwimmingStaff,signInViaUi,signUp} from './new-schema-qa.mjs';
const {supervisor,instructor}=await seedSwimmingStaff('c1');
const outsider=await signUp('c1-outside@example.test','Outside','Instructor');
const pool=psql(`insert into public.centre_pools (centre_id,name) values ('${CEDAR_CENTRE_ID}','C1 Pool') returning id`);
const session=await createSwimmingSession(supervisor,{end_time:'09:30'});
await linkSwimmingClasses(supervisor,session,instructor,[{code:'C101',level:'Splash 1',pool_id:pool,start_time:'09:00',end_time:'09:30'}]);
const detail=await api(supervisor,`/api/sessions/current/${session.id}`);const cls=detail.classes[0],teacher=detail.instructors[0];
// The CSV import creates the actual lesson dates and duties.
await api(supervisor,`/api/schematics/${session.id}`,{method:'PUT',body:{expected_revision:0,data:{version:1,cover:false,assignments:[{instructorId:teacher.id,classIds:[cls.id],lane:1,order:0}],spaces:[]}}});
await api(outsider,`/api/sessions/${session.id}/result-identities`,undefined,403);

const browser=await launchBrowser();
try{
 const ui=await signInViaUi(browser,supervisor.email);
 const {page}=ui;
 const requests=[];
 let leaked=false;
 page.on('request',r=>{
   const url=new URL(r.url());
   if(!url.pathname.startsWith('/api/'))return;
   const sent=url.href+' '+(r.postData()??'');
   leaked ||= ['Synthetic C1 Swimmer','555-0199','c1-private.csv'].some(secret=>sent.includes(secret)||sent.includes(encodeURIComponent(secret)));
   requests.push({path:url.pathname+url.search,method:r.method()});
 });
 const csv=['EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName,AttendeePhone,Booked','C101,Splash 1,Saturday,9:00 AM - 9:30 AM,From 2040-01-01 to 2040-03-31,Cedar Pool,Synthetic C1 Swimmer,555-0199,1'].join('\n');
 const base=`/api/sessions/${session.id}`;
 const current=`/api/sessions/current/${session.id}`;
 const callsSince=from=>requests.slice(from)
   .filter(r=>r.path.startsWith(base)||r.path.startsWith(current)||
     r.path.startsWith('/api/schematics/')||r.path.startsWith('/api/roster-edits'))
   .map(r=>r.method+' '+r.path);
 async function openRoster() {
   await page.getByRole('button',{name:/Supervisor.*Cedar Pool.*Open session/i}).click();
   const upload=page.getByRole('button',{name:'Upload session CSV',exact:true});
   await upload.waitFor();
   assert.equal(await page.getByText('Synthetic C1 Swimmer',{exact:true}).count(),0,'no roster until it is imported');
   const [file]=await Promise.all([page.waitForEvent('filechooser'),upload.click()]);
   await file.setFiles({name:'c1-private.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});
   await page.getByText(/^Revision \d+$/).waitFor();
   const before=requests.length;
   await page.getByRole('navigation').getByRole('link',{name:'Rosters',exact:true}).click();
   await page.getByText('Synthetic C1 Swimmer',{exact:true}).waitFor();
   assert.deepEqual(callsSince(before),['GET '+current+'?include=rosters']);
 }
 await openRoster();
 const desktop=page.viewportSize();
 const phone={width:390,height:844};
 const beforeResize=requests.length;
 await page.setViewportSize(phone);
 const phoneRosters=page.getByRole('region',{name:'Mobile rosters'});
 await phoneRosters.getByRole('searchbox',{name:'Search rosters'}).waitFor();
 await page.getByRole('button',{name:'Open menu'}).click();
 await page.locator('main[inert]').waitFor({state:'attached'});
 await page.setViewportSize(desktop);
 await phoneRosters.waitFor({state:'detached'});
 await page.locator('main[inert]').waitFor({state:'detached'});
 await page.getByText('Synthetic C1 Swimmer',{exact:true}).waitFor();
 assert.deepEqual(requests.slice(beforeResize),[],'switching roster views must reuse the open workspace');
 const beforeResults=requests.length;
 await page.getByRole('link',{name:'Attendance and Results',exact:true}).click();
 await page.getByRole('heading',{name:'Attendance and results'}).waitFor();
 await page.getByText('Synthetic C1 Swimmer',{exact:true}).waitFor();
 assert.deepEqual(callsSince(beforeResults),['GET '+current+'?include=results']);

 const beforeAttendance=requests.length;
 const card=page.locator(`[data-component="results-class-card"][data-class-id="${cls.id}"]`);
 await card.getByLabel('Lesson date for C101').selectOption('2040-01-07');
 await card.getByLabel('Attendance for Synthetic C1 Swimmer').selectOption('present');
 await page.getByText('Present 1 · Absent 0',{exact:false}).waitFor();
 assert.deepEqual(callsSince(beforeAttendance),['POST '+base+'/results']);
 await card.getByRole('button',{name:'Mark Synthetic C1 Swimmer'}).click();
 const modal=page.getByRole('dialog',{name:'Mark student: Synthetic C1 Swimmer'});
 await modal.getByRole('tab',{name:'Skills'}).click();
 await modal.getByLabel('Pass this level even though some skills are not complete').check();
 await modal.getByText(/1 pending change$/).waitFor();
 // Keep an unsaved change in the open dialog while the swimmer row switches layouts.
 const beforeRotation=requests.length;
 const lessonDate=card.getByLabel('Lesson date for C101');
 await page.setViewportSize(phone);
 await lessonDate.waitFor({state:'detached'});
 await modal.getByText(/1 pending change$/).waitFor();
 await page.setViewportSize(desktop);
 assert.equal(await lessonDate.inputValue(),'2040-01-07');
 assert.ok(await modal.getByLabel('Pass this level even though some skills are not complete').isChecked());
 assert.deepEqual(requests.slice(beforeRotation),[],'resizing must not reload or save the mark');
 await modal.getByRole('button',{name:'Mark all skills complete'}).click();
 await modal.getByText('Level complete from the skills.').waitFor();
 const beforeMarks=requests.length;
 const refreshedResults=base+'/results?classId='+cls.id;
 await Promise.all([
   page.waitForResponse(r=>r.url().endsWith(refreshedResults)&&r.status()===200),
   modal.getByRole('button',{name:'Close marking'}).click(),
 ]);
 await modal.waitFor({state:'detached'});
 assert.deepEqual(callsSince(beforeMarks),['POST '+base+'/results','GET '+refreshedResults]);
 const savedResults=await api(supervisor,`/api/sessions/${session.id}/results?classId=${cls.id}`);
 assert.ok(savedResults.records.some(r=>r.kind==='attempt'&&!r.deleted),'bulk marking saved attempts');
 assert.ok(savedResults.records.some(r=>r.kind==='outcome'&&!r.deleted),'completion override saved');

 // A saved level override changes the handout, not the booked payroll count.
 const levelEdit={class_id:cls.id,level:'Splash 2A'};
 await api(supervisor,'/api/roster-edits/level',{method:'POST',body:levelEdit},204);
 const beforeCards=requests.length;
 const countPath=base+'/report-card-counts';
 const openCards='GET '+current+'?include=report-cards';
 const saveCards=['GET /api/schematics/'+session.id,'PUT '+countPath];
 await page.getByRole('link',{name:'Report Cards',exact:true}).click();
 const report=page.getByRole('article',{name:teacher.display_name,exact:true});
 const reviewCounts=page.getByRole('button',{name:'Review and save'});
 const comparison=page.getByRole('dialog');
 const save=comparison.getByRole('button',{name:'Save calculated counts'});
 await report.getByText(levelEdit.level,{exact:true}).waitFor();
 assert.deepEqual(await report.locator('dd').allTextContents(),['1']);
 await reviewCounts.click();
 await comparison.getByRole('button',{name:'Cancel'}).click();
 assert.deepEqual(callsSince(beforeCards),[openCards]);
 // Another client saves after the preview. Only a fresh review can replace its revision.
 await api(supervisor,countPath,{method:'PUT',body:{expectedRevision:0,counts:[{sessionInstructorId:teacher.id,count:2}]}});
 ui.expectNext409();
 await reviewCounts.click();
 await save.click();
 await page.getByRole('alert').filter({hasText:'Counts were not updated'}).waitFor();
 assert.equal(await page.getByText('No saved counts.',{exact:true}).count(),0);
 assert.deepEqual(callsSince(beforeCards),[openCards,...saveCards]);
 await page.getByRole('button',{name:'Try again'}).click();
 await reviewCounts.click();
 await comparison.getByRole('cell',{name:'2',exact:true}).first().waitFor();
 await save.click();
 await page.getByText('Counts saved',{exact:true}).waitFor();
 await report.getByText(levelEdit.level,{exact:true}).waitFor();
 assert.deepEqual(await report.locator('dd').allTextContents(),['1']);
 assert.deepEqual(callsSince(beforeCards),[openCards,...saveCards,openCards,...saveCards]);
 const counts=await api(supervisor,countPath);
 assert.deepEqual(counts,{revision:2,counts:[{sessionInstructorId:teacher.id,count:1}]});
 await api(supervisor,'/api/roster-edits/class',{method:'DELETE',body:{class_id:cls.id}},204);
 ui.assertClean();
 // Simulate an answer lost after the server commits, then sign out and review the encrypted edit.
 await page.getByRole('link',{name:'Attendance and Results',exact:true}).click();
 await card.getByLabel('Lesson date for C101').selectOption('2040-01-07');
 let dropped=false, lostOperationId;
 await page.route(`**/api/sessions/${session.id}/results`,async route=>{
  if(!dropped&&route.request().method()==='POST'){
   dropped=true;
   const operations=route.request().postDataJSON().operations;
   assert.equal(operations.length,1);
   lostOperationId=operations[0].operationId;
   const accepted=await route.fetch();
   assert.equal(accepted.status(),200);
   await route.abort('failed');
   return;
  }
  await route.continue();
 });
 await card.getByLabel('Attendance for Synthetic C1 Swimmer').selectOption('absent');
 await page.getByText('Pending edit available for review.').waitFor();
 await page.getByRole('alert').filter({hasText:'Results could not be reached'}).waitFor();
 assert.match(lostOperationId,/^[0-9a-f-]{36}$/i);
 assert.equal(psql(`select count(*) from public.result_operations where session_id = '${session.id}' and operation_id = '${lostOperationId}' and receipt is not null`),'1','lost answer must be reconciled using its stored operation receipt');
 const afterLostAnswer=await api(supervisor,`/api/sessions/${session.id}/results?classId=${cls.id}`);
 const lostAttendance=afterLostAnswer.records.find(r=>r.kind==='attendance'&&!r.deleted);
 assert.equal(lostAttendance.payload.status,'absent');
 await page.unroute(`**/api/sessions/${session.id}/results`);
 await page.reload();
 await page.getByRole('button',{name:'Review pending edit'}).waitFor();
 let warning='';
 page.once('dialog',dialog=>{warning=dialog.message();});
 await page.getByRole('button',{name:'Logout',exact:true}).click();
 assert.match(warning,/Pending edits remain encrypted/);
 await page.getByPlaceholder('Email',{exact:true}).fill(supervisor.email);
 await page.getByPlaceholder('Password',{exact:true}).fill('Synthetic-test-only-42!');
 await page.getByRole('button',{name:'Sign in',exact:true}).click();
 // Voluntary sign-in can return to Results. Reopen the session from its library.
 await page.getByRole('navigation').getByRole('link',{name:'Home',exact:true}).click();
 await page.waitForURL(`${VITE_URL}/`);
 await openRoster();
 // This is same-page navigation after password sign-in. The initial workspace is already verified.
 assert.equal(await page.getByRole('button',{name:/lock workspace/i,includeHidden:true}).count(),0);
 assert.equal(await page.getByLabel('Account password').count(),0,'fresh sign-in should only require one password');
 await page.getByRole('link',{name:'Attendance and Results',exact:true}).click();
 await page.getByRole('button',{name:'Review pending edit'}).click();
 const review=page.getByRole('dialog',{name:'Review pending results'});
 await review.getByText('Attendance: absent').waitFor();
 const replay=page.waitForRequest(req=>req.method()==='POST'&&new URL(req.url()).pathname===base+'/results');
 await review.getByRole('button',{name:'Save reviewed edits'}).click();
 assert.deepEqual((await replay).postDataJSON().operations.map(op=>op.operationId),[lostOperationId]);
 await review.waitFor({state:'detached'});
 const afterRetry=await api(supervisor,`/api/sessions/${session.id}/results?classId=${cls.id}`);
 const retriedAttendance=afterRetry.records.find(r=>r.kind==='attendance'&&!r.deleted);
 assert.equal(retriedAttendance.payload.status,'absent');
 assert.equal(retriedAttendance.revision,lostAttendance.revision,'replaying a lost answer must not add a revision');
 assert.equal(leaked,false,'private roster fields must stay on this device');
 await ui.context.close();
}finally{await browser.close()}
console.log('test-new-schema-c1: all assertions passed');
