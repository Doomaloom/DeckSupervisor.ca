// Run with bash scripts/schema-qa.sh node frontend/scripts/schema-qa/test-new-schema-guided-setup.mjs.
import assert from 'node:assert/strict';
import { seedSwimmingStaff, signInViaUi, launchBrowser, psql } from './new-schema-qa.mjs';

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
    // Pause both network phases, independent of the speed of the test machine.
    const create = Promise.withResolvers();
    const setup = Promise.withResolvers();
    const snapshot = /\/api\/sessions\/[^/]+\/enrolments\?include=setup$/;
    await page.route('**/api/sessions', async route => {
        await create.promise;
        await route.continue();
    });
    await page.route(snapshot, async route => {
        await setup.promise;
        await route.continue();
    });
    await page.getByRole('button', { name: 'Upload CSV', exact: true }).waitFor();
    await page.locator('input[type=file]').first().setInputFiles({
        name: 'guided.csv', mimeType: 'text/csv', buffer: Buffer.from(csv),
    });
    await page.getByRole('button', { name: /Create new session .*Juniper/i }).click();
    const main = page.locator('main');
    const fields = main.getByRole('textbox');
    await fields.first().waitFor();
    assert.equal(await fields.count(), 3);
    await page.getByRole('button', { name: 'Remove instructor 2' }).click();
    await fields.first().fill('Coach');
    const checking = page.waitForRequest(snapshot);
    create.resolve();
    await checking;
    assert.equal(await fields.count(), 2);
    await page.keyboard.type(' Blake');
    setup.resolve();
    await main.getByText('Save and continue', { exact: true }).waitFor();
    assert.equal(await fields.first().inputValue(), 'Coach Blake');
    assert.ok(await fields.first().evaluate(el => document.activeElement === el));
    assert.equal(await main.getByText('Exit setup').count(), 0);
    assert.equal(await page.getByText('Roster loaded.', { exact: true }).count(), 0);
    await fields.nth(1).fill('Coach Morgan');
    await main.getByText('Save and continue', { exact: true }).click();
    await main.getByText('Save Schedule', { exact: true }).first().waitFor();
    assert.equal(await main.getByText(/Include cover page|Revision 0|Unsaved changes|Saving will change/).count(), 0);
    const session = "select session_id from public.classes where code = '7149'";
    assert.equal(psql('select count(*) from public.classes where active and session_id in (' + session + ')'), '6');
    assert.equal(psql('select count(*) from public.session_instructors where active and session_id in (' + session + ')'), '2');

    await page.setViewportSize({ width: 390, height: 840 });
    await page.getByRole('button', { name: 'Open setup tasks' }).click();
    const rail = page.locator('#layout-sidebar');
    for (const name of ['Exit setup', 'Go to Rosters', 'Home']) {
        await rail.getByRole('link', { name, exact: true }).waitFor();
    }
    await rail.getByRole('button', { name: /Add instructors/ }).click();
    await fields.first().waitFor();
    assert.equal(await fields.count(), 2);
    assert.equal(await fields.nth(1).inputValue(), 'Coach Morgan');
    console.log('Guided CSV setup, editing during import, instructor removal and mobile sidebar passed.');
} finally {
    await browser.close();
}
