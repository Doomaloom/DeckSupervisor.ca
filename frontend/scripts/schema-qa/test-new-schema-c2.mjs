// Synthetic data only; run under scripts/schema-qa.sh.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import assert from 'node:assert/strict';
import { seedSwimmingStaff, createSwimmingSession, linkSwimmingClasses, signUp, signInViaUi, launchBrowser, api, psql } from './new-schema-qa.mjs';

const { supervisor, instructor } = await seedSwimmingStaff('c2');
const outsider = await signUp('c2-outsider@example.test', 'Other', 'Instructor');
const session = await createSwimmingSession(supervisor, { end_time: '09:30' });
await linkSwimmingClasses(supervisor, session, instructor, [{ code:'A', start_time:'09:00', end_time:'09:30' }]);
const dates = ['2040-01-07', '2040-01-14'];
await api(supervisor, `/api/sessions/${session.id}/shifts`, { method: 'POST', body: { dates } });
const classId = psql(`select id from public.classes where session_id = '${session.id}' and code = 'A'`);
const curriculumPath = '/api/curriculum/00000000-0000-0000-0000-000000005001';
const rolls = ({skills}) => skills.map(skill => skill.skill_id).filter(id => id.startsWith('Splash1:7')).sort();
const current = await api(instructor, curriculumPath);
assert.equal(current.version, 'reportcards-1235f5a7e24f');
assert.deepEqual(rolls(current), ['Splash1:7-back-to-front', 'Splash1:7-front-to-back']);
const historical = await api(instructor, curriculumPath + '?version=templates-b50c7f987e101b7e');
assert.equal(historical.version, 'templates-b50c7f987e101b7e');
assert.deepEqual(rolls(historical), ['Splash1:7']);
const path = `/api/instructor/sessions/${session.id}/classes/${classId}/plans/2040-01-07`;
const batch = `/api/instructor/sessions/${session.id}/plans/read`;
const selection = { classes: [{ class_id: classId, weeks: dates }], include_rosters: false };
assert.equal((await outsider.client.request(path)).status, 403);
await api(outsider, batch, { method:'POST', body:selection }, 403);
const auth = await fetch(process.env.QA_AUTH_URL+'/auth/v1/token?grant_type=password', {method:'POST',headers:{'Content-Type':'application/json','apikey':process.env.QA_ANON_KEY},body:JSON.stringify({email:instructor.email,password:'Synthetic-test-only-42!'})}).then(r=>r.json());
const probe = await fetch(`${process.env.QA_GATEWAY_URL}/rest/v1/rpc/read_lesson_plan`, {method:'POST',headers:{'Content-Type':'application/json','apikey':process.env.QA_ANON_KEY,authorization:`Bearer ${auth.access_token}`},body:JSON.stringify({p_session:session.id,p_class:classId,p_week:'2040-01-07'})});
assert.ok(probe.ok, `gateway plan read failed with status ${probe.status}`);
const browser = await launchBrowser();
try {
    const { context, page, expectNext409, assertClean } = await signInViaUi(browser, instructor.email);
    const requests = [];
    const reads = [];
    let leaked = false;
    page.on('request', request => {
        const { pathname } = new URL(request.url());
        if (!pathname.startsWith('/api/')) return;
        requests.push(request.method() + ' ' + pathname);
        if (pathname === batch) reads.push(request.postDataJSON());
        leaked ||= (request.postData() ?? '').includes('Synthetic C2 Swimmer');
    });
    const csv = [
        'EventID,ServiceName,Day,Time,Schedule,Booked,Name,Facility',
        'A,Swimmer 1,Sa,09:00 - 09:30,2040-01-01 to 2040-03-31,1,Synthetic C2 Swimmer,Cedar Pool',
    ].join('\n');
    await page.getByRole('button', {name:/Instructor.*Cedar Pool.*Open session/}).click();
    const [file] = await Promise.all([
        page.waitForEvent('filechooser'),
        page.getByRole('button', { name: 'Upload session CSV', exact: true }).click(),
    ]);
    await file.setFiles({ name:'c2.csv', mimeType:'text/csv', buffer:Buffer.from(csv) });
    await page.getByRole('link', {name:'Plan Swimmer 1, 09:00 to 09:30, A', exact:true}).click();
    const add = page.getByRole('button', {name:'Add activity', exact:true});
    await add.waitFor();
    assert.deepEqual(requests.filter(p => p.includes('/enrolments')), [`POST /api/sessions/${session.id}/enrolments/match`]);
    assert.deepEqual(requests.filter(p => p.endsWith('/classes')), []);
    const planReads = () => requests.filter(p => p.includes('/plans/') && !p.startsWith('PUT '));
    assert.deepEqual(reads, [selection]);
    await page.getByRole('button', {name:'Next week'}).click();
    await page.getByText('Week 2 | 2040-01-14').waitFor();
    await add.waitFor();
    await page.getByRole('button', {name:'Previous week'}).click();
    await page.getByText('Week 1 | 2040-01-07').waitFor();
    await add.click();
    assert.deepEqual(planReads(), ['POST ' + batch], 'both weeks share a single authorized read');
    if (await page.getByLabel('Curriculum level', {exact:true}).count()) await page.getByLabel('Curriculum level', {exact:true}).selectOption('Splash1');
    await page.getByLabel('Skill 1', {exact:true}).selectOption({index:1});
    await page.getByLabel('Custom activity for row 1', {exact:true}).click();
    const saved = page.waitForResponse(r => r.url().includes('/plans/') && r.request().method()==='PUT' && r.status()===200 && r.request().postData()?.includes('Synthetic float drill'));
    await page.getByLabel('Activity / drill 1', {exact:true}).fill('Synthetic float drill');
    await saved;
    await page.reload();
    await page.getByLabel('Activity / drill 1', {exact:true}).waitFor();
    assert.deepEqual(planReads(), ['POST ' + batch, 'POST ' + batch], 'reload checks the saved plan again');
    assert.equal(await page.getByLabel('Activity / drill 1', {exact:true}).inputValue(), 'Synthetic float drill');
    assert.equal(psql(`select count(*) from public.lesson_plans where class_id='${classId}' and rows::text like '%Synthetic float drill%'`), '1');
    // The documented direct API supports body revisions and rejects stale writes.
    expectNext409();
    const direct = await page.evaluate(async path => {
        const read = await fetch(path, { credentials: 'include' }).then(r => r.json());
        const stale = await fetch(path, { method: 'PUT', credentials: 'include', headers: {'Content-Type':'application/json'}, body: JSON.stringify({rows: [], expected_revision: 0}) });
        return { read, stale: stale.status };
    }, path);
    assert.ok(Array.isArray(direct.read.rows));
    assert.ok(direct.read.revision > 0);
    assert.equal(direct.stale, 409);
    // Insert a real library activity and ensure its structured kind survives reload.
    await page.getByLabel('Browse library for row 1', {exact:true}).click();
    const library = page.getByRole('dialog', {name:'Activity Library'});
    await library.locator('details > summary').first().click();
    const librarySave = page.waitForResponse(r => r.url().includes('/plans/') && r.request().method()==='PUT' && r.status()===200);
    await library.getByRole('button', {name:/^Use /}).first().click();
    await librarySave;
    await page.reload();
    await page.getByText('Library activity 2', {exact:true}).waitFor();
    assert.equal(psql(`select count(*) from public.lesson_plans where class_id='${classId}' and rows::text like '%\"kind\": \"library\"%'`), '1');

    // Build a structured workout from three shipped presets and persist it.
    await page.getByLabel('Curriculum level', {exact:true}).selectOption('Splash6');
    await page.getByRole('button', {name:'Add activity', exact:true}).click();
    await page.getByLabel('Skill 2', {exact:true}).selectOption('Workout 300 m 15 sec. rests; 4 x 25m back crawl with 15 sec. rests;');
    await page.getByLabel('Use custom workout for row 2', {exact:true}).click();
    const workout = page.getByRole('dialog', {name:'Workout builder'});
    await workout.getByLabel('Workout title').fill('Synthetic workout');
    for (const section of ['warm-up', 'main set', 'cool-down']) {
        await workout.getByLabel(`Choose ${section} preset`).selectOption({index:1});
    }
    const workoutSave = page.waitForResponse(r => r.url().includes('/plans/') && r.request().method()==='PUT' && r.status()===200 && r.request().postData()?.includes('Synthetic workout'));
    await workout.getByRole('button', {name:'Use workout', exact:true}).click();
    await workoutSave;
    await page.reload();
    await page.getByLabel('Workout summary 2').waitFor();
    assert.match(await page.getByLabel('Workout summary 2').innerText(), /Synthetic workout/);
    assert.equal(psql(`select count(*) from public.lesson_plans where class_id='${classId}' and rows::text like '%Synthetic workout%'`), '1');
    assert.deepEqual(reads, Array(4).fill(selection), 'one authorized batch for each opening or reload');
    assert.equal(psql(`select count(*) from public.lesson_plans where class_id='${classId}'`), '1', 'switching weeks must not save empty plans');
    assert.equal(leaked, false, 'private roster names must stay on the device');
    assertClean();
    await context.close();
    console.log('PASS: standalone instructor saved and reloaded a lesson plan; outsider denied');
} finally { await browser.close(); }

// Publish a third version in the disposable QA database after checking both seeds.
const release = execFileSync('python3', [
    fileURLToPath(new URL('../../../scripts/generate-result-curriculum.py', import.meta.url)),
    '--swimming-release', '-', '--retire', current.version,
    fileURLToPath(new URL('./c2-curriculum.json', import.meta.url)),
], {encoding: 'utf8'});
psql(`begin;\n${release}\ncommit;`);
const published = await api(instructor, curriculumPath);
assert.equal(published.version, 'c2-reviewed');
assert.deepEqual(published.skills, [
    {level: 'Splash1', skill_id: 'Splash1:roll', criteria: ['Splash1:roll:1', 'Splash1:roll:2']},
    {level: 'Splash2', skill_id: 'Splash2:float', criteria: ['Splash2:float:1']},
]);
assert.deepEqual(published.skills, JSON.parse(psql(`
    select json_agg(json_build_object('level', level, 'skill_id', skill_id, 'criteria', criteria) order by level, skill_id)
    from public.result_curriculum where version = 'c2-reviewed'`)));
assert.equal(psql(`select version from public.curriculum_versions
    where program_id = '00000000-0000-0000-0000-000000005001' and retired_at is null`), published.version);
for (const prior of [current, historical]) {
    assert.deepEqual(await api(instructor, curriculumPath + '?version=' + prior.version), prior);
}
