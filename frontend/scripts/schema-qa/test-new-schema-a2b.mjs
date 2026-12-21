// Run via `bash scripts/schema-qa.sh node frontend/scripts/schema-qa/test-new-schema-a2b.mjs`.
import assert from "node:assert/strict";
import {
    CEDAR_CENTRE_ID, SWIMMING_PROGRAM_ID, VITE_URL, api, browserWrite, createSwimmingSession,
    launchBrowser, linkSwimmingClasses, psql, queryAs, seedSwimmingStaff, signInViaUi, signUp,
} from "./new-schema-qa.mjs";

const { admin, programmer, supervisor, instructor } = await seedSwimmingStaff("a2b");
const substitute = await signUp("a2b-substitute@example.test", "Riley", "Substitute");
const replacement = await signUp("a2b-replacement@example.test", "Alex", "Replacement");

// Build one shift already in progress and another next week. Using a current shift
// exercises the Go and browser wall clocks alongside the database policies.
const minute = 60_000;
const shiftStart = Math.floor(Date.now() / minute) * minute - 10 * minute;
const shiftEnd = shiftStart + 60 * minute;
const timeZone = ["America/Toronto", "America/Vancouver", "UTC"].find((zone) =>
    localDate(shiftStart, zone) === localDate(shiftEnd, zone) &&
    timeZoneOffset(shiftStart, zone) === timeZoneOffset(shiftEnd, zone),
);
assert.ok(timeZone, "a non-transition centre time zone is required");
if (timeZone !== "America/Toronto") {
    psql(`update public.centres set time_zone = '${timeZone}' where id = '${CEDAR_CENTRE_ID}';`);
}
const today = localDate(shiftStart, timeZone);
const nextWeek = new Date(Date.parse(today) + 7 * 24 * 60 * minute).toISOString().slice(0, 10);
const startTime = localTime(shiftStart, timeZone);
const middleTime = localTime(shiftStart + 30 * minute, timeZone);
const endTime = localTime(shiftEnd, timeZone);
// Use the same season as the CSV's first lesson, even when testing near a term boundary.
const month = Number(today.slice(5, 7));
const season = month < 3 ? "Winter" : month < 6 ? "Spring" : month < 9 ? "Summer" : "Fall";
const session = await createSwimmingSession(supervisor, {
    season, year: Number(today.slice(0, 4)), weekday: new Date(today).getUTCDay() || 7,
    start_date: today, end_date: nextWeek, start_time: startTime, end_time: endTime,
});
await linkSwimmingClasses(supervisor, session, instructor, [
    { code: "COV101", start_time: startTime, end_time: middleTime },
    { code: "COV102", start_time: middleTime, end_time: endTime },
]);

const shiftPath = `/api/sessions/${session.id}/shifts`;
const classPath = `/api/instructor/sessions/${session.id}/classes`;
const coveragePage = `${VITE_URL}/coverage?session=${session.id}`;
const instructorCoveragePage = `${VITE_URL}/instructor/coverage`;
const historyPath = `/api/coverage/history?programId=${SWIMMING_PROGRAM_ID}&centreId=${CEDAR_CENTRE_ID}`;

function localDate(instant, timeZone) {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(instant);
}

function localTime(instant, timeZone) {
    return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(instant);
}

function timeZoneOffset(instant, timeZone) {
    return new Intl.DateTimeFormat("en", { timeZone, timeZoneName: "longOffset" })
        .formatToParts(instant).find((part) => part.type === "timeZoneName")?.value;
}

async function assertClasses(account, codes) {
    const { classes } = await api(account, classPath);
    assert.deepEqual(classes.map((row) => row.code), codes);
    assert.equal(queryAs(account, `select coalesce(string_agg(code, ',' order by code), '')
        from public.classes where session_id = '${session.id}'`), codes.join(","));
    return classes;
}

function dutyCard(page, duty) {
    return page.locator("div").filter({ has: page.getByText(`ID: ${duty.id}`, { exact: true }) })
        .filter({ has: page.getByLabel(`Substitute account ID for ${duty.id}`, { exact: true }) }).last();
}

async function offerFromManager(page, duty, account, replaces = null) {
    const card = dutyCard(page, duty);
    if (replaces) await card.getByRole("button", { name: "Offer replacement", exact: true }).click();
    await card.getByLabel(`Substitute account ID for ${duty.id}`, { exact: true }).fill(account.id);
    await card.getByRole("checkbox", { name: /COV101/ }).check();
    const { coverage } = await browserWrite(page, "POST", `/api/duties/${duty.id}/coverage`, () =>
        card.getByRole("button", { name: "Offer coverage", exact: true }).click());
    assert.equal(coverage.status, "pending");
    assert.equal(coverage.version, 1);
    assert.equal(coverage.replaces_id, replaces);
    return coverage;
}

async function acceptInBrowser(page, offer) {
    const incoming = page.getByRole("region", { name: "Incoming Offers" });
    await incoming.getByText(/COV101/).waitFor();
    assert.equal(await incoming.getByText(/COV102/).count(), 0);
    const { coverage } = await browserWrite(page, "POST", `/api/coverage/${offer.id}/accept`, () =>
        incoming.getByRole("button", { name: "Accept", exact: true }).click());
    assert.equal(coverage.version, 2);
    return coverage;
}

const browser = await launchBrowser();
try {
    const managerUi = await signInViaUi(browser, supervisor.email);
    const manager = managerUi.page;
    await manager.goto(coveragePage);
    const materialise = manager.getByRole("button", { name: "Materialise shifts", exact: true });
    await manager.getByPlaceholder("2026-06-01, 2026-06-08").fill(`${today}, ${nextWeek}`);
    assert.equal((await browserWrite(manager, "POST", shiftPath, () => materialise.click())).created, 2);
    await manager.getByText("Materialised 2 shift(s).", { exact: true }).waitFor();

    const schedule = await api(supervisor, shiftPath);
    assert.equal(schedule.shifts.length, 2);
    assert.equal(schedule.meetings.length, 4);
    const [currentShift, futureShift] = [...schedule.shifts].sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
    assert.equal(Date.parse(currentShift.starts_at), shiftStart);
    const currentDuty = schedule.duties.find((row) => row.shift_id === currentShift.id && row.role_code === "instructor");
    const futureDuty = schedule.duties.find((row) => row.shift_id === futureShift.id && row.role_code === "instructor");
    assert.ok(currentDuty?.can_offer && currentDuty.can_manage && futureDuty?.can_offer && futureDuty.can_manage);

    const upcoming = await offerFromManager(manager, futureDuty, substitute);
    assert.equal(queryAs(substitute, `select count(*) from public.coverage_meetings where request_id = '${upcoming.id}'`), "1");
    assert.equal(queryAs(replacement, `select count(*) from public.coverage_requests where id = '${upcoming.id}'`), "0");
    await api(replacement, `/api/coverage/${upcoming.id}/accept`, { method: "POST", body: { expected_version: 1 } }, 403);
    await assertClasses(substitute, []);

    const substituteUi = await signInViaUi(browser, substitute.email);
    const substitutePage = substituteUi.page;
    await substitutePage.goto(instructorCoveragePage);
    const upcomingAccepted = await acceptInBrowser(substitutePage, upcoming);
    assert.equal(Date.parse(upcomingAccepted.access_start), Date.parse(futureShift.starts_at) - 30 * minute);
    assert.equal(Date.parse(upcomingAccepted.access_end), Date.parse(futureShift.ends_at) + 30 * minute);
    await substitutePage.getByText(/Opens at/).waitFor();
    assert.equal(await substitutePage.getByRole("link", { name: "Open covered instructor work" }).count(), 0);
    await assertClasses(substitute, []);
    await api(substitute, `/api/coverage/${upcoming.id}/accept`, { method: "POST", body: { expected_version: 1 } }, 409);

    const current = await offerFromManager(manager, currentDuty, substitute);
    await substitutePage.reload();
    const currentAccepted = await acceptInBrowser(substitutePage, current);
    assert.equal(Date.parse(currentAccepted.access_start), Date.parse(currentAccepted.accepted_at));
    assert.equal(Date.parse(currentAccepted.access_end), shiftEnd + 30 * minute);
    const [covered] = await assertClasses(substitute, ["COV101"]);
    await substitutePage.getByText("In window", { exact: true }).waitFor();
    await substitutePage.getByRole("link", { name: "Open covered instructor work", exact: true }).click();
    await substitutePage.waitForURL(/\/instructor\/my-classes\?session=/);
    const weekday = new Intl.DateTimeFormat("en-CA", { timeZone, weekday: "long" }).format(shiftStart);
    const csv = [
        "EventID,ServiceName,Day,Time,Schedule,Booked,Name,Facility",
        `COV101,Swimmer 1,${weekday},${startTime} - ${middleTime},${today} to ${nextWeek},1,Synthetic A2B Swimmer,Cedar Pool`,
    ].join("\n");
    const [file] = await Promise.all([
        substitutePage.waitForEvent("filechooser"),
        substitutePage.getByRole("button", { name: "Upload CSV", exact: true }).click(),
    ]);
    const matched = await browserWrite(substitutePage, "POST", `/api/sessions/${session.id}/enrolments/match`, () =>
        file.setFiles({ name: "a2b.csv", mimeType: "text/csv", buffer: Buffer.from(csv) }));
    assert.deepEqual(matched.classes.map(row => row.class_id), [covered.id], "match only the covered class");
    await substitutePage.getByText("COV101", { exact: true }).waitFor();
    assert.equal(await substitutePage.getByText("COV102", { exact: true }).count(), 0);
    await assertClasses(instructor, ["COV101", "COV102"]);

    await api(substitute, `/api/coverage/${current.id}/cancel`, { method: "POST", body: { expected_version: 2 } }, 409);
    await api(admin, `/api/coverage/${current.id}/revoke`, { method: "POST", body: { expected_version: 2 } }, 403);
    await manager.getByRole("button", { name: "Reload", exact: true }).click();
    const next = await offerFromManager(manager, currentDuty, replacement, current.id);
    await assertClasses(substitute, ["COV101"]);
    await assertClasses(replacement, []);
    const { coverage: replacedBy } = await api(replacement, `/api/coverage/${next.id}/accept`, {
        method: "POST", body: { expected_version: 1 },
    });
    assert.equal(replacedBy.status, "accepted");
    assert.equal(queryAs(substitute, `select status from public.coverage_requests where id = '${current.id}'`), "replaced");
    await assertClasses(substitute, []);
    await assertClasses(replacement, ["COV101"]);
    // The stored class roster forces a key check on reload. Only its precise
    // denial is expected once the substitute has been replaced.
    substituteUi.assertClean();
    const release = `${VITE_URL}/api/workspace-keys/${covered.id}/release`;
    const afterReplacementErrors = [];
    substitutePage.on("pageerror", () => afterReplacementErrors.push("page error"));
    substitutePage.on("response", res => {
        if (res.status() >= 400) afterReplacementErrors.push([res.status(), res.request().method(), res.url()]);
    });
    substitutePage.on("console", message => {
        if (message.type() === "error" && !(message.location().url === release && message.text().includes("status of 403"))) {
            afterReplacementErrors.push("console error");
        }
    });
    const [denied] = await Promise.all([
        substitutePage.waitForResponse(res => res.url() === release && res.request().method() === "POST"),
        substitutePage.reload(),
    ]);
    assert.deepEqual(denied.request().postDataJSON(), { kind: "roster" });
    assert.equal(denied.status(), 403);
    await substitutePage.getByRole("link", { name: "Choose a session", exact: true }).waitFor();
    assert.equal(await substitutePage.getByText("COV101", { exact: true }).count(), 0);
    assert.equal(await substitutePage.getByText("Synthetic A2B Swimmer", { exact: true }).count(), 0);

    await browserWrite(manager, "POST", `/api/coverage/${upcoming.id}/revoke`, () =>
        dutyCard(manager, futureDuty).getByRole("button", { name: "Revoke / Intervene", exact: true }).click(), 204);
    assert.equal(queryAs(substitute, `select status from public.coverage_requests where id = '${upcoming.id}'`), "revoked");
    const { history } = await api(programmer, historyPath);
    assert.deepEqual(new Set(history.filter((row) => row.request_id === current.id).map((row) => row.event_action)),
        new Set(["offered", "accepted", "replaced"]));
    assert.deepEqual(new Set(history.filter((row) => row.request_id === upcoming.id).map((row) => row.event_action)),
        new Set(["offered", "accepted", "revoked"]));
    assert.deepEqual((await api(admin, historyPath)).history, []);

    const replacementUi = await signInViaUi(browser, replacement.email);
    const afterEnd = new Date(shiftEnd + 31 * minute);
    psql(`update app_private.clock_offset
        set offset_seconds = extract(epoch from ('${afterEnd.toISOString()}'::timestamptz - now()))::bigint where id = 1;`);
    await replacementUi.page.clock.setFixedTime(afterEnd);
    await replacementUi.page.goto(instructorCoveragePage);
    await replacementUi.page.getByText("No active or upcoming accepted coverage.", { exact: true }).waitFor();
    await assertClasses(replacement, []);
    assert.equal(await replacementUi.page.getByRole("link", { name: "Open covered instructor work" }).count(), 0);

    managerUi.assertClean();
    assert.deepEqual(afterReplacementErrors, [[403, "POST", release]]);
    replacementUi.assertClean();
    console.log(JSON.stringify({
        shiftMaterialisation: `Browser created two ${timeZone} shifts and four meetings`,
        coverageWindow: "Upcoming access denied, one meeting visible in window, then access disappears across UI, API and RLS",
        replacement: "Version conflict, cancellation cutoff, atomic replacement and manager revocation verified",
        audit: "Scoped history contains the expected actions and is empty for central admin",
    }, null, 2));
} finally {
    await browser.close();
}
