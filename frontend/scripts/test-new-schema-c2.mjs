// Synthetic data only; run under scripts/schema-qa.sh.
import assert from 'node:assert/strict';
import { seedSwimmingStaff, createSwimmingSession, linkSwimmingClasses, signUp, signInViaUi, launchBrowser, api, psql, VITE_URL } from './new-schema-qa.mjs';

const { supervisor, instructor } = await seedSwimmingStaff('c2');
const outsider = await signUp('c2-outsider@example.test', 'Other', 'Instructor');
const session = await createSwimmingSession(supervisor);
await linkSwimmingClasses(supervisor, session, instructor, [{ code:'A', start_time:'09:00', end_time:'09:30' }]);
await api(supervisor, `/api/sessions/${session.id}/shifts`, { method: 'POST', body: { dates: ['2040-01-07'] } });
const classId = psql(`select id from public.classes where session_id = '${session.id}' and code = 'A'`);
const curriculum = await api(instructor, '/api/curriculum/00000000-0000-0000-0000-000000005001?version=templates-b50c7f987e101b7e');
assert.equal(curriculum.version, 'templates-b50c7f987e101b7e');
assert.ok(curriculum.skills.length > 0);
const path = `/api/instructor/sessions/${session.id}/classes/${classId}/plans/2040-01-07`;
assert.equal((await outsider.client.request(path)).status, 403);
const auth = await fetch('http://127.0.0.1:18086/auth/v1/token?grant_type=password', {method:'POST',headers:{'Content-Type':'application/json','apikey':process.env.QA_ANON_KEY},body:JSON.stringify({email:instructor.email,password:'Synthetic-test-only-42!'})}).then(r=>r.json());
const probe = await fetch(`${process.env.QA_GATEWAY_URL}/rest/v1/rpc/read_lesson_plan`, {method:'POST',headers:{'Content-Type':'application/json','apikey':process.env.QA_ANON_KEY,authorization:`Bearer ${auth.access_token}`},body:JSON.stringify({p_session:session.id,p_class:classId,p_week:'2040-01-07'})});
if (!probe.ok) throw new Error(`gateway plan read ${probe.status}: ${await probe.text()}`);
const browser = await launchBrowser();
try {
    const { context, page } = await signInViaUi(browser, instructor.email);
    await page.goto(`${VITE_URL}/instructor`);
    await page.getByRole('button', {name:/Winter 2040/}).first().click();
    await page.getByRole('link', {name:/Plan Swimmer 1/}).first().click();
    try { await page.getByRole('button', {name:'Add activity', exact:true}).click({timeout:10000}); } catch (error) { console.error('PAGE:', (await page.locator('body').innerText()).slice(0,3000)); throw error; }
    if (await page.getByLabel('Curriculum level', {exact:true}).count()) await page.getByLabel('Curriculum level', {exact:true}).selectOption('Splash1');
    await page.getByLabel('Skill 1', {exact:true}).selectOption({index:1});
    await page.getByLabel('Custom activity for row 1', {exact:true}).click();
    const saved = page.waitForResponse(r => r.url().includes('/plans/') && r.request().method()==='PUT' && r.status()===200);
    await page.getByLabel('Activity / drill 1', {exact:true}).fill('Synthetic float drill');
    await saved;
    await page.reload();
    await page.getByLabel('Activity / drill 1', {exact:true}).waitFor();
    assert.equal(await page.getByLabel('Activity / drill 1', {exact:true}).inputValue(), 'Synthetic float drill');
    assert.equal(psql(`select count(*) from public.lesson_plans where class_id='${classId}' and rows::text like '%Synthetic float drill%'`), '1');
    await context.close();
    console.log('PASS: standalone instructor saved and reloaded a lesson plan; outsider denied');
} finally { await browser.close(); }
