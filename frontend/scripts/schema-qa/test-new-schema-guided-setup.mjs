// Run with bash scripts/schema-qa.sh node frontend/scripts/schema-qa/test-new-schema-guided-setup.mjs.
import assert from 'node:assert/strict';
import { api, browserWrite, seedSwimmingStaff, signInViaUi, launchBrowser, psql } from './new-schema-qa.mjs';

const { supervisor } = await seedSwimmingStaff('guided');
const browser = await launchBrowser();
try {
    const { page } = await signInViaUi(browser, supervisor.email);
    const csv = [
        'EventID,ServiceName,Day,Time,Schedule,Booked,Name,Facility',
        ...Array.from({ length: 6 }, (_, i) => [
            7149 + i, 'Swimmer 1', 'Sa', i < 3 ? '09:00 - 09:30' : '09:30 - 10:00',
            '2033-09-03 to 2033-09-24', 1, 'Test Swimmer ' + i, 'Juniper Hill Pool',
        ].join(',')),
    ].join('\n');
    // The application must defer all creation work until the names are confirmed.
    const create = Promise.withResolvers();
    await page.route('**/api/sessions', async route => {
        await create.promise;
        await route.continue();
    });
    await page.getByRole('button', { name: 'Upload CSV', exact: true }).waitFor();
    await page.locator('input[type=file]').first().setInputFiles({
        name: 'guided.csv', mimeType: 'text/csv', buffer: Buffer.from(csv),
    });
    await page.getByRole('button', { name: /Prepare new session .*Juniper/i }).click();
    const main = page.locator('main');
    const fields = main.getByRole('textbox');
    await fields.first().waitFor();
    assert.equal(await fields.count(), 3);
    await fields.first().fill('Coach Blake');
    await fields.nth(1).fill('Coach Morgan');
    assert.equal(psql("select count(*) from public.classes where code = '7149'"), '0');
    await main.getByText('Create session and continue to schedule').click();
    await page.getByText(/Creating session and importing/).waitFor();
    assert.ok(await fields.first().isDisabled());
    create.resolve();
    await main.getByText('Save Schedule', { exact: true }).first().waitFor();
    assert.equal(await main.getByText(/Include cover page|Revision 0|Unsaved changes|Saving will change/).count(), 0);
    const session = "select session_id from public.classes where code = '7149'";
    assert.equal(psql('select count(*) from public.classes where active and session_id in (' + session + ')'), '6');
    assert.equal(psql('select count(*) from public.session_instructors where active and session_id in (' + session + ')'), '3');

    await page.setViewportSize({ width: 390, height: 840 });
    await page.getByRole('button', { name: 'Open setup tasks' }).click();
    const rail = page.locator('#layout-sidebar');
    for (const name of ['Exit setup', 'Go to Rosters', 'Home']) {
        await rail.getByRole('link', { name, exact: true }).waitFor();
    }
    await rail.getByRole('button', { name: /Add instructors/ }).click();
    await rail.waitFor({ state: 'hidden' });
    await fields.first().waitFor();
    assert.equal(await fields.count(), 3);
    assert.equal(await fields.nth(2).inputValue(), '');
    assert.equal(await fields.nth(1).inputValue(), 'Coach Morgan');
    await fields.first().fill('Blake');
    await main.getByRole('button', { name: 'Save and continue' }).click();
    await main.getByText('Save Schedule', { exact: true }).first().waitFor();
    assert.equal(psql("select count(*) from public.session_instructors where active and display_name = 'Blake' and session_id in (" + session + ")"), '1');
    console.log('Guided CSV setup, deferred creation, partial instructor names and mobile sidebar passed.');
    await checkSchematicImport();
} finally {
    await browser.close();
}

async function checkSchematicImport() {
    const { page, assertClean } = await signInViaUi(browser, supervisor.email);
    const button = name => page.getByRole('button', { name, exact: true });
    const roster = [
        'EventID,ServiceName,Day,Time,Schedule,Booked,Name,Facility',
        ...[123456, 123457, 123458, 123459].map((code, i) => [
            code, 'Swimmer 1', 'Mo', i < 2 ? '09:00 - 09:30' : '09:30 - 10:00',
            '2033-09-05 to 2033-09-26', 1, 'Test Swimmer ' + i, 'Cedar Pool',
        ].join(',')),
    ].join('\n');
    await button('Upload CSV').waitFor();
    await page.locator('input[type=file]').first().setInputFiles({
        name: 'roster.csv', mimeType: 'text/csv', buffer: Buffer.from(roster),
    });
    await page.getByRole('button', { name: /Prepare new session .*Cedar/i }).click();
    await page.getByLabel(/Schematic file/).setInputFiles({
        name: 'pool.csv', mimeType: 'text/csv', buffer: Buffer.from('Jordan,Sam\nBlair,Alex\n123457,123456\n123458,123459'),
    });
    await page.locator('input[value=Jordan]').waitFor();
    const fields = page.getByRole('textbox');
    assert.deepEqual(await fields.evaluateAll(inputs => inputs.map(input => input.value)), ['Jordan', 'Sam']);
    await button('Use manual entry').click();
    await fields.first().fill('Manual');
    await button('Resume Excel import').click();
    assert.equal(await fields.first().inputValue(), 'Jordan');
    assert.equal(await button('Use row 2 for all names').count(), 0);
    await button('Make assignment corrections').click();
    await button('Use row 2 for all names').click();
    await button('A1, Jordan').click();
    assert.deepEqual(await fields.evaluateAll(inputs => inputs.map(input => input.value)), ['Jordan', 'Alex']);
    const { session } = await browserWrite(page, 'POST', '/api/sessions',
        () => button('Create session and continue to schedule').click());
    await button('Save Schedule').first().click();
    await page.waitForURL('**/print');
    const { classes, instructors } = await api(supervisor, '/api/sessions/current/' + session.id);
    assert.ok(instructors.every(i => !i.account_id));
    const assignments = instructors.map(i => ({
        name: i.display_name,
        codes: classes.filter(c => c.session_instructor_id === i.id).map(c => c.code).sort(),
    }));
    assert.deepEqual(assignments, [
        { name: 'Jordan', codes: ['123457', '123458'] },
        { name: 'Alex', codes: ['123456', '123459'] },
    ]);
    assertClean();
    console.log('Schematic import preserved instructor columns through schedule review without linking accounts.');
}
