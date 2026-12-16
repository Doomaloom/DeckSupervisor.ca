// Run with scripts/instructor-qa.sh against its disposable synthetic accounts.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const base = 'http://127.0.0.1:18082';
const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', headless: true });
try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 844 } });
    const page = await context.newPage();
    await page.goto(base + '/sign-in');
    await page.getByPlaceholder('Email', { exact: true }).fill('instructor-a@example.invalid');
    await page.getByPlaceholder('Password', { exact: true }).fill('Synthetic-test-only-42!');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL(base + '/');
    const help = page.getByRole('button', { name: 'Help with this page' });
    await help.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('dialog', { name: 'Supervisor workspace' }).waitFor();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Escape');
    assert.equal(await help.evaluate(el => document.activeElement === el), true);
    await page.goto(base + '/instructor');
    await page.getByRole('button', { name: 'Help with this page' }).click();
    await page.getByRole('dialog', { name: 'Instructor workspace' }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.keyboard.press('Escape');
    await page.goto(base + '/instructor/activity-library');
    await page.getByRole('button', { name: 'Help with this page' }).click();
    await page.getByRole('dialog', { name: 'Activity library' }).waitFor();
    await page.keyboard.press('Escape');
    if (width < 768) await page.getByRole('button', { name: 'Open menu', exact: true }).click();
    await page.getByRole('button', { name: 'Logout', exact: true }).click();
    await page.waitForURL(base + '/sign-in');
    assert.equal(await page.getByRole('dialog').count(), 0);
    await page.getByPlaceholder('Email', { exact: true }).fill('instructor-b@example.invalid');
    await page.getByPlaceholder('Password', { exact: true }).fill('Synthetic-test-only-42!');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL(base + '/');
    assert.equal(await page.getByRole('dialog').count(), 0);
    await page.getByRole('button', { name: 'Help with this page' }).click();
    await page.getByRole('dialog', { name: 'Supervisor workspace' }).waitFor();
    await context.close();
    console.log(`contextual help passed at ${width}px`);
  }
} finally { await browser.close(); }
