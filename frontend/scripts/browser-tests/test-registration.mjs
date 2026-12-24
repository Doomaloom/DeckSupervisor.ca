// Run against scripts/phone-qa.sh only. Each viewport creates a new synthetic account.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright-core';

const origin = 'http://127.0.0.1:' + (process.env.QA_PHONE_PORT || 18089);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN || '/usr/bin/chromium' });

async function register(width, entry) {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    page.setDefaultTimeout(10000);
    const requests = [];
    page.on('request', request => {
        const path = new URL(request.url()).pathname;
        if (path === '/api/auth/sign-up' || path === '/api/auth/sign-in') requests.push(path);
    });
    const button = name => page.getByRole('button', { name, exact: true });
    const checkForm = async title => {
        await page.getByRole('heading', { name: title, exact: true }).waitFor();
        assert.equal(await page.locator('#layout-sidebar, [data-component="layout-mobile-header"]').count(), 0);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        assert.ok(await page.getByRole('link', { name: 'Continue as guest' }).isVisible());
    };
    await page.goto(origin + entry);
    if (entry !== '/sign-in') {
        await page.getByRole('link', { name: 'Sign in', exact: true }).click();
    }
    await checkForm('Sign in');
    const recovery = page.getByRole('link', { name: 'Forgot password?' });
    assert.equal(await recovery.getAttribute('href'), '/forgot-password');
    await button('Create account').click();
    await checkForm('Create account');
    assert.ok(await recovery.isHidden());
    assert.equal(await page.locator('form input').count(), 2);
    // This preview-only hint prevents accidental writes against an ordinary build.
    await page.getByText(/For local testing/).waitFor();
    const email = 'preview-' + randomUUID() + '@example.test';
    await page.getByLabel('Email address', { exact: true }).fill(email);
    await page.getByLabel('Create a password', { exact: true }).fill(randomUUID());
    await button('Create account').click();
    await page.getByRole('heading', { name: 'Complete your profile' }).waitFor();
    assert.equal(new URL(page.url()).pathname, '/');
    await page.getByPlaceholder('First name').fill('Alex');
    await page.getByPlaceholder('Last name').fill('Reed');
    await button('Save Profile').click();
    await button('Save Profile').waitFor({ state: 'hidden' });

    // Load the app from scratch. Both the session and the completed profile must survive.
    await page.goto(origin + '/account');
    await page.getByRole('heading', { name: 'Profile', exact: true }).waitFor();
    assert.equal(await page.locator('#account-page [placeholder="First name"]').inputValue(), 'Alex');
    assert.equal(await page.locator('#account-page [placeholder="Last name"]').inputValue(), 'Reed');
    assert.deepEqual(requests, ['/api/auth/sign-up']);
    await page.close();

    // A repeat registration has no session and must not direct staff to wait for email.
    const retry = await browser.newPage({ viewport: { width, height: 800 } });
    retry.setDefaultTimeout(10000);
    await retry.goto(origin + '/sign-in');
    const create = retry.getByRole('button', { name: 'Create account', exact: true });
    await create.click();
    await retry.getByLabel('Email address', { exact: true }).fill(email);
    await retry.getByLabel('Create a password', { exact: true }).fill(randomUUID());
    const response = retry.waitForResponse(r => new URL(r.url()).pathname === '/api/auth/sign-up');
    await create.click();
    assert.equal((await response).status(), 400);
    const alert = retry.getByRole('alert');
    await alert.waitFor();
    assert.match(await alert.innerText(), /try signing in or resetting your password/i);
    assert.doesNotMatch(await retry.locator('body').innerText(), /confirm your email|confirmation link|check your inbox/i);
    assert.ok(await retry.getByRole('link', { name: 'Forgot password?' }).isVisible());
    await retry.close();
    console.log('Passed immediate signup, saved profile and duplicate signup from', entry, 'at width', width);
}

try {
    await register(1366, '/sign-in');
    await register(390, '/instructor/my-classes');
} finally {
    await browser.close();
}
