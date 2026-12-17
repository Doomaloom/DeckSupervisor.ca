import { verifyWorkspacePassword } from "../verify-workspace-password.mjs";
// Disposable services only: bash scripts/schema-qa.sh node frontend/scripts/schema-qa/test-new-schema-c1-instructor.mjs
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { CEDAR_CENTRE_ID, SWIMMING_PROGRAM_ID, VITE_URL, api, createSwimmingSession, launchBrowser, linkSwimmingClasses, psql, seedSwimmingStaff, signInViaUi, signUp } from './new-schema-qa.mjs';

const { supervisor, instructor } = await seedSwimmingStaff('c1inst');
const other = await signUp('c1inst-other@example.test', 'Other', 'Instructor');
const pool = psql(`insert into public.centre_pools (centre_id,name) values ('${CEDAR_CENTRE_ID}','C1 Instructor Pool') returning id`);
const session = await createSwimmingSession(supervisor);
await linkSwimmingClasses(supervisor, session, instructor, [{code:'C101',pool_id:pool,start_time:'09:00',end_time:'09:30'}]);
const detail = await api(supervisor, `/api/sessions/current/${session.id}`);
const first = detail.classes[0];
const secondTeacher = psql(`insert into public.session_instructors (session_id,display_name,position) values ('${session.id}','Other Teacher',2) returning id`);
const secondClass = psql(`insert into public.classes (session_id,program_id,centre_id,code,level,pool_id,session_instructor_id,start_time,end_time) values ('${session.id}','${SWIMMING_PROGRAM_ID}','${CEDAR_CENTRE_ID}','C102','Splash 1','${pool}','${secondTeacher}','09:30','10:00') returning id`);
const shift = psql(`insert into public.shifts (centre_id,program_id,starts_at,ends_at,created_by_account_id) values ('${CEDAR_CENTRE_ID}','${SWIMMING_PROGRAM_ID}','2040-01-07 14:00+00','2040-01-07 17:00+00','${supervisor.id}') returning id`);
for (const id of [first.id, secondClass]) psql(`insert into public.meetings (class_id,program_id,centre_id,shift_id,lesson_date,starts_at,ends_at) values ('${id}','${SWIMMING_PROGRAM_ID}','${CEDAR_CENTRE_ID}','${shift}','2040-01-07','2040-01-07 14:00+00','2040-01-07 14:30+00')`);
const key = createHash('sha256').update('c1-instructor-synthetic').digest('hex');
const registered = await api(supervisor, `/api/classes/${first.id}/enrolments`, {method:'POST',body:{match_keys:[key]}});
const enrolmentId = registered.enrolments[0].enrolment_id;
await api(supervisor, `/api/classes/${first.id}/result-roster`, {method:'PUT',body:{expectedRevision:0,enrolmentIds:[enrolmentId]}});
async function prepareHandoff() {
 const handoff = await api(supervisor, '/api/handoffs', {method:'POST',body:{session_id:session.id,class_ids:[first.id],recipient_account_id:instructor.id,field_scope:'roster_names'}}, 201);
 const cryptoKey = await webcrypto.subtle.importKey('raw',Buffer.from(handoff.content_key,'base64'),'AES-GCM',false,['encrypt']);
 const iv = webcrypto.getRandomValues(new Uint8Array(12));
 const payload = {version:1,session_id:session.id,classes:[{class_id:first.id,code:'C101',level:'Splash 1',students:[{enrolment_id:enrolmentId,name:'Synthetic Instructor Swimmer',level:'Splash 1'}]}]};
 const ciphertext = await webcrypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode(handoff.handoff_id)},cryptoKey,new TextEncoder().encode(JSON.stringify(payload)));
 await api(supervisor, `/api/handoffs/${handoff.handoff_id}/content`, {method:'PUT',body:{ciphertext:Buffer.concat([Buffer.from(iv),Buffer.from(ciphertext)]).toString('base64')}}, 204);
 return handoff;
}
await api(instructor, `/api/instructor/sessions/${session.id}/classes/${first.id}/plans/2040-01-07`, {method:'PUT',body:{expected_revision:0,curriculum_level:'Splash1',rows:[{skill:'Float',activity:'Synthetic drill',location:'Shallow end',duration:5}]}});
const handoff = await prepareHandoff();
const browser = await launchBrowser();
try {
 const ui = await signInViaUi(browser,instructor.email);
 await ui.page.goto(`${VITE_URL}/instructor/attendance?session=${session.id}`);
 await ui.page.getByRole('button',{name:'Unlock workspace',exact:true}).click();
 await verifyWorkspacePassword(ui.page);
 await ui.page.getByLabel('Handoff Reference Code').fill(handoff.ref);
 await ui.page.getByRole('button',{name:'Claim Handoff',exact:true}).click();
 await ui.page.getByText('Synthetic Instructor Swimmer',{exact:true}).waitFor();
 await ui.page.getByRole('link',{name:'Print',exact:true}).click();
 for (const [mode,title] of [['Marking','Skill marking sheet preview'],['Combined','Combined lesson plans and marking sheets preview']]) {
  await ui.page.getByRole('button',{name:mode,exact:true}).click();
  const frame=ui.page.frameLocator(`iframe[title="${title}"]`);
  await frame.getByText('Synthetic Instructor Swimmer',{exact:false}).first().waitFor();
  const html=await ui.page.locator(`iframe[title="${title}"]`).getAttribute('srcdoc');
  assert.ok(!html.includes('C102')); assert.ok(!html.includes('555-'));
 }
 await ui.page.getByRole('link',{name:'Attendance',exact:true}).click();
 assert.equal(await ui.page.getByRole('button',{name:'Upload CSV'}).count(),0);
 assert.equal(await ui.page.locator(`[data-class-id="${secondClass}"]`).count(),0);
 const card = ui.page.locator(`[data-class-id="${first.id}"]`);
 await card.getByLabel('Lesson date for C101').selectOption('2040-01-07');
 await card.getByLabel('Attendance for Synthetic Instructor Swimmer').selectOption('present');
 await card.getByText('Present 1 · Absent 0',{exact:false}).waitFor();
 await ui.context.addInitScript(() => { window.print = () => { window.__printed = true; }; });
 await card.getByRole('button',{name:'Print for C101'}).click();
 const printDialog=ui.page.getByRole('dialog',{name:/^Print: /});
 await printDialog.getByRole('tab',{name:'Attendance',exact:true}).click();
 const popupPromise=ui.context.waitForEvent('page');await printDialog.getByRole('button',{name:'Print attendance sheet',exact:true}).click();
 const popup=await popupPromise;await popup.waitForFunction(()=>window.__printed===true);
 const printed=await popup.locator('[data-generated-attendance-row]').allTextContents();
 assert.equal(printed.length,1);assert.match(printed[0],/Synthetic Instructor Swimmer/);
 const printedHtml=await popup.content();assert.ok(!printedHtml.includes('C102'));assert.ok(!printedHtml.includes('555-'));await popup.close();
 await card.getByRole('button',{name:'Print for C101'}).click();
 const cardDialog=ui.page.getByRole('dialog',{name:/^Print: /});
 await cardDialog.getByRole('tab',{name:'Report Card',exact:true}).click();
 const formsResponse=ui.page.waitForResponse(r=>r.url().includes('/api/report-card-forms/') && r.status()===200);
 const reportPopup=ui.context.waitForEvent('page');
 await cardDialog.getByRole('button',{name:'Print report cards',exact:true}).click();
 const forms=await formsResponse; const payload=await forms.json();
 assert.equal(payload.forms[0].form_version,1);assert.equal(payload.forms[0].pdf_ref,'swimming-report-cards-v1');assert.ok(payload.forms[0].maps.some(m=>m.level==='Splash1'));
 const report=await reportPopup;await report.waitForFunction(()=>window.__printed===true);assert.match(await report.content(),/Synthetic Instructor Swimmer/);await report.close();
 const records = await api(instructor, `/api/sessions/${session.id}/results?classId=${first.id}`);
 assert.equal(records.records.find(r=>r.kind==='attendance').payload.status,'present');
 await api(other, `/api/sessions/${session.id}/results?classId=${first.id}`, undefined, 403);
 ui.assertClean();
 // Lose the response after acceptance, lock, switch accounts, then explicitly review as the owner.
 let dropped=false;
 await ui.page.route(`**/api/sessions/${session.id}/results`,async route=>{
  if(!dropped&&route.request().method()==='POST'){dropped=true;await route.fetch();await route.abort('failed');return;}
  await route.continue();
 });
 await card.getByLabel('Attendance for Synthetic Instructor Swimmer').selectOption('absent');
 await ui.page.getByText('Pending edit available for review.').waitFor();
 await ui.page.getByRole('alert').filter({hasText:'Results could not be reached'}).waitFor();
 const afterLost=await api(instructor, `/api/sessions/${session.id}/results?classId=${first.id}`);
 const saved=afterLost.records.find(r=>r.kind==='attendance'&&!r.deleted);assert.equal(saved.payload.status,'absent');
 await ui.page.unroute(`**/api/sessions/${session.id}/results`);
 await ui.page.getByRole('button',{name:'Lock workspace',exact:true}).click();
 assert.equal(await ui.page.getByText('Synthetic Instructor Swimmer',{exact:true}).count(),0);
 await ui.page.getByRole('button',{name:'Unlock workspace',exact:true}).click();
 await verifyWorkspacePassword(ui.page);
 await ui.page.getByRole('button',{name:'Review pending edit'}).waitFor();
 let warning='';ui.page.once('dialog',d=>{warning=d.message();});
 await ui.page.getByRole('button',{name:'Logout',exact:true}).click();assert.match(warning,/Pending edits remain encrypted/);
 async function signIn(email){await ui.page.getByPlaceholder('Email',{exact:true}).fill(email);await ui.page.getByPlaceholder('Password',{exact:true}).fill('Synthetic-test-only-42!');await Promise.all([ui.page.waitForURL(`${VITE_URL}/`),ui.page.getByRole('button',{name:'Sign in',exact:true}).click()]);}
 await signIn(other.email);
 await ui.page.goto(`${VITE_URL}/instructor/attendance?session=${session.id}`);
 assert.equal(await ui.page.getByText('Pending edit available for review.').count(),0);
 await ui.page.getByRole('button',{name:'Logout',exact:true}).click();
 await signIn(instructor.email);
 await ui.page.goto(`${VITE_URL}/instructor/attendance?session=${session.id}`);
 await ui.page.getByRole('button',{name:'Unlock workspace',exact:true}).click();
 await verifyWorkspacePassword(ui.page);
 const secondHandoff=await prepareHandoff();
 await ui.page.getByLabel('Handoff Reference Code').fill(secondHandoff.ref);
 await ui.page.getByRole('button',{name:'Claim Handoff',exact:true}).click();
 await ui.page.getByText('Synthetic Instructor Swimmer',{exact:true}).waitFor();
 await ui.page.getByRole('button',{name:'Review pending edit'}).click();
 const review=ui.page.getByRole('dialog',{name:'Review pending results'});
 await review.getByText('Attendance: absent').waitFor();
 await review.getByRole('button',{name:'Save reviewed edits'}).click();await review.waitFor({state:'detached'});
 const afterRetry=await api(instructor, `/api/sessions/${session.id}/results?classId=${first.id}`);
 assert.equal(afterRetry.records.find(r=>r.kind==='attendance'&&!r.deleted).revision,saved.revision);
 await ui.context.close();
} finally { await browser.close(); }
console.log('test-new-schema-c1-instructor: all assertions passed');
