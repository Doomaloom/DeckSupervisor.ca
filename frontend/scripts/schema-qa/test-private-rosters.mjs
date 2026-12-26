// Run against a disposable database with scripts/schema-qa.sh.
import assert from 'node:assert/strict';
import { api, createSwimmingSession, launchBrowser, linkSwimmingClasses, seedSwimmingStaff, signInViaUi } from './new-schema-qa.mjs';

const { supervisor, instructor } = await seedSwimmingStaff('private-rosters');
const session = await createSwimmingSession(supervisor, { end_time: '09:30' });
await linkSwimmingClasses(supervisor, session, instructor, [
    { code: 'C101', level: 'Private Lesson', start_time: '09:00', end_time: '09:30' },
]);
const detail = await api(supervisor, `/api/sessions/current/${session.id}`);
await api(supervisor, `/api/schematics/${session.id}`, {
    method: 'PUT',
    body: {
        expected_revision: 0,
        data: {
            version: 1, cover: false, spaces: [],
            assignments: [{ instructorId: detail.instructors[0].id, classIds: [detail.classes[0].id], lane: 1, order: 0 }],
        },
    },
});
const csv = [
    'EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName,AttendeePhone,Booked',
    'C101,Private Lesson,Saturday,9:00 AM - 9:30 AM,From 2040-01-01 to 2040-03-31,Cedar Pool,Synthetic Original,555-0199,1',
].join('\n');

const browser = await launchBrowser();
let page;
try {
    const ui = await signInViaUi(browser, supervisor.email);
    page = ui.page;
    page.setDefaultTimeout(8000);
    const button = name => page.getByRole('button', { name, exact: true });
    const tab = name => page.getByRole('tab', { name });
    const dialog = page.getByRole('dialog');
    let leaked = false;
    page.on('request', request => {
        if (!new URL(request.url()).pathname.startsWith('/api/')) return;
        const sent = request.url() + ' ' + (request.postData() ?? '');
        leaked ||= /Synthetic|555-0199|private-roster.csv/.test(sent);
    });
    async function changeGroup(method, action) {
        const [response] = await Promise.all([
            page.waitForResponse(res => res.url().includes('/api/custom-rosters') && res.request().method() === method),
            button(action).click(),
        ]);
        assert.ok(response.ok(), method + ' custom roster returned ' + response.status());
    }
    await page.getByRole('button', { name: /Supervisor.*Cedar Pool.*Open session/i }).click();
    const [file] = await Promise.all([page.waitForEvent('filechooser'), button('Upload session CSV').click()]);
    await file.setFiles({ name: 'private-roster.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await page.getByRole('heading', { name: 'Edit Session Details' }).waitFor();
    await page.getByRole('link', { name: 'Rosters', exact: true }).click();
    await button('Add student').click();
    await dialog.getByLabel('Student name').fill('Synthetic Sibling');
    await dialog.getByLabel('Teaching level').selectOption('Splash 2A');
    await dialog.getByRole('button', { name: 'Add student' }).click();
    const remove = button('Remove Synthetic Sibling');
    await remove.waitFor();
    await page.reload();
    await remove.waitFor();
    const rosterTools = page.getByRole('button', { name: /Import Roster CSV|Roster Handoff|Import & handoff/ });
    assert.equal(await rosterTools.count(), 0);
    await page.getByRole('link', { name: 'Home', exact: true }).click();
    const [refresh] = await Promise.all([page.waitForEvent('filechooser'), button('Upload CSV').click()]);
    await refresh.setFiles({ name: 'private-roster.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await page.getByRole('button', { name: /Load existing session/i }).click();
    await page.getByRole('heading', { name: 'Edit Session Details' }).waitFor();
    await page.getByRole('link', { name: 'Rosters', exact: true }).click();
    await remove.waitFor();
    await tab(/Custom Rosters/).click();
    await button('Create New Custom Roster').click();
    await page.getByRole('checkbox', { name: /Private Lesson/ }).check();
    const sibling = page.getByRole('checkbox', { name: /Synthetic Sibling/ });
    await sibling.check();
    await page.setViewportSize({ width: 390, height: 844 });
    await tab(/^Classes/).click();
    assert.equal(await rosterTools.count(), 0);
    await page.goBack();
    assert.equal(await sibling.isChecked(), true);
    await page.getByRole('tabpanel').locator('[data-component="level-select"]').selectOption('Splash 2A');
    await changeGroup('POST', 'Create Custom Roster');
    await page.reload();
    await tab(/Custom Rosters 1/).waitFor();
    await tab(/^Classes/).click();
    await page.getByRole('button', { name: /Synthetic Sibling.*Added manually.*Splash 2A/ }).click();
    const [print] = await Promise.all([page.waitForEvent('popup'), button('Print').click()]);
    await print.getByText(/Synthetic Sibling/).first().waitFor({ timeout: 8000 });
    await print.close();
    await remove.click();
    await dialog.getByRole('button', { name: 'Remove student' }).click();
    await dialog.getByRole('alert').filter({ hasText: /Custom Rosters/ }).waitFor();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await tab(/Custom Rosters/).click();
    await changeGroup('DELETE', 'Delete');
    await tab(/^Classes/).click();
    await remove.click();
    await dialog.getByRole('button', { name: 'Remove student' }).click();
    await remove.waitFor({ state: 'detached' });
    await page.reload();
    await button('Synthetic Original').waitFor();
    assert.equal(await page.getByRole('button', { name: /Synthetic Sibling/ }).count(), 0);
    await button('Add student').click();
    await dialog.getByLabel('Student name').fill('Synthetic New');
    await dialog.getByRole('button', { name: 'Add student' }).click();
    await page.getByRole('button', { name: /Synthetic New.*Added manually/ }).waitFor();
    assert.equal(leaked, false);
    ui.assertClean();
    console.log('Private additions, reloads, custom group, print, mobile removal and privacy passed.');
} catch (error) {
    if (page) console.log(await page.locator('body').innerText());
    throw error;
} finally {
    await browser.close();
}
