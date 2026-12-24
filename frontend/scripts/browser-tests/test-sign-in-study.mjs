// Run on the local phone preview. This exercise uses no live authentication.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

const url = 'http://127.0.0.1:' + (process.env.QA_PHONE_PORT || 18089) + '/design/sign-in/index.html';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN || '/usr/bin/chromium' });

async function exercise(width, original = false) {
    const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
        if (request.url().includes('/api/')) errors.push(request.url());
    });
    page.on('response', response => {
        if (response.status() >= 400) errors.push(response.url());
    });
    await page.goto(original ? url + '?study=login' : url);
    page.setDefaultTimeout(4000);
    const click = selector => page.locator(selector).first().click();
    const go = action => click(`#stage [data-go="${action}"]:not([inert] *)`);
    const submit = () => click('#stage form .primary');
    const heading = async expected => {
        assert.equal(await page.locator('h1').textContent(), expected);
        assert.equal(await page.locator('#sidebar:visible, .mobile:visible').count(), 0);
        assert.equal(await page.locator('#stage').evaluate(stage => stage.offsetTop), 0);
    };
    const checkWidth = async () => {
        assert.ok(await page.locator('#stage').evaluate(stage =>
            document.documentElement.scrollWidth <= innerWidth && stage.scrollWidth <= stage.clientWidth + 1));
    };

    const designs = original ? ['tabs', 'pages', 'split', 'choice', 'drawer']
        : ['sunrise', 'pass', 'deck', 'simple', 'steps'];
    for (const slug of designs) {
        await click(`[data-design="${slug}"]`);
        await checkWidth();
        if (!original || slug === 'choice') await go('signin');
        await heading('Sign in');
        if (!original) assert.ok(await page.locator('.split-card').isVisible());
        await checkWidth();
        await go('signup');
        await heading(slug === 'sunrise' ? 'Create your account' : 'Create account');
        await checkWidth();
        assert.equal(await page.locator('form input').count(), 2);
        if (slug === 'steps') {
            assert.ok(await page.locator('#pw').isHidden());
            await submit();
            assert.ok(await page.locator('#pw').isVisible());
            assert.ok(await page.locator('#email').isEditable());
        }
        if (slug === 'simple') {
            await page.fill('#pw', 'short');
            assert.equal(await page.textContent('#length-tip'), 'Use at least 6 characters');
            await page.fill('#pw', 'longer');
            assert.equal(await page.textContent('#length-tip'), 'Minimum length met');
        }
        await click('#show');
        assert.equal(await page.locator('#pw').getAttribute('type'), 'text');
        await submit();
        await heading('Account created');
        await go('signin');
        await submit();
        await heading('What’s your name?');
        await submit();
        await heading('You’re signed in');

        await click('#reset');
        if (!original || slug === 'choice') await go('signin');
        await go('recover');
        await submit();
        await heading('Check your inbox');
        await go('signin');
        await go('guest');
        await page.locator('.home .upload').waitFor();
        assert.equal(await page.locator('#sidebar:visible, .mobile:visible').count(), 1);
        await go('signin');
        await heading('Sign in');
        await submit();
        await heading('You’re signed in');
    }
    if (!original) {
        await click('[data-design="pass"]');
        await page.goto(await page.locator('#focus').getAttribute('href'));
        assert.ok(await page.locator('.study').isHidden());
        assert.ok(await page.locator('.pool-pass').isVisible());
        await go('signin');
        await heading('Sign in');
        await page.goBack();
        await heading('Create account');
    }
    assert.deepEqual(errors, []);
    await page.close();
    console.log('Passed', original ? 'sign-in' : 'sign-up', 'designs at width', width);
}

try {
    for (const width of [1366, 390, 320]) {
        await exercise(width);
        await exercise(width, true);
    }
} finally {
    await browser.close();
}
