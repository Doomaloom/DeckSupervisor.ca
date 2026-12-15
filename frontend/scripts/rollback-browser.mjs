// One synthetic browser, old -> new -> old. Runs only inside both QA wrappers.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
const old = 'http://127.0.0.1:18082', next = 'http://127.0.0.1:18085';
const browser = await chromium.launch({executablePath:'/usr/bin/chromium',headless:true});
try {
 const context = await browser.newContext({viewport:{width:1440,height:1000}});
 const page = await context.newPage();
 await page.goto(`${old}/sign-in`);
 await page.getByPlaceholder('Email',{exact:true}).fill('instructor-a@example.invalid');
 await page.getByPlaceholder('Password',{exact:true}).fill('Synthetic-test-only-42!');
 await Promise.all([page.waitForURL(`${old}/`),page.getByRole('button',{name:'Sign in',exact:true}).click()]);
 await page.getByRole('link',{name:'Instructor View',exact:true}).click();
 await page.getByRole('button',{name:/Fall 2026/}).first().click();
 await page.getByRole('link',{name:/Plan Swimmer 1/}).click();
 await page.getByRole('button',{name:'Add activity',exact:true}).waitFor();
 if (!await page.getByLabel('Skill 1',{exact:true}).count()) await page.getByRole('button',{name:'Add activity',exact:true}).click();
 if (await page.getByLabel('Curriculum level',{exact:true}).count()) await page.getByLabel('Curriculum level',{exact:true}).selectOption('Splash1');
 await page.getByLabel('Skill 1',{exact:true}).selectOption('Float on front 5 sec.');
 if (!await page.getByLabel('Activity / drill 1',{exact:true}).count()) await page.getByLabel('Custom activity for row 1',{exact:true}).click();
 const saved = 'Synthetic rollback saved lesson';
 await Promise.all([page.waitForResponse(r => r.url().includes('/plans/') && r.request().method() === 'PUT' && (r.request().postData() || '').includes(saved) && r.status() === 200), page.getByLabel('Activity / drill 1',{exact:true}).fill(saved)]);
 const oldUrl = page.url();
 await page.goto(`${next}/sign-in`);
 const status = await page.evaluate(async () => (await fetch('/api/account',{credentials:'include'})).status);
 assert.equal(status,401,'new system must reject the old browser session');
 await page.goto(`${old}/`);
 const oldSignIn = page.getByPlaceholder('Email',{exact:true});
 const homeLink = page.getByRole('link',{name:'Instructor View',exact:true});
 try { await Promise.race([oldSignIn.waitFor(), homeLink.waitFor()]); } catch (error) {
  console.error('FAIL old auth return: path=%s headings=%s', new URL(page.url()).pathname, JSON.stringify(await page.locator('h1,h2,h3').allTextContents()));
  throw error;
 }
 if (await oldSignIn.isVisible()) {
  console.log('INFO old browser session unavailable after new-system visit; reauthenticating without restoring cookies');
  await oldSignIn.fill('instructor-a@example.invalid');
  await page.getByPlaceholder('Password',{exact:true}).fill('Synthetic-test-only-42!');
  await Promise.all([page.waitForURL(`${old}/`),page.getByRole('button',{name:'Sign in',exact:true}).click()]);
 } else {
  console.log('INFO old return did not display a sign-in form; checking the selected lesson');
 }
 await page.getByRole('link',{name:'Instructor View',exact:true}).click();
 await page.getByRole('button',{name:/Fall 2026/}).first().click();
 const plan = page.getByRole('link',{name:/Plan Swimmer 1/});
 assert.equal(new URL(await plan.getAttribute('href'), old).pathname, new URL(oldUrl).pathname, 'original class selected');
 await Promise.all([
  page.waitForResponse(async r => {
   if (!r.url().includes('/plans/') || r.request().method() !== 'GET') return false;
   const body = await r.text();
   console.log('INFO legacy plan GET status=%s saved-marker=%s', r.status(), body.includes(saved));
   return r.status() === 200 && body.includes(saved);
  }),
  plan.click(),
 ]);
 try { await page.getByLabel('Activity / drill 1',{exact:true}).waitFor(); } catch (error) {
  console.error('FAIL old return: path=%s headings=%s', new URL(page.url()).pathname, JSON.stringify(await page.locator('h1,h2,h3').allTextContents()));
  throw error;
 }
 assert.equal(await page.getByLabel('Activity / drill 1',{exact:true}).inputValue(),saved);
 console.log('PASS saved selected lesson survives return; new system rejected old session');
 await context.close();
} finally { await browser.close(); }
