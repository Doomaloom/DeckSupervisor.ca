// Synthetic end-to-end browser rendezvous on scripts/schema-qa.sh.
import assert from 'node:assert/strict';
import {
    CEDAR_CENTRE_ID, SWIMMING_PROGRAM_ID, VITE_URL, api, browserWrite, createSwimmingSession,
    launchBrowser, linkSwimmingClasses, psql, seedSwimmingStaff, signInViaUi,
} from './new-schema-qa.mjs';

const { supervisor, instructor } = await seedSwimmingStaff('d1browser');
const pool = psql(`insert into public.centre_pools (centre_id, name) values ('${CEDAR_CENTRE_ID}', 'D1 Pool') returning id`);
const session = await createSwimmingSession(supervisor);
await linkSwimmingClasses(supervisor, session, instructor, [
    { code: 'D101', pool_id: pool, start_time: '09:00', end_time: '09:30' },
]);
const detail = await api(supervisor, `/api/sessions/current/${session.id}`);
const cls = detail.classes[0];
const lessons = [['2040-01-07', 'Synthetic drill'], ['2040-01-14', 'Synthetic review']];
for (const [date, activity] of lessons) {
    const shift = psql(`
        insert into public.shifts (centre_id, program_id, starts_at, ends_at, created_by_account_id)
        values ('${CEDAR_CENTRE_ID}', '${SWIMMING_PROGRAM_ID}', '${date} 14:00+00', '${date} 17:00+00', '${supervisor.id}')
        returning id
    `);
    psql(`
        insert into public.meetings (class_id, program_id, centre_id, shift_id, lesson_date, starts_at, ends_at)
        values ('${cls.id}', '${SWIMMING_PROGRAM_ID}', '${CEDAR_CENTRE_ID}', '${shift}',
                '${date}', '${date} 14:00+00', '${date} 14:30+00')
    `);
    await api(instructor, `/api/instructor/sessions/${session.id}/classes/${cls.id}/plans/${date}`, {
        method: 'PUT',
        body: {
            expected_revision: 0, curriculum_level: 'Splash1',
            rows: [{ skill: 'Float', activity, location: 'Shallow end', duration: 5 }],
        },
    });
}

const csv = [
    'EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName,AttendeePhone',
    'D101,Splash 1,Saturday,9:00 AM - 9:30 AM,From 2040-01-01 to 2040-03-31,Cedar Pool,Synthetic D1 Swimmer,555-0199',
].join('\n');
const registrationPath = `/api/sessions/${session.id}/enrolments`;
const plansPath = `/api/instructor/sessions/${session.id}/plans/read`;

// Both accounts need a local roster to open Device Exports. Only the
// supervisor can write the schedule or register a swimmer.
async function loadRoster(page, matchOnly) {
    const paths = [];
    let sentPrivateData = false;
    page.on('request', req => {
        const path = new URL(req.url()).pathname;
        if (!path.startsWith('/api/')) return;
        paths.push(path);
        const sent = `${req.url()} ${req.postData() ?? ''}`.toLowerCase();
        if (['synthetic d1 swimmer', 'synthetic%20d1%20swimmer', '555-0199', '5550199', 'synthetic.csv']
            .some(marker => sent.includes(marker))) sentPrivateData = true;
    });
    const [file] = await Promise.all([
        page.waitForEvent('filechooser'),
        page.getByRole('button', { name: 'Upload CSV', exact: true }).click(),
    ]);
    await file.setFiles({ name: 'synthetic.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    const path = matchOnly ? registrationPath + '/match' : registrationPath;
    const result = await browserWrite(page, 'POST', path,
        () => page.getByRole('button', { name: /Load existing session/i }).click());
    assert.equal(result.classes.length, 1);
    assert.equal(result.classes[0].class_id, cls.id);
    const [enrolmentId] = result.classes[0].enrolment_ids;
    assert.ok(enrolmentId, 'the roster must identify the booked swimmer');
    return {
        enrolmentId,
        check() {
            assert.equal(sentPrivateData, false, 'the browser sent private roster data in plaintext');
            assert.deepEqual(paths.filter(p => /\/enrolments(?:\/|$)/.test(p)), [path],
                'each account should send one session-wide enrolment request');
            // The sender changed the class level to Splash 1 in the CSV.
            assert.equal(paths.filter(p => p.endsWith('/csv-schedule')).length, matchOnly ? 0 : 1);
            if (!matchOnly) assert.deepEqual(paths.filter(p => p.includes('/plans/')), [plansPath],
                'the package should read all lesson dates in one batch');
        },
    };
}

function checkPackage(pkg) {
    const [course] = pkg.courses;
    assert.equal(course.swimmers[0].name, 'Synthetic D1 Swimmer');
    assert.deepEqual(course.lessonPlans.map(plan => [plan.date, plan.rows[0].activity]), lessons);
    assert.ok(!/555-?0199/.test(JSON.stringify(pkg)), 'the package must omit contact details');
}

const browser = await launchBrowser();
try {
    const sender = await signInViaUi(browser, supervisor.email);
    const sent = await loadRoster(sender.page, false);
    await sender.page.getByRole('link', { name: 'Go to Rosters', exact: true }).click();
    await sender.page.getByText('Synthetic D1 Swimmer', { exact: true }).waitFor();
    await sender.page.getByRole('link', { name: 'Device Exports', exact: true }).click();
    await sender.page.getByRole('option', { name: detail.instructors[0].display_name }).waitFor({ state: 'attached' });
    const [planRead] = await Promise.all([
        sender.page.waitForRequest(req => new URL(req.url()).pathname === plansPath),
        sender.page.getByRole('combobox', { name: 'Instructor', exact: true }).selectOption(detail.instructors[0].id),
    ]);
    assert.equal(planRead.method(), 'POST');
    assert.deepEqual(planRead.postDataJSON(), {
        instructor_id: detail.instructors[0].id, include_rosters: false,
        classes: [{ class_id: cls.id, weeks: lessons.map(([date]) => date) }],
    });
    const preview = sender.page.getByLabel('Tablet package preview').getByLabel('Package contents');
    await preview.waitFor({ timeout: 6000 });
    checkPackage(JSON.parse(await preview.innerText()));

    await sender.page.getByLabel('Recipient email').fill(instructor.email);
    await sender.page.getByRole('button', { name: 'Look up recipient' }).click();
    await sender.page.getByText(/Recipient:/).waitFor();
    await sender.page.getByRole('button', { name: 'Prepare encrypted package' }).click();
    const id = await sender.page.getByText('Handoff ID:', { exact: false }).locator('code').innerText();
    const ref = await sender.page.getByText('Reference:', { exact: false }).locator('code').innerText();

    const recipient = await signInViaUi(browser, instructor.email);
    const matched = await loadRoster(recipient.page, true);
    assert.equal(matched.enrolmentId, sent.enrolmentId);
    await recipient.page.getByRole('link', { name: 'Tablet Delivery', exact: true }).click();
    assert.equal(await recipient.page.getByRole('button', { name: /lock workspace/i, includeHidden: true }).count(), 0);
    await recipient.page.getByLabel('Handoff ID').fill(id);
    await recipient.page.getByLabel('Handoff reference').fill(ref);
    const approvalResponse = method => recipient.page.waitForResponse(response =>
        response.request().method() === method && new URL(response.url()).pathname === `/api/handoffs/${id}/tablet-approval`);
    const [idle] = await Promise.all([
        approvalResponse('GET'),
        approvalResponse('POST').then(response => assert.equal(response.status(), 201, 'recipient could not start tablet pairing')),
        recipient.page.getByRole('button', { name: 'Start tablet request' }).click(),
    ]);
    assert.equal(idle.status(), 200, 'recipient could not poll tablet pairing');
    assert.deepEqual(await idle.json(), { pending: false, attempt_id: '' });
    const code = await recipient.page.getByText(/Tablet code:/).locator('strong').innerText();
    const serverUrl = await recipient.page.getByText(/Share Server URL:/).locator('code').innerText();
    assert.ok(serverUrl.startsWith(`${VITE_URL}/api/tablet/`), 'tablet must redeem against the local QA service');
    const pending = fetch(`${serverUrl}/api/device-shares/redeem`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Origin: VITE_URL }, body: JSON.stringify({ code }),
    });
    const approve = recipient.page.getByRole('button', { name: 'Approve this tablet' });
    await approve.waitFor({ state: 'visible' });
    await recipient.page.getByText(/A tablet is waiting/).waitFor();
    await approve.click();
    const response = await pending;
    assert.equal(response.status, 200, 'tablet redemption failed');
    const result = await response.json();
    checkPackage(result.package);
    await recipient.page.getByText('Tablet request approved.', { exact: true }).waitFor();
    sent.check();
    matched.check();
    sender.assertClean();
    recipient.assertClean();
    await sender.context.close();
    await recipient.context.close();
} finally {
    await browser.close();
}
console.log('test-new-schema-d1: browser rendezvous passed');
