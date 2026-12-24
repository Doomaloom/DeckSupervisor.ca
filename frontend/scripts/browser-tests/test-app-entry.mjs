// Run against the synthetic phone preview. Use isolated contexts for each browser journey.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const origin = 'http://127.0.0.1:' + (process.env.QA_PHONE_PORT || 18089);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN || '/usr/bin/chromium' });

const rosters = '/rosters?source=entry#list';
const button = (page, name) => page.getByRole('button', { name, exact: true });
const guest = page => button(page, 'Continue as guest').click();
const supervisor = page => button(page, 'Sign in as supervisor').click();
const checkEntry = async page => {
    await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor();
    assert.equal(await page.locator('#layout-sidebar, [data-component="layout-mobile-header"]').count(), 0);
    assert.ok(await button(page, 'Create account').isVisible());
    assert.ok(await page.getByRole('link', { name: 'Forgot password?' }).isVisible());
};
const checkRosters = async page => {
    await page.waitForURL(origin + rosters);
    await page.getByRole('heading', { name: 'Rosters', exact: true }).first().waitFor();
};

async function guestTabs() {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    context.setDefaultTimeout(9000);
    const app = await context.newPage();
    await app.goto(origin);
    await checkEntry(app);
    await app.goto(origin + rosters);
    await checkEntry(app);
    await app.reload();
    await checkEntry(app);
    await guest(app);
    await checkRosters(app);
    await app.reload();
    await checkRosters(app);
    const fresh = await context.newPage();
    await fresh.goto(origin + '/manage-sessions?new=1');
    await checkEntry(fresh);
    // An opener normally transfers a copy of sessionStorage to the new tab.
    const opened = context.waitForEvent('page');
    await app.evaluate(() => { window.open('/rosters', '_blank'); });
    const child = await opened;
    await checkEntry(child);
    await child.reload();
    await checkEntry(child);
    await child.close();
    await app.reload();
    await checkRosters(app);
    await fresh.goto(origin + '/staff');
    await checkEntry(fresh);
    await guest(fresh);
    await fresh.waitForURL(origin + '/');
    await button(fresh, 'Upload CSV and Choose Session').waitFor();
    await context.close();
    console.log('Guest entry, direct link, reload, new tabs and unavailable destination passed');
}

async function staffEntry() {
    const context = await browser.newContext();
    context.setDefaultTimeout(10000);
    const page = await context.newPage();
    await page.goto(origin + '/staff');
    await checkEntry(page);
    await supervisor(page);
    await page.waitForURL(origin + '/');
    await page.getByRole('button', { name: /Winter 2040.*Cedar Pool/i }).click();
    await button(page, 'Save instructors').waitFor();
    const other = await context.newPage();
    await other.goto(origin);
    await other.getByRole('button', { name: /Winter 2040.*Cedar Pool/i }).waitFor();
    await other.close();

    // Keep the selected session on this device and start a fresh signed-out visit.
    await context.clearCookies();
    await page.goto(origin + rosters);
    await checkEntry(page);
    await page.reload();
    await checkEntry(page);
    await supervisor(page);
    await checkRosters(page);
    await page.reload();
    await checkRosters(page);
    await context.close();
    console.log('Authenticated second tab, unavailable redirect and voluntary sign-in to Rosters passed');
}

try {
    await guestTabs();
    await staffEntry();
} finally {
    await browser.close();
}
