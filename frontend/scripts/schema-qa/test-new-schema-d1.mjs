import { verifyWorkspacePassword } from "../verify-workspace-password.mjs";
// Synthetic end-to-end browser rendezvous on scripts/schema-qa.sh.
import assert from 'node:assert/strict';
import { CEDAR_CENTRE_ID, SWIMMING_PROGRAM_ID, VITE_URL, api, createSwimmingSession, launchBrowser, linkSwimmingClasses, psql, seedSwimmingStaff, signInViaUi } from './new-schema-qa.mjs';
const {supervisor,instructor}=await seedSwimmingStaff('d1browser');
const pool=psql(`insert into public.centre_pools (centre_id,name) values ('${CEDAR_CENTRE_ID}','D1 Pool') returning id`);
const session=await createSwimmingSession(supervisor);
await linkSwimmingClasses(supervisor,session,instructor,[{code:'D101',pool_id:pool,start_time:'09:00',end_time:'09:30'}]);
const detail=await api(supervisor,`/api/sessions/current/${session.id}`), cls=detail.classes[0];
const shift=psql(`insert into public.shifts (centre_id,program_id,starts_at,ends_at,created_by_account_id) values ('${CEDAR_CENTRE_ID}','${SWIMMING_PROGRAM_ID}','2040-01-07 14:00+00','2040-01-07 17:00+00','${supervisor.id}') returning id`);
psql(`insert into public.meetings (class_id,program_id,centre_id,shift_id,lesson_date,starts_at,ends_at) values ('${cls.id}','${SWIMMING_PROGRAM_ID}','${CEDAR_CENTRE_ID}','${shift}','2040-01-07','2040-01-07 14:00+00','2040-01-07 14:30+00')`);
await api(instructor,`/api/instructor/sessions/${session.id}/classes/${cls.id}/plans/2040-01-07`,{method:'PUT',body:{expected_revision:0,curriculum_level:'Splash1',rows:[{skill:'Float',activity:'Synthetic drill',location:'Shallow end',duration:5}]}});
const browser=await launchBrowser();
try {
 const sender=await signInViaUi(browser,supervisor.email);
 await sender.page.goto(`${VITE_URL}/rosters`);
 const picker=sender.page.getByRole('combobox',{name:'Current session'}); await picker.locator(`option[value="${session.id}"]`).waitFor({state:'attached'}); await picker.selectOption(session.id); await sender.page.getByRole('button',{name:'Unlock workspace',exact:true}).click();
 await verifyWorkspacePassword(sender.page);
 const csv=['EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName,AttendeePhone','D101,Splash 1,Saturday,9:00 AM - 9:30 AM,From 2040-01-01 to 2040-03-31,Cedar Pool,Synthetic D1 Swimmer,555-0199'].join('\n');
 const [file]=await Promise.all([sender.page.waitForEvent('filechooser'),sender.page.getByRole('button',{name:'Import Roster CSV',exact:true}).click()]); await file.setFiles({name:'synthetic.csv',mimeType:'text/csv',buffer:Buffer.from(csv)}); await sender.page.getByText('Synthetic D1 Swimmer',{exact:true}).waitFor();
 await sender.page.getByRole('link',{name:'Device Exports',exact:true}).click();
 await sender.page.getByRole('option',{name:detail.instructors[0].display_name}).waitFor({state:'attached'}).catch(async e=>{console.error('Device export:',(await sender.page.locator('body').innerText()).replaceAll('Synthetic D1 Swimmer','[name]'));throw e}); await sender.page.getByRole('combobox',{name:'Instructor',exact:true}).selectOption(detail.instructors[0].id);
 await sender.page.getByLabel('Tablet package preview').getByText(/Synthetic D1 Swimmer/).waitFor({timeout:6000}).catch(async e=>{console.error('Preview:',(await sender.page.locator('body').innerText()).replaceAll('Synthetic D1 Swimmer','[name]').replaceAll('555-0199','[contact]'));throw e});
 await sender.page.getByLabel('Recipient email').fill(instructor.email); await sender.page.getByRole('button',{name:'Look up recipient'}).click(); await sender.page.getByText(/Recipient:/).waitFor();
 await sender.page.getByRole('button',{name:'Prepare encrypted package'}).click();
 const id=(await sender.page.getByText('Handoff ID:',{exact:false}).locator('code').innerText()); const ref=(await sender.page.getByText('Reference:',{exact:false}).locator('code').innerText());
 const recipient=await signInViaUi(browser,instructor.email);
 await recipient.page.goto(`${VITE_URL}/device-exports`); const recipientPicker=recipient.page.getByRole('combobox',{name:'Current session'}); await recipientPicker.locator(`option[value="${session.id}"]`).waitFor({state:'attached'}); await recipientPicker.selectOption(session.id); await recipient.page.getByRole('button',{name:'Unlock workspace',exact:true}).click();
 // A late response from session selection can still refresh the original signed
 // envelope. Password verification must keep that live provider session intact.
 const [verification, access] = await Promise.all([
     recipient.page.waitForResponse('**/api/auth/sign-in'),
     recipient.page.waitForResponse('**/api/account'),
     verifyWorkspacePassword(recipient.page),
 ]);
 assert.equal(verification.status(), 200);
 assert.equal(access.status(), 200);
 const rotated = (await verification.headerValues('set-cookie')).some(value =>
     /^decksupervisor_(access|refresh)_token=/.test(value));
 assert.equal(rotated, false, 'workspace verification replaced live provider credentials');
 await recipient.page.getByLabel('Handoff ID').fill(id); await recipient.page.getByLabel('Handoff reference').fill(ref);
 const approvalResponse = method => recipient.page.waitForResponse(response =>
     response.request().method() === method && new URL(response.url()).pathname === `/api/handoffs/${id}/tablet-approval`);
 const [idle] = await Promise.all([
     approvalResponse('GET'),
     approvalResponse('POST').then(response => assert.equal(response.status(), 201, 'recipient could not start tablet pairing')),
     recipient.page.getByRole('button',{name:'Start tablet request'}).click(),
 ]);
 assert.equal(idle.status(), 200, 'recipient could not poll tablet pairing');
 assert.deepEqual(await idle.json(), { pending: false, attempt_id: '' });
 const code=(await recipient.page.getByText(/Tablet code:/).locator('strong').innerText());
 const serverUrl=await recipient.page.getByText(/Share Server URL:/).locator('code').innerText();
 const pending=fetch(`${serverUrl}/api/device-shares/redeem`,{method:'POST',headers:{'Content-Type':'application/json',Origin:VITE_URL},body:JSON.stringify({code})});
 const approve=recipient.page.getByRole('button',{name:'Approve this tablet'}); await approve.waitFor({state:'visible'}); await recipient.page.getByText(/A tablet is waiting/).waitFor(); await approve.click();
 const response=await pending; assert.equal(response.status,200,'tablet redemption failed');
 const result=await response.json(); assert.equal(result.package.courses[0].swimmers[0].name,'Synthetic D1 Swimmer'); assert.equal(result.package.courses[0].lessonPlans[0].rows[0].activity,'Synthetic drill'); assert.ok(!JSON.stringify(result.package).includes('555-0199'));
 await sender.context.close(); await recipient.context.close();
} finally { await browser.close(); }
console.log('test-new-schema-d1: browser rendezvous passed');
