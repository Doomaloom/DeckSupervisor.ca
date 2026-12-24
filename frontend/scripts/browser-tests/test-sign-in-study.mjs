// Run on the local phone preview. This exercise uses no live authentication.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

const url = 'http://127.0.0.1:' + (process.env.QA_PHONE_PORT || 18089) + '/design/sign-in/index.html';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN || '/usr/bin/chromium' });

async function exercise(width) {
    const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
        if (request.url().includes('/api/')) errors.push(request.url());
    });
    page.on('response', response => {
        if (response.status() >= 400) errors.push(response.url());
    });
    await page.goto(url);
    const click = selector => page.locator(selector).first().click();
    const go = action => click(`#stage [data-go="${action}"]:not([inert] *)`);
    const submit = () => click('#stage form .primary');
    const heading = async expected => assert.equal(await page.locator('h1').textContent(), expected);
    const checkWidth = async () => {
        assert.ok(await page.locator('#stage').evaluate(stage =>
            document.documentElement.scrollWidth <= innerWidth && stage.scrollWidth <= stage.clientWidth + 1));
    };

    for (const slug of ['tabs', 'pages', 'split', 'choice', 'drawer']) {
        await click(`[data-design="${slug}"]`);
        await checkWidth();
        if (slug === 'choice') await go('signin');
        await heading('Sign in');
        await go('signup');
        await heading('Create account');
        await checkWidth();
        assert.equal(await page.locator('form input').count(), 2);
        await click('#show');
        await submit();
        await heading('Account created');
        await go('signin');
        await submit();
        await heading('What’s your name?');
        await submit();
        await heading('You’re signed in');

        await click('#reset');
        if (slug === 'choice') await go('signin');
        await go('recover');
        await submit();
        await heading('Check your inbox');
        await go('signin');
        await go('guest');
        await page.locator('.home .upload').waitFor();
        await go('signin');
        await submit();
        await heading('You’re signed in');
    }
    assert.deepEqual(errors, []);
    await page.close();
    console.log('Passed all five designs at width', width);
}

try {
    for (const width of [1366, 390, 320]) await exercise(width);
} finally {
    await browser.close();
}
