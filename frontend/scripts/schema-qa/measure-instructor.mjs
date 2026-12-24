// Run with SCHEMA_QA_PREVIEW=1 under scripts/schema-qa.sh after building the frontend.
// Use real assignments, a matched local roster and saved plans. Only the OS print dialog is stubbed.
import assert from "node:assert/strict";
import {
    VITE_URL, api, createSwimmingSession, launchBrowser, linkSwimmingClasses, seedSwimmingStaff, signInViaUi,
} from "./new-schema-qa.mjs";

assert.equal(process.env.SCHEMA_QA_PREVIEW, "1");
const trials = Number(process.env.SCHEMA_QA_TRIALS || 5);
assert.ok(Number.isInteger(trials) && trials >= 1 && trials <= 10);
const { supervisor, instructor } = await seedSwimmingStaff("instructor-timing");
const session = await createSwimmingSession(supervisor);
const slots = ["09:00", "09:30", "10:00", "10:30", "11:00", "11:30", "12:00"];
const classes = slots.slice(0, -1).map((start_time, index) => ({
    code: String(3041 + index), start_time, end_time: slots[index + 1],
}));
await linkSwimmingClasses(supervisor, session, instructor, classes);
const dates = Array.from({ length: 13 }, (_, i) => new Date(Date.UTC(2040, 0, 7 + 7 * i)).toISOString().slice(0, 10));
await api(supervisor, `/api/sessions/${session.id}/shifts`, { method: "POST", body: { dates } });
const detail = await api(supervisor, `/api/sessions/current/${session.id}`);
const assignments = [{
    instructorId: detail.instructors[0].id, lane: 1, order: 0, classIds: detail.classes.map(course => course.id),
}];
await api(supervisor, `/api/schematics/${session.id}`, {
    method: "PUT", body: { expected_revision: 0, data: { version: 1, cover: false, assignments, spaces: [] } },
});
for (const course of detail.classes) {
    const rows = Array.from({ length: 6 }, (_, i) => ({
        skill: "Float", activity: `Drill ${course.code}.${i + 1}`, location: "Lane", duration: 5,
    }));
    await api(instructor, `/api/instructor/sessions/${session.id}/classes/${course.id}/plans/${dates[0]}`, {
        method: "PUT", body: { expected_revision: 0, curriculum_level: "Splash1", rows },
    });
    if (course.code === "3042") {
        await api(instructor, `/api/instructor/sessions/${session.id}/classes/${course.id}/plans/${dates[10]}`, {
            method: "PUT", body: { expected_revision: 0, curriculum_level: "Splash1", rows },
        });
    }
}
const csv = [
    "EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName,Booked",
    ...classes.flatMap(row => Array.from({ length: 8 }, (_, i) => [
        row.code, "Swimmer 1", "Saturday", row.start_time + " - " + row.end_time,
        "From 2040-01-01 to 2040-03-31", "Cedar Pool", `Swimmer ${row.code} ${i + 1}`, 8,
    ].join(","))),
].join("\n");
const file = { name: "timing.csv", mimeType: "text/csv", buffer: Buffer.from(csv) };
const browser = await launchBrowser();

async function registerSwimmers() {
    const { context, page, assertClean } = await signInViaUi(browser, supervisor.email);
    await page.locator("input[type=file]").first().setInputFiles(file);
    await page.getByRole("button", { name: /Load existing session/ }).click();
    await page.getByRole("heading", { name: "Manage Sessions" })
        .or(page.getByRole("link", { name: "Exit setup" })).first().waitFor();
    assertClean();
    await context.close();
}

async function trial(number) {
    const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await context.addInitScript(() => {
        // Measure from the input event on the browser's own clock. Reload resets the clock.
        window.stepStart = 0;
        const start = () => { window.stepStart = performance.now(); };
        window.addEventListener("click", e => { if (e.isTrusted) start(); }, true);
        window.addEventListener("change", e => { if (e.target.type === "file") start(); }, true);
        window.addEventListener("input", e => { if (e.target.tagName === "TEXTAREA") start(); }, true);
        window.print = () => { window.printTime = window.opener.performance.now() - window.opener.stepStart; };
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const samples = {}, requests = [], errors = [];
    let step;
    page.on("pageerror", e => errors.push(e.message));
    page.on("response", res => {
        // A browser with no cookies first checks for an existing login.
        if (!step && res.status() === 401 && new URL(res.url()).pathname === "/api/account/bootstrap") return;
        if (res.status() >= 400) errors.push(res.status() + " " + new URL(res.url()).pathname);
    });
    page.on("request", req => {
        const path = new URL(req.url()).pathname;
        if (!path.startsWith("/api/")) return;
        requests.push(req.method() + " " + path);
        if (req.postData()?.includes("Swimmer 3041 1")) errors.push("Private roster name in request");
    });

    const button = name => page.getByRole("button", { name, exact: true });
    const link = name => page.getByRole("link", { name, exact: true });
    const visible = (selector, text = "") => async () => {
        const elapsed = await page.waitForFunction(([selector, text]) => {
            for (const node of document.querySelectorAll(selector)) {
                if ((node.value || node.textContent).includes(text) && node.getClientRects().length) {
                    return performance.now() - window.stepStart;
                }
            }
        }, [selector, text], { polling: "raf" });
        return elapsed.jsonValue();
    };
    const activity = value => visible('textarea[aria-label="Activity / drill 1"]', value);
    const preview = title => visible(`iframe[title^="${title}"]`);
    const schedule = visible('a[aria-label$=", 3041"]');
    async function measure(name, action, ready) {
        step = name;
        const offset = requests.length;
        await action();
        const ms = Math.round(await ready());
        samples[name] = { ms, calls: requests.length - offset };
        if (process.env.SCHEMA_QA_TRACE) {
            console.log(name, ms, requests.slice(offset));
            const timings = await page.evaluate(() => performance.getEntriesByType("resource")
                .filter(r => r.startTime >= window.stepStart && new URL(r.name).pathname.startsWith("/api/"))
                .map(r => [new URL(r.name).pathname.split("/").pop(), Math.round(r.startTime - window.stepStart), Math.round(r.duration)]));
            if (timings.length) console.log("requests [route, start ms, duration ms]", timings);
        }
    }

    try {
        await Promise.all([
            page.waitForResponse(res => new URL(res.url()).pathname === "/api/account/bootstrap"),
            page.goto(VITE_URL + "/sign-in"),
        ]);
        await page.getByPlaceholder("Email", { exact: true }).fill(instructor.email);
        await page.getByPlaceholder("Password", { exact: true }).fill("Synthetic-test-only-42!");
        await measure("login", () => button("Sign in").click(), visible("button", "Cedar Pool"));
        const card = page.getByRole("button", { name: /Instructor.*Cedar Pool.*Open session/ });
        await measure("choose", () => card.click(), visible("button", "Upload session CSV"));
        const [chooser] = await Promise.all([page.waitForEvent("filechooser"), button("Upload session CSV").click()]);
        await measure("loadRoster", () => chooser.setFiles(file), schedule);
        await measure("openPlan", () => link("Plan Swimmer 1, 09:00 to 09:30, 3041").click(), activity("Drill 3041.1"));
        await measure("nextWeek", () => button("Next week").click(), visible("td", "No lesson plan saved"));
        await measure("previousWeek", () => button("Previous week").click(), activity("Drill 3041.1"));
        const previous = number === 1 ? "Drill 3042.1" : "Edited drill " + (number - 1);
        await measure("switchClass", () => page.getByRole("button", { name: /Swimmer 1 · 3042/ }).click(), activity(previous));
        const edited = "Edited drill " + number;
        await measure("autosave", () => page.getByLabel("Activity / drill 1", { exact: true }).fill(edited), async () => {
            const elapsed = await page.waitForFunction(() => performance.getEntriesByType("resource")
                .find(r => r.startTime >= window.stepStart && r.name.includes("/plans/2040-01-07"))?.responseEnd - window.stepStart);
            return elapsed.jsonValue();
        });
        assert.equal(samples.autosave.calls, 1);
        await measure("preview", () => link("Print").click(), preview("Combined lesson"));
        await measure("marking", () => button("Marking").click(), preview("Skill marking"));
        await measure("together", () => button("Together").click(), preview("Lesson plan PDF"));
        await measure("combined", () => button("Combined").click(), preview("Combined lesson"));
        const popup = page.waitForEvent("popup");
        await measure("print", () => button("Print PDF").click(), async () => {
            const target = await popup;
            const elapsed = await target.waitForFunction(() => window.printTime);
            const html = await target.content();
            assert.ok(html.includes(edited) && html.includes("Swimmer 3041 1"));
            const ms = await elapsed.jsonValue();
            await target.close();
            return ms;
        });
        assert.equal(samples.print.calls, 1, "Check current access before printing");
        await measure("returnToLessons", () => link("Lesson Plans").click(), activity("Drill 3041.1"));
        await measure("reloadLessons", () => page.reload(), activity("Drill 3041.1"));
        await page.getByRole("button", { name: /Swimmer 1 · 3042/ }).click();
        await activity(edited)();
        // Six classes over thirteen weeks used to spill into a second request at week eleven.
        for (let i = 1; i < 10; i++) {
            await button("Next week").click();
            await page.getByText(`Week ${i + 1} | ${dates[i]}`).waitFor();
            await button("Add activity").waitFor();
        }
        await measure("weekEleven", () => button("Next week").click(), activity("Drill 3042.1"));
        assert.deepEqual(errors, []);
        console.log(JSON.stringify({ trial: number, samples }));
        return samples;
    } catch (error) {
        console.error("Stopped at", step, new URL(page.url()).pathname, requests.slice(-7), errors);
        console.error(await page.getByRole("alert").allTextContents());
        throw error;
    } finally {
        await context.close();
    }
}

function median(values) {
    const sorted = values.sort((a, b) => a - b);
    const i = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[i] : Math.round((sorted[i - 1] + sorted[i]) / 2);
}

try {
    await registerSwimmers();
    const results = [];
    for (let i = 1; i <= trials; i++) results.push(await trial(i));
    const summary = Object.fromEntries(Object.keys(results[0]).map(name => [name, {
        ms: median(results.map(row => row[name].ms)), calls: median(results.map(row => row[name].calls)),
    }]));
    console.log(JSON.stringify({ trials, apiDelayMs: Number(process.env.SCHEMA_QA_API_DELAY_MS || 0), median: summary }));
} finally {
    await browser.close();
}
