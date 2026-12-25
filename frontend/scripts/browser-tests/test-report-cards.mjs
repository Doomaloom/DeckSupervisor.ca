// Uses isolated browser contexts on the synthetic QA preview. No session writes.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const origin = 'http://127.0.0.1:' + (process.env.QA_PHONE_PORT || 18089);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN || '/usr/bin/chromium' });

const levels = [
    'Little Splash 2', 'Little Splash 3', 'Splash 1', 'Splash 2A', 'Splash 3',
    'Splash 4', 'Splash 5', 'Splash 6', 'Splash Private', 'Splash 1',
];

function guestCsv() {
    const csv = ['EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName,AttendeeStatus,Booked'];
    const time = halfHour => String(8 + Math.floor(halfHour / 2)).padStart(2, '0') + (halfHour % 2 ? ':30' : ':00');
    levels.forEach((level, i) => {
        const fields = [7100 + i, level, 'Sa', time(i) + ' - ' + time(i + 1), '2033-09-03 to 2033-09-24', 'Sample Pool'];
        csv.push([...fields, 'Swimmer ' + i, 'Booked', 1].join(','));
        if (!i) csv.push([...fields, 'Waiting Swimmer', 'Waitlisted', 1].join(','));
    });
    return Buffer.from(csv.join('\n'));
}

async function checkBands(page, card, counts) {
    await card.waitFor();
    const rows = card.locator('dl > div');
    const actual = await rows.evaluateAll(items => items.map(row => [
        row.querySelector('dt').innerText, Number(row.querySelector('dd').innerText), getComputedStyle(row).backgroundColor,
    ]));
    assert.deepEqual(Object.fromEntries(actual.map(([level, count]) => [level, count])), counts);
    assert.equal(actual.length, Object.keys(counts).length);
    assert.notEqual(actual[0][2], actual[1][2], 'adjacent rows must have different backgrounds');
    actual.forEach((row, i) => assert.equal(row[2], actual[i % 2][2]));
    for (const width of [1366, 390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        assert.ok(await page.locator('main').evaluate(main => main.scrollWidth <= main.clientWidth));
        assert.ok(await card.evaluate(el => el.scrollWidth <= el.clientWidth));
    }
}

async function guestReport() {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    const button = name => page.getByRole('button', { name, exact: true });
    await page.goto(origin);
    await button('Continue as guest').click();
    const chooser = page.waitForEvent('filechooser');
    await button('Upload CSV and Choose Session').click();
    await (await chooser).setFiles({ name: 'guest.csv', mimeType: 'text/csv', buffer: guestCsv() });
    await page.getByRole('button', { name: /Create new session .*Sample Pool/i }).click();
    await page.getByLabel('Session Season').waitFor();
    await page.getByRole('link', { name: 'Report Cards', exact: true }).click();
    await page.getByRole('heading', { name: 'Report Cards', exact: true }).waitFor();
    const card = page.getByRole('article', { name: 'Unassigned' });
    await checkBands(page, card, {
        'Little Splash 2': 1, 'Little Splash 3': 1, 'Splash 1': 2, 'Splash 2A': 1, 'Splash 3': 1,
        'Splash 4': 1, 'Splash 5': 1, 'Splash 6': 1, 'Private Lesson': 1,
    });
    await card.getByRole('group', { name: 'Payroll total for Unassigned: 10' }).waitFor();
    assert.equal(await button('Review and save').count(), 0);
    await page.locator('summary').filter({ hasText: 'Day totals by level' }).click();
    await page.locator('details[open]').getByText('Private Lesson', { exact: true }).waitFor();
    await page.close();
    console.log('Guest level grouping, waitlist exclusion and daily totals passed');
}

async function supervisorReport() {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    const writes = [];
    page.on('request', request => {
        if (request.url().endsWith('/report-card-counts') && request.method() === 'PUT') writes.push(request.url());
    });
    await page.goto(origin);
    await page.getByRole('button', { name: 'Sign in as supervisor' }).click();
    await page.getByRole('button', { name: /Winter 2040.*Cedar Pool/i }).click();
    await page.getByRole('button', { name: 'Save instructors' }).waitFor();
    await page.getByRole('link', { name: 'Report Cards', exact: true }).click();
    const card = page.getByRole('article', { name: 'Jordan' });
    await checkBands(page, card, { 'Splash 1': 2, 'Splash 3': 2 });
    await card.getByRole('group', { name: 'Payroll total for Jordan: 4' }).waitFor();
    await page.getByRole('button', { name: 'Review and save' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText('Jordan', { exact: true }).waitFor();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.deepEqual(writes, []);
    await page.close();
    console.log('Supervisor payroll, level counts and review without writes passed');
}

try {
    await guestReport();
    await supervisorReport();
} finally {
    await browser.close();
}
