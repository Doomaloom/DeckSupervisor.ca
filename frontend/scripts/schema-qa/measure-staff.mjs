// Run with a production build and isolated fixtures via scripts/schema-qa.sh.
import assert from "node:assert/strict";
import {
    api,
    CEDAR_CENTRE_ID,
    createSwimmingSession,
    launchBrowser,
    seedSwimmingStaff,
    signInViaUi,
    SWIMMING_PROGRAM_ID,
} from "./new-schema-qa.mjs";

assert.equal(process.env.SCHEMA_QA_PREVIEW, "1");
const trials = Number(process.env.SCHEMA_QA_TRIALS || 3);
assert.ok(Number.isInteger(trials) && trials >= 1 && trials <= 10);
const classCount = 20;
const { programmer, supervisor, instructor, admin } = await seedSwimmingStaff("staffqa");
await createSwimmingSession(programmer, { csv: true, end_time: "09:30" });
const { team } = await api(programmer, "/api/teams", {
    method: "POST",
    body: { name: "Cedar Team", program_id: SWIMMING_PROGRAM_ID, centre_ids: [CEDAR_CENTRE_ID] },
});
const { invite } = await api(programmer, `/api/teams/${team.id}/invites`, {
    method: "POST",
    body: { invitee_id: supervisor.id },
});
await api(supervisor, `/api/team-invites/${invite.id}/accept`, { method: "POST" }, 204);
const browser = await launchBrowser();

function filesForTrial(trial) {
    const events = Array.from({ length: classCount }, (_, i) => 3000 + trial * classCount + i);
    const file = (name, rows) => ({ name, mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
    return [
        file("requests.csv", [
            "First Name,Last Name,Instructor Requested,Day Of Week",
            ...events.map(id => `Learner${id},Sample,Coach Cedar,Saturday`),
        ]),
        file("registration.csv", [
            "EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName,Booked",
            ...events.map(id =>
                `${id},Swimmer 1,Saturday,9:00 AM - 9:30 AM,From 2040-01-01 to 2040-03-31,Cedar Pool,"Sample, Learner${id}",1`
            ),
        ]),
    ];
}

async function measureUi(account, samples, visit) {
    const { context, page, assertClean } = await signInViaUi(browser, account.email);
    page.setDefaultTimeout(15000);
    const link = name => page.getByRole("link", { name, exact: true });
    const button = name => page.getByRole("button", { name, exact: true });
    const requests = [];
    const pending = new Set();
    page.on("request", request => {
        const pathname = new URL(request.url()).pathname;
        if (!pathname.startsWith("/api/")) return;
        pending.add(request);
        // Never record queries or bodies. A lookup query can contain a contact address.
        requests.push(request.method() + " " + pathname.replace(/[a-f0-9-]{36}/gi, "{id}"));
    });
    for (const event of ["requestfinished", "requestfailed"]) {
        page.on(event, request => pending.delete(request));
    }

    let step = "home";
    try {
        await link("Teams").waitFor();
        await page.evaluate(() => {
            window.addEventListener("click", event => {
                if (event.isTrusted) window.stepStarted = performance.now();
            }, true);
        });
        async function measure(name, trigger, selector, text) {
            step = name;
            const start = requests.length;
            await trigger.click();
            const ready = await page.waitForFunction(([selector, text]) => {
                for (const node of document.querySelectorAll(selector)) {
                    if (node.getClientRects().length && node.textContent.includes(text)) {
                        return { ms: Math.round(performance.now() - window.stepStarted) };
                    }
                }
            }, [selector, text], { polling: "raf" });
            const { ms } = await ready.jsonValue();
            // Include writes which render their confirmation before the page refresh finishes.
            let settled = ms;
            for (let quiet = 0; quiet < 2 && settled < 15000;) {
                settled = await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() =>
                    resolve(Math.round(performance.now() - window.stepStarted)))));
                quiet = pending.size ? 0 : quiet + 1;
            }
            assert.equal(pending.size, 0);
            const calls = requests.slice(start);
            samples[name] = { ms, settled, calls: calls.length };
            if (process.env.SCHEMA_QA_TRACE) console.log(name, samples[name], calls);
        }
        await visit({ page, measure, button, link });
        assertClean();
    } catch (error) {
        console.error("Stopped at", step, new URL(page.url()).pathname, requests.slice(-8));
        throw error;
    } finally {
        await context.close();
    }
}

async function run(trial) {
    const samples = {};
    await measureUi(programmer, samples, async ({ page, measure, button, link }) => {
        await measure("ownerOpen", link("Teams"), "main h3", "Members (1)");
        const nextName = "Cedar Team " + trial;
        await page.getByLabel("Edit team name").fill(nextName);
        await measure("rename", button("Rename team"), "main select", nextName);
        await page.getByLabel("Exact account email").fill(instructor.email);
        await button("Find account").click();
        await measure("invite", button("Send invitation"), "main h3", "Pending invitations (1)");
        await measure("revoke", button("Revoke invitation"), "main h3", "Pending invitations (0)");
        await measure("staff", link("Staff"), "main h2", "Citywide staff directory");
        await measure("account", link("Account"), "main button", "Save Profile");
        await page.getByPlaceholder("Default work location").fill("Cedar " + trial);
        await measure("profile", button("Save Profile"), "main", "Profile updated.");
        await measure("requests", link("Requests"), "main h2", "Instructor Request Summary");
        const uploads = page.locator("#requests-page input[type=file]");
        const [requests, roster] = filesForTrial(trial);
        await uploads.nth(0).setInputFiles(requests);
        await uploads.nth(1).setInputFiles(roster);
        await button("Build Summary").click();
        await page.getByText(`${classCount} missing assignments`, { exact: true }).waitFor();
        await measure("assign", button("Auto Assign Missing"), "#requests-page", `Saved ${classCount} missing assignments automatically.`);
        await page.getByText("0 missing assignments", { exact: true }).waitFor();
    });
    await measureUi(supervisor, samples, async ({ page, measure, link }) => {
        await measure("memberOpen", link("Teams"), "main h3", "Members (1)");
        assert.equal(await page.getByLabel("Edit team name").count(), 0);
    });
    await measureUi(admin, samples, async ({ measure, link }) => {
        await measure("admin", link("Staff"), "main h2", "Programmers");
    });
    console.log(JSON.stringify({ trial, samples }));
    return samples;
}

function median(values) {
    const sorted = values.sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

try {
    const results = [];
    for (let trial = 1; trial <= trials; trial++) results.push(await run(trial));
    const summary = Object.fromEntries(Object.keys(results[0]).map(name => [name, {
        ms: median(results.map(run => run[name].ms)),
        settled: median(results.map(run => run[name].settled)),
        calls: median(results.map(run => run[name].calls)),
    }]));
    console.log(JSON.stringify({ trials, classCount, apiDelayMs: Number(process.env.SCHEMA_QA_API_DELAY_MS || 0), median: summary }));
} finally {
    await browser.close();
}
