// Run on the local QA preview. Guest data lives only in this isolated browser context.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const origin = 'http://127.0.0.1:' + (process.env.QA_PHONE_PORT || 18089);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN || '/usr/bin/chromium' });

async function guestCsv() {
    const page = await browser.newPage();
    page.setDefaultTimeout(9000);
    const button = name => page.getByRole('button', { name, exact: true });
    const checkNoManualCreate = async () => {
        assert.equal(await page.getByText(/^(Start |Create )?New Session$/i).count(), 0);
    };
    await page.goto(origin + '/manage-sessions?new=1');
    await button('Continue as guest').click();
    await page.getByText(/No session selected. Go to Home/).waitFor();
    await checkNoManualCreate();
    await button('Upload Roster').waitFor();
    const home = page.getByRole('link', { name: 'Home', exact: true });
    await home.click();
    const upload = button('Upload CSV and Choose Session');
    await upload.waitFor();
    await checkNoManualCreate();
    const chooser = page.waitForEvent('filechooser');
    await upload.click();
    await (await chooser).setFiles({
        name: 'example.csv', mimeType: 'text/csv', buffer: Buffer.from([
            'EventID,ServiceName,Day,Time,Schedule,Booked,Name,Facility',
            '7349,Swimmer 1,Sa,09:00 - 09:30,2033-09-03 to 2033-09-24,1,Sample Swimmer,Sample Pool',
        ].join('\n')),
    });
    await page.getByRole('button', { name: /Create new session .*Sample Pool/i }).click();
    const season = page.getByLabel('Session Season');
    await season.waitFor();
    await checkNoManualCreate();
    await season.selectOption({ label: 'Winter' });
    await button('Save Changes').click();
    await page.getByText('Session updated.', { exact: true }).waitFor();
    await home.click();
    await button('Select Existing Session').click();
    await page.getByRole('button', { name: /Sample Pool/ }).click();
    await season.waitFor();
    assert.equal(await season.locator('option:checked').innerText(), 'Winter');
    // Reload retains the guest choice, while guest roster data is memory-only.
    await page.reload();
    await page.getByText(/No session selected. Go to Home/).waitFor();
    await home.click();
    await button('Select Existing Session').click();
    await page.getByText('No existing sessions.').waitFor();
    console.log('Guest CSV creation, editing and reopening passed');
}

try {
    await guestCsv();
} finally {
    await browser.close();
}
