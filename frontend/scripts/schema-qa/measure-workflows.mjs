// Build the frontend first, then run through scripts/schema-qa.sh with SCHEMA_QA_PREVIEW=1.
// Uses isolated synthetic data and the actual Go, PostgreSQL and private workspace paths.
import assert from "node:assert/strict";
import { api, createSwimmingSession, launchBrowser, seedSwimmingStaff, VITE_URL } from "./new-schema-qa.mjs";

assert.equal(process.env.SCHEMA_QA_PREVIEW, "1", "Benchmark the production build, not the development server");
const trials = Number(process.env.SCHEMA_QA_TRIALS || 5);
assert.ok(Number.isInteger(trials) && trials >= 1 && trials <= 10);
const scenario = process.env.SCHEMA_QA_SCENARIO || "existing";
assert.ok(["existing", "create", "targeted"].includes(scenario));
const { supervisor } = await seedSwimmingStaff("timing");
const session = await createSwimmingSession(supervisor, { end_time: "11:00" });
const base = "/api/sessions/" + session.id;
const roster = ["Alex", "Jamie", "Casey", "Avery", "Riley"].map((display_name, i) => ({ display_name, position: i + 1 }));
const { instructors, revision } = await api(supervisor, base + "/instructors", {
    method: "PUT", body: { roster, expected_revision: session.revision },
});
const slots = ["09:00", "09:30", "10:00", "10:30", "11:00"];
const classes = instructors.flatMap((teacher, i) => slots.slice(0, -1).map((start_time, j) => ({
    code: String(3041 + i * 4 + j), level: "Splash 1", start_time, end_time: slots[j + 1],
    session_instructor_id: teacher.id,
})));
await api(supervisor, base + "/classes", { method: "PUT", body: { classes, expected_revision: revision } });
const detail = await api(supervisor, "/api/sessions/current/" + session.id);
assert.equal(detail.classes.length, 20);
const assignments = instructors.map(({ id }, i) => ({
    instructorId: id, lane: i + 1, order: i,
    classIds: detail.classes.filter(c => c.session_instructor_id === id).map(c => c.id),
}));
await api(supervisor, "/api/schematics/" + session.id, {
    method: "PUT", body: { expected_revision: 0, data: { version: 1, cover: false, assignments, spaces: [] } },
});
const csv = [
    "EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName,AttendeePhone,Booked",
    ...classes.flatMap((row, i) => Array.from({ length: 8 }, (_, j) => [
        row.code, row.level, "Saturday", row.start_time + " - " + row.end_time, "From 2040-01-01 to 2040-03-31",
        "Cedar Pool", "Synthetic Swimmer " + row.code + " " + (j + 1), String(4165550100 + i * 8 + j), 8,
    ].join(","))),
].join("\n");
const browser = await launchBrowser();
const results = [];
async function run(trial) {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const page = await ctx.newPage();
    page.setDefaultTimeout(process.env.SCHEMA_QA_TRACE ? 15000 : 45000);
    const requests = [], errors = [], inflight = new Set();
    page.on("requestfailed", req => inflight.delete(req));
    page.on("requestfinished", req => inflight.delete(req));
    page.on("request", req => {
        const url = new URL(req.url());
        if (url.pathname.startsWith("/api/")) {
            requests.push(req.method() + " " + url.pathname);
            inflight.add(req);
        }
    });
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(() => {
        // Use the document's monotonic clock, including navigation, and inspect
        // the DOM at animation frames. No fixed waits or Playwright polling delays.
        window.workflowStart = 0;
        for (const type of ["click", "change"]) {
            window.addEventListener(type, event => {
                if (type === "change" || event.isTrusted) window.workflowStart = performance.now();
            }, true);
        }
    });
    const samples = {};
    let step;
    async function timeUntil(selector, text) {
        const ready = await page.waitForFunction(([selector, text]) => {
            for (const el of document.querySelectorAll(selector)) {
                if (el.textContent.includes(text) && el.getClientRects().length) {
                    return { ms: Math.round(performance.now() - window.workflowStart) };
                }
            }
        }, [selector, text], { polling: "raf" });
        return (await ready.jsonValue()).ms;
    }
    const measure = async (name, trigger, selector, text) => {
        step = name;
        const offset = requests.length;
        await trigger();
        // The draft is editable before registration finishes and Save becomes available.
        const editable = name === "create" ? await timeUntil("main form fieldset input:enabled", "") : undefined;
        const ms = await timeUntil(selector, text);
        // Older roster views can show names before checking edits and custom
        // groups. Include the time to finish all initial reads separately.
        let settled = ms;
        if (name === "rosters" || name === "print") {
            let idleFrames = 0;
            while (idleFrames < 2 && settled < 45000) {
                settled = await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() =>
                    resolve(Math.round(performance.now() - window.workflowStart)))));
                idleFrames = inflight.size ? 0 : idleFrames + 1;
            }
            assert.equal(inflight.size, 0);
        }
        samples[name] = { ms, calls: requests.length - offset, editable, ...(settled !== ms ? { settled } : {}) };
        if (process.env.SCHEMA_QA_TRACE) {
            console.log(name, ms, requests.slice(offset));
            const timings = await page.evaluate(() => performance.getEntriesByType("resource")
                .filter(r => r.startTime >= window.workflowStart && new URL(r.name).pathname.startsWith("/api/"))
                .map(r => [new URL(r.name).pathname.split("/").pop(), Math.round(r.startTime - window.workflowStart), Math.round(r.duration)]));
            console.log("requests [route, start ms, duration ms]", timings);
        }
    };
    const link = name => page.getByRole("link", { name, exact: true });
    const home = ["button", "Cedar Pool"];
    const swimmer = "Synthetic Swimmer 3041 1";
    try {
        await page.goto(VITE_URL + "/sign-in");
        await page.getByPlaceholder("Email", { exact: true }).fill(supervisor.email);
        await page.getByPlaceholder("Password", { exact: true }).fill("Synthetic-test-only-42!");
        await measure("login", () => page.getByRole("button", { name: "Sign in", exact: true }).click(), ...home);
        await measure("reloadHome", () => page.reload(), ...home);
        const inspect = (file, action) => measure("inspect", () => page.locator('input[type=file]').first().setInputFiles({
            name: "timing.csv", mimeType: "text/csv", buffer: Buffer.from(file),
        }), "button", action);
        if (scenario === "targeted") {
            // A fresh browser has no private roster for this Home card. Start
            // the clock on file selection, after the missing-roster prompt.
            await page.getByRole("button", { name: /Cedar Pool.*Open session/i }).click();
            const picker = page.waitForEvent("filechooser");
            await page.getByRole("button", { name: "Upload session CSV", exact: true }).click();
            const file = await picker;
            const offset = requests.length;
            await measure("targeted", () => file.setFiles({
                name: "timing.csv", mimeType: "text/csv", buffer: Buffer.from(csv),
            }), "main", "Edit Session Details");
            const sent = requests.slice(offset);
            for (const path of ["POST /api/sessions/import-options", "POST " + base + "/enrolments"]) {
                assert.equal(sent.filter(request => request === path).length, 1, path);
            }
            // Manage Session reads the selected session after registration.
            const current = sent.filter(path => path.startsWith("GET /api/sessions/current/"));
            assert.deepEqual(current, ["GET /api/sessions/current/" + session.id]);
            assert.ok(!sent.some(request => request === "POST /api/sessions" || request.endsWith("/csv-schedule")));
        } else if (scenario === "create") {
            // Use a previously unseen facility and distinct course codes on each trial.
            const file = csv.replaceAll("Cedar Pool", "Willow " + trial + " Pool")
                .replace(/^\d+,/gm, code => (parseInt(code, 10) + trial * 100) + ",");
            await inspect(file, "Prepare new session");
            await measure("create", () => page.getByRole("button", { name: /Prepare new session .*Willow/i }).click(),
                "main button", "Create session and continue to schedule");
            const fields = page.locator("main").getByRole("textbox");
            assert.equal(await fields.count(), 5);
            for (const [i, teacher] of roster.entries()) await fields.nth(i).fill(teacher.display_name);
            await measure("saveNames", () => page.getByRole("button", { name: "Create session and continue to schedule" }).click(),
                "main button", "Save Schedule");
        } else {
            await inspect(csv, "Load existing session");
            await measure("import", () => page.getByRole("button", { name: /Load existing session/i }).click(), "main", "Edit Session Details");
            await measure("returnHome", () => link("Home").click(), ...home);
            await measure("reopen", () => page.getByRole("button", { name: /Cedar Pool.*Open session/i }).click(), "main", "Edit Session Details");
            await measure("print", () => link("Print").click(), '[role="status"]', "pages for the whole team");
            await measure("rosters", () => link("Rosters").click(), "main", swimmer);
            await measure("results", () => link("Attendance and Results").click(), '[data-component="results-class-card"]', swimmer);
            assert.equal(await page.locator('[data-component="results-class-card"]').count(), 20);
            const card = page.locator('[data-component="results-class-card"]').filter({ hasText: swimmer });
            const date = card.getByLabel("Lesson date for 3041");
            await date.selectOption("2040-01-07");
            const mark = card.getByLabel("Attendance for " + swimmer, { exact: true });
            const value = await mark.inputValue() === "present" ? "absent" : "present";
            await measure("attendance", () => mark.selectOption(value), '[data-component="results-class-card"]',
                value === "present" ? "Present 1" : "Absent 1");
            await measure("nextAttendance", () => mark.selectOption(value === "present" ? "absent" : "present"),
                '[data-component="results-class-card"]', value === "present" ? "Absent 1" : "Present 1");
        }
        assert.deepEqual(errors, []);
        console.log(JSON.stringify({ trial, samples }));
        results.push(samples);
    } catch (error) {
        console.error("Stopped at", step, new URL(page.url()).pathname, requests.slice(-9), errors);
        console.error(await page.getByRole("alert").allTextContents());
        console.error((await page.locator("main").first().innerText({ timeout: 1000 }).catch(() => "")).slice(0, 450));
        throw error;
    } finally {
        await ctx.close();
    }
}

try {
    for (let i = 0; i < trials; i++) await run(i + 1);
    const median = values => {
        const sorted = values.sort((a, b) => a - b), i = Math.floor(sorted.length / 2);
        return sorted.length % 2 ? sorted[i] : Math.round((sorted[i - 1] + sorted[i]) / 2);
    };
    const summary = Object.fromEntries(Object.keys(results[0]).map(key => [key, {
        ms: median(results.map(row => row[key].ms)), calls: median(results.map(row => row[key].calls)),
        ...(results[0][key].editable !== undefined ? { editable: median(results.map(row => row[key].editable)) } : {}),
        ...(results[0][key].settled ? { settled: median(results.map(row => row[key].settled)) } : {}),
    }]));
    console.log(JSON.stringify({ trials, scenario, apiDelayMs: Number(process.env.SCHEMA_QA_API_DELAY_MS || 0), median: summary }));
} finally {
    await browser.close();
}
