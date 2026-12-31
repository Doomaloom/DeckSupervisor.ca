// Run with bash scripts/schema-qa.sh node frontend/scripts/schema-qa/test-new-schema-past-csv.mjs.
import assert from 'node:assert/strict';
import { api, signUp, signInViaUi, launchBrowser, VITE_URL } from './new-schema-qa.mjs';

const owner = await signUp('past-creator@example.test', 'Lake', 'Creator');
const other = await signUp('past-other@example.test', 'Lake', 'Other');
const browser = await launchBrowser();
const { page } = await signInViaUi(browser, owner.email);
const errors = [];
page.setDefaultTimeout(14000);
page.on('response', response => {
    const path = new URL(response.url()).pathname;
    if (response.status() >= 400 && !path.startsWith('/api/schematics/')) errors.push([response.status(), path]);
});
page.on('pageerror', error => errors.push(error.message));
const upload = async () => {
    await page.getByRole('button', { name: 'Upload CSV', exact: true }).waitFor();
    await page.locator('input[type=file]').first().setInputFiles({
        name: 'past.csv', mimeType: 'text/csv', buffer: Buffer.from([
            'EventID,ServiceName,Day,Time,Schedule,Booked,Name,Facility',
            '7349,Swimmer 1,Sa,09:00 - 09:30,2022-09-03 to 2022-09-24,1,Synthetic Swimmer,Lake Pool',
        ].join('\n')),
    });
};
try {
    assert.equal((await api(owner, '/api/account')).capabilities.designations.length, 0);
    await upload();
    await page.getByRole('button', { name: /Prepare new session .*Lake Pool/i }).click();
    await page.getByRole('textbox', { name: 'Instructor 1' }).fill('Taylor');
    await page.getByRole('button', { name: 'Create session and continue to schedule' }).click();
    await page.getByText('Save Schedule', { exact: true }).first().waitFor();
    const mine = await api(owner, '/api/sessions/mine');
    assert.equal(mine.sessions.length, 1);
    assert.equal(mine.sessions[0].access, 'responsible');
    assert.equal(mine.sessions[0].centre_name, 'Lake Pool');
    assert.equal((await api(owner, '/api/account')).capabilities.designations.length, 0);
    assert.deepEqual((await api(other, '/api/sessions/mine')).sessions, []);
    const denied = await other.client.request('/api/sessions/current/' + mine.sessions[0].id);
    assert.ok([403, 404].includes(denied.status));
    await page.goto(VITE_URL + '/');
    await page.getByText('No active sessions yet. Upload a CSV to get started.').waitFor();
    await page.getByRole('link', { name: 'View past sessions' }).click();
    await page.getByText('Lake Pool', { exact: true }).click();
    await page.waitForURL(/\/setup$/);
    await page.getByText('Save Schedule', { exact: true }).first().waitFor();
    await page.getByRole('link', { name: 'Go to Rosters' }).click();
    await page.getByText(/Synthetic Swimmer/).first().waitFor();
    await page.getByRole('link', { name: 'Manage Session', exact: true }).click();
    const centre = page.getByRole('combobox', { name: 'Centre', exact: true });
    await centre.waitFor();
    assert.equal(await centre.locator('option:checked').innerText(), 'Lake Pool');
    assert.equal(await page.getByRole('button', { name: 'New Session', exact: true }).count(), 0);
    await page.goto(VITE_URL + '/');
    await upload();
    await page.getByText(/Existing session/).first().waitFor();
    assert.equal(await page.getByRole('button', { name: /Prepare new session .*Lake Pool/i }).count(), 0);
    assert.deepEqual(errors, []);
    console.log('Past CSV creation, supervisor setup, isolation, reopening, roster and repeat matching passed.');
} catch (error) {
    console.error(errors, (await page.locator('body').innerText()).slice(-700));
    throw error;
} finally {
    await browser.close();
}
