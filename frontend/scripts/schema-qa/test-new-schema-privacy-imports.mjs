// Synthetic browser imports; run with bash scripts/schema-qa.sh node frontend/scripts/schema-qa/test-new-schema-privacy-imports.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { VITE_URL, api, seedSwimmingStaff, createSwimmingSession, launchBrowser, signInViaUi } from './new-schema-qa.mjs';

const { programmer, supervisor } = await seedSwimmingStaff('privacy');
// CSV creation gives this account the supervisor role needed to load its roster.
const session = await createSwimmingSession(programmer, {csv:true, end_time:'09:30'});
await api(programmer, `/api/schematics/${session.id}`, {
    method: 'PUT', body: {expected_revision:0, data:{version:1, cover:false, assignments:[], spaces:[]}},
});
const browser = await launchBrowser();
const ui = await signInViaUi(browser, programmer.email);
const requests = [];
ui.page.on('request', req => {
    if (new URL(req.url()).pathname.startsWith('/api/')) requests.push({url: req.url(), body: req.postData() || ''});
});
const secrets = ['PRIVACYNAME', '555-0187', 'private-marker@example.test', 'PRIVATEALERT', 'PRIVATEMEDICAL', 'private-marker.csv'];
const file = text => ({name: 'private-marker.csv', mimeType: 'text/csv', buffer: Buffer.from(text)});
try {
    await ui.page.goto(`${VITE_URL}/requests`);
    await ui.page.getByRole('heading', {name: 'Instructor Request Summary'}).waitFor();
    for (const viewport of [{width:1280,height:900}, {width:390,height:844}]) {
        await ui.page.setViewportSize(viewport);
        assert.equal(await ui.page.getByRole('button', {name:/lock workspace/i, includeHidden:true}).count(), 0);
        assert.equal(await ui.page.getByRole('button', {name:'Help with this page', includeHidden:true}).count(), 0,
            `Page help button should be absent at ${viewport.width}px`);
    }
    await ui.page.setViewportSize({width:1280,height:900});
    const inputs = ui.page.locator('input[type=file]');
    await inputs.nth(0).setInputFiles(file('First Name,Last Name,Instructor Requested,Day Of Week\nPRIVACYNAME,Test,Coach Alex,Saturday\n,,,Saturday'));
    await inputs.nth(1).setInputFiles(file('EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName,AttendeePhone\nSW101,Swimmer 1,Saturday,9:00 AM - 9:30 AM,From 2040-01-01 to 2040-03-31,Cedar Pool,"Test, PRIVACYNAME",555-0187\n,,,,,,,PRIVATEALERT'));
    await ui.page.getByRole('button', {name:'Build Summary'}).click();
    await ui.page.getByText(/Matched 1 request entr/).waitFor();
    await ui.page.reload();
    await ui.page.getByRole('heading', {name:'Instructor Request Summary'}).waitFor();
    assert.equal(await ui.page.getByText(/Matched 1 request entr/).count(), 0, 'reload must clear request analysis');
    // Session Planning requires a selected session with a local roster.
    await ui.page.goto(`${VITE_URL}/`);
    await ui.page.getByRole('button', {name:'Upload CSV', exact:true}).waitFor();
    await ui.page.locator('input[type=file]').first().setInputFiles(file([
        'EventID,ServiceName,Day,Time,Schedule,Booked,Name,Facility',
        '7149,Swimmer 1,Sa,09:00 - 09:30,2040-01-01 to 2040-03-31,1,Test Swimmer,Cedar Pool',
    ].join('\n')));
    await ui.page.getByRole('button', {name:/Load existing session/i}).click();
    await ui.page.getByRole('link', {name:'Exit setup'}).click();
    await ui.page.getByRole('link', {name:'Session Planning'}).click();
    // Reuse the exact documented export headers used by the planner contract test.
    const fixture = new URL('../../src/features/decksupervisor/SessionPlanning/__fixtures__/plannerHeaders.json', import.meta.url);
    const headers = JSON.parse(readFileSync(fixture, 'utf8'));
    const activity = Array(headers.activity.length).fill('');
    Object.assign(activity, {0:'Swimmer 1',26:'SW101',28:'Cedar Pool',29:'2040-01-01 09:00 AM',30:'2040-03-31 09:30 AM',34:'Sa',37:'1',38:'6',43:'1',47:'0'});
    const roster = Array(headers.roster.length).fill('');
    Object.assign(roster, {0:'Swimmer 1',1:'1',2:'6',3:'1',4:'Sa',6:'09:00 AM - 09:30 AM',7:'SW101',8:'From 2040-01-01 to 2040-03-31',9:'Cedar Pool',16:'PRIVATEALERT',18:'PRIVACYNAME Test',19:'Booked',20:'555-0187',21:'8',22:'private-marker@example.test',23:'PRIVATEMEDICAL'});
    await ui.page.locator('label').filter({hasText:'Choose Activity Summary CSV'}).locator('input[type=file]').setInputFiles(file([headers.activity.join(','),activity.join(','),',,,BROKEN'].join('\n')));
    await ui.page.locator('label').filter({hasText:'Choose Roster CSV'}).locator('input[type=file]').setInputFiles(file([headers.roster.join(','),roster.join(','),',,,'].join('\n')));
    await ui.page.getByRole('button', {name:'Load Planner'}).click();
    await ui.page.getByText(/activity summary CSV row 3 has 4 columns/).waitFor({timeout:5000}).catch(async error => { console.error(await ui.page.locator('body').innerText()); throw error; });
    await ui.page.locator('label').filter({hasText:'private-marker.csv'}).first().locator('input[type=file]').setInputFiles(file([headers.activity.join(','),activity.join(',')].join('\n')));
    await ui.page.getByRole('button', {name:'Load Planner'}).click();
    await ui.page.getByText('Swimmer 1', {exact:false}).first().waitFor({timeout:5000}).catch(async error => { console.error(await ui.page.locator('body').innerText()); throw error; });
    const storage = await ui.page.evaluate(async () => {
        const databases = [];
        for (const {name} of await indexedDB.databases()) {
            if (!name) continue;
            const db = await new Promise((resolve, reject) => {
                const open = indexedDB.open(name);
                open.onsuccess = () => resolve(open.result);
                open.onerror = () => reject(open.error);
            });
            for (const store of db.objectStoreNames) {
                const records = await new Promise((resolve, reject) => {
                    const request = db.transaction(store).objectStore(store).getAll();
                    request.onsuccess = () => resolve(request.result);
                    request.onerror = () => reject(request.error);
                });
                databases.push({name, store, records});
            }
            db.close();
        }
        return JSON.stringify({local: {...localStorage}, session: {...sessionStorage}, databases});
    });
    for (const secret of secrets) {
        assert.ok(!storage.includes(secret), `private marker persisted in web storage: ${secret}`);
        for (const req of requests) assert.ok(!`${req.url} ${req.body}`.includes(secret), `private marker sent to ${new URL(req.url).pathname}: ${secret}`);
    }
    assert.ok(!requests.some(req => /analyzeCSV|session-planner\/analyze/.test(req.url)), 'legacy import endpoint called');
    await ui.page.reload();
    await ui.page.getByRole('heading', {name:'Session Planning'}).waitFor();
    assert.equal(await ui.page.getByText('Swimmer 1', {exact:false}).count(), 0, 'reload must clear planner data');
    assert.equal(await ui.page.getByText('private-marker.csv', {exact:true}).count(), 0, 'reload must clear selected files');
    await ui.page.goto(`${VITE_URL}/full-timer-tools`);
    await ui.page.getByRole('heading', {name:'Schematic Maker'}).waitFor();
    const schematicInput = ui.page.locator('label').filter({hasText:'Choose CSV File'}).locator('input[type=file]');
    const schematicHeader = 'GroupName,ID,MainFacility,Day,Starts,Ends,Max,Min,RegTotal,PercentFilled,Instructor,Alert,MedicalCondition';
    const row = 'Swimmer 1,SW101,Cedar Pool,Sa,2040-01-01 09:00 AM,2040-03-31 09:30 AM,6,1,1,17%,PRIVACYNAME,PRIVATEALERT,PRIVATEMEDICAL';
    await schematicInput.setInputFiles(file([schematicHeader, 'Swimmer 1,,,,,'].join('\n')));
    const beforeMalformed = requests.length;
    await ui.page.getByRole('button', {name:'Generate Workbook'}).click();
    await ui.page.getByText(/Unable to generate the schematic maker output/).waitFor();
    assert.ok(!requests.slice(beforeMalformed).some(req => new URL(req.url).pathname === '/api/schematic-maker'), 'malformed schematic row must not be submitted');
    await ui.page.locator('label').filter({hasText:'private-marker.csv'}).locator('input[type=file]').setInputFiles(file([schematicHeader,row].join('\n')));
    const [makerResponse] = await Promise.all([
        ui.page.waitForResponse(res => new URL(res.url()).pathname === '/api/schematic-maker' && res.request().method() === 'POST'),
        ui.page.getByRole('button', {name:'Generate Workbook'}).click(),
    ]);
    assert.equal(makerResponse.status(), 200);
    const maker = requests.findLast(req => new URL(req.url).pathname === '/api/schematic-maker');
    assert.ok(maker, 'schematic maker must send a request');
    for (const secret of secrets) assert.ok(!`${maker.url} ${maker.body}`.includes(secret), `schematic maker leaked ${secret}`);

    // Keep each label within the service's field limit while the UTF-8 JSON
    // for one facility exceeds a single request. Expect one download.
    const label = '水'.repeat(160);
    const codes = Array.from({length: 2000}, (_, i) => String(10000000 + i));
    const largeRows = codes.map((code, i) => {
        const hour = String(8 + i % 12).padStart(2, '0');
        return [label,code,'Cedar Pool','Sa',hour + ':00',hour + ':30',6,1,1,'17%','PRIVACYNAME','PRIVATEALERT','PRIVATEMEDICAL'].join(',');
    });
    await ui.page.locator('main input[type=file]').setInputFiles(file([schematicHeader,...largeRows].join('\n')));
    const beforeLarge = requests.length;
    const [download] = await Promise.all([
        ui.page.waitForEvent('download'),
        ui.page.getByRole('button', {name:'Generate Workbook'}).click(),
    ]);
    assert.match(download.suggestedFilename(), /\.zip$/);
    assert.equal(await download.failure(), null);
    const parts = requests.slice(beforeLarge).filter(req => new URL(req.url).pathname === '/api/schematic-maker');
    assert.ok(parts.length > 1);
    for (const {body} of parts) {
        assert.ok(Buffer.byteLength(body) <= 1024 * 1024);
        for (const secret of secrets) assert.ok(!body.includes(secret), 'private field in schematic batch');
    }
    assert.deepEqual(parts.flatMap(({body}) => JSON.parse(body).classes.map(c => c.code)), codes);
    const peer = await ui.context.newPage();
    await peer.goto(`${VITE_URL}/`);
    await peer.getByRole('button', {name:'Logout'}).waitFor();
    await ui.page.getByRole('button', {name:'Logout'}).click();
    await ui.page.waitForURL(`${VITE_URL}/sign-in`);
    await peer.waitForURL(`${VITE_URL}/sign-in`);
    await peer.getByRole('heading', {name:'Sign in', exact:true}).waitFor();
    assert.equal(await peer.getByRole('navigation', {includeHidden:true}).count(), 0);
    assert.equal(await peer.getByRole('button', {name:/lock workspace|logout/i}).count(), 0);
    await peer.close();
    await ui.page.getByPlaceholder('Email', {exact:true}).fill(supervisor.email);
    await ui.page.getByPlaceholder('Password', {exact:true}).fill('Synthetic-test-only-42!');
    await Promise.all([ui.page.waitForURL(`${VITE_URL}/`), ui.page.getByRole('button', {name:'Sign in', exact:true}).click()]);
    await ui.page.goto(`${VITE_URL}/session-planning`);
    assert.equal(await ui.page.getByText('PRIVACYNAME', {exact:false}).count(), 0, 'new account inherited planner data');
    ui.assertClean();
    console.log('Requests and planner local imports passed with malformed rows and request/storage marker checks.');
} finally { await ui.context.close(); await browser.close(); }
