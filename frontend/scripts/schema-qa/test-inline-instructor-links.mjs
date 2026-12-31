// Run with bash scripts/schema-qa.sh node frontend/scripts/schema-qa/test-inline-instructor-links.mjs.
import assert from "node:assert/strict";
import { api, browserWrite, launchBrowser, seedSwimmingStaff, signInViaUi, signUp } from "./new-schema-qa.mjs";

const { supervisor, instructor } = await seedSwimmingStaff("inline");
const alex = await signUp("alex.one@example.test", "Alex", "Chen");
const otherAlex = await signUp("alex.two@example.test", "Alex", "Chen");
const path = "/api/accounts/instructor-matches";
const lookup = body => ({ method: "POST", body });
await api(alex, path, lookup({ email: instructor.email }), 403);
await api(supervisor, path, lookup({ names: ["Alex Chen"] }), 403);
const exact = await api(supervisor, path, lookup({ email: instructor.email }));
assert.equal(exact.accounts[0].id, instructor.id);
assert.ok(!JSON.stringify(exact).includes(instructor.email));

await api(supervisor, "/api/profile", {
    method: "PUT", body: { first_name: "Sam", last_name: "Supervisor", instructor_search: true },
});
const browser = await launchBrowser();
try {
    const { page, assertClean } = await signInViaUi(browser, supervisor.email);
    const button = name => page.getByRole("button", { name, exact: typeof name === "string" });
    const roster = [
        "EventID,ServiceName,Day,Time,Schedule,Booked,Name,Facility",
        ...[123456, 123457, 123458, 123459].map((code, i) => [
            code, "Swimmer 1", "Mo", i < 2 ? "09:00 - 09:30" : "09:30 - 10:00",
            "2033-09-05 to 2033-09-26", 1, "Test Swimmer " + i, "Cedar Pool",
        ].join(",")),
    ].join("\n");
    const [file] = await Promise.all([page.waitForEvent("filechooser"), button("Upload CSV").click()]);
    await file.setFiles({ name: "roster.csv", mimeType: "text/csv", buffer: Buffer.from(roster) });
    await button(/Prepare new session .*Cedar/).click();
    const writes = [];
    page.on("request", request => {
        if (request.method() === "POST" && new URL(request.url()).pathname === "/api/sessions") writes.push(request);
    });
    await page.getByLabel(/Schematic file/).setInputFiles({
        name: "pool.csv", mimeType: "text/csv",
        buffer: Buffer.from("Jordan Instructor,Alex Chen\nBlair,Alex\n123457,123456\n123458,123459"),
    });
    const choose = button("Choose account for Alex Chen");
    await choose.waitFor();
    assert.equal(await button(/^Unlink/).count(), 0);
    assert.equal(await page.getByRole("table", { name: "Instructor name sources" }).count(), 0);
    const linkJordan = button(/^Link in•••r/);
    await linkJordan.click();
    await page.setViewportSize({ width: 390, height: 845 });
    await choose.click();
    await button(/Link Alex Chen.*al•••e/).click();
    await button("Unlink Alex Chen").waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    // A corrected name must lose its link without disturbing the neighbouring column.
    await page.getByRole("textbox", { name: "Instructor 1" }).fill("Coach Jordan");
    assert.equal(await button(/^Unlink/).count(), 1);
    await button("Link account for Coach Jordan").click();
    await page.getByRole("textbox", { name: "Name or exact email" }).fill(instructor.email);
    await button(/^Link Jordan Instructor/).click();
    await button("Save for later").click();
    await button("Confirm and save for later").waitFor();
    await button("Keep reviewing").click();
    await button("Create session and continue to schedule").click();
    await button("Confirm and create session").waitFor();
    const confirmation = page.getByRole("dialog", { name: "Confirm instructor access" });
    assert.match(await confirmation.innerText(), /Coach Jordan[\s\S]+123457, 123458/);
    assert.match(await confirmation.innerText(), /Alex Chen[\s\S]+123456, 123459/);
    assert.equal(writes.length, 0);
    const { session } = await browserWrite(page, "POST", "/api/sessions", () => button("Confirm and create session").click());
    assert.equal(writes.length, 1);
    assert.ok(!writes[0].postData().includes(alex.id));
    await button("Save Schedule").first().waitFor();
    const { classes, instructors } = await api(supervisor, "/api/sessions/current/" + session.id);
    assert.deepEqual(instructors.map(row => ({
        name: row.display_name, account: row.account_id,
        codes: classes.filter(c => c.session_instructor_id === row.id).map(c => c.code).sort(),
    })), [
        { name: "Coach Jordan", account: instructor.id, codes: ["123457", "123458"] },
        { name: "Alex Chen", account: alex.id, codes: ["123456", "123459"] },
    ]);
    async function visibleClasses(account) {
        const { classes } = await api(account, "/api/instructor/sessions/" + session.id + "/classes");
        return classes.map(row => row.code).sort();
    }
    assert.deepEqual(await visibleClasses(instructor), ["123457", "123458"]);
    assert.deepEqual(await visibleClasses(alex), ["123456", "123459"]);
    assert.deepEqual(await visibleClasses(otherAlex), []);
    assertClean();
    await checkManualDraft();
    console.log("Passed pre-creation lookup permissions, inline choices, confirmation and saved class assignments.");
} finally {
    await browser.close();
}

async function checkManualDraft() {
    await api(supervisor, "/api/profile", {
        method: "PUT", body: { first_name: "Sam", last_name: "Supervisor", instructor_search: false },
    });
    const { page, assertClean } = await signInViaUi(browser, supervisor.email);
    const button = name => page.getByRole("button", { name, exact: typeof name === "string" });
    const [file] = await Promise.all([page.waitForEvent("filechooser"), button("Upload CSV").click()]);
    await file.setFiles({
        name: "manual.csv", mimeType: "text/csv", buffer: Buffer.from([
            "EventID,ServiceName,Day,Time,Schedule,Booked,Name,Facility",
            "765432,Swimmer 1,Sa,10:00 - 10:30,2040-01-07 to 2040-01-28,1,Test Swimmer,Cedar Pool",
        ].join("\n")),
    });
    await button(/Prepare new session .*Cedar/).click();
    await page.getByRole("textbox", { name: "Instructor 1" }).fill("Coach J");
    await button("Link account for Coach J").click();
    await page.getByRole("textbox", { name: "Exact email" }).fill(instructor.email);
    await button(/^Link Jordan Instructor/).click();
    await button("Save for later").click();
    await page.getByRole("dialog").getByText(/1 class · 765432/).waitFor();
    const { session } = await browserWrite(page, "POST", "/api/sessions", () => button("Confirm and save for later").click());
    await page.getByText(/Progress saved/).waitFor();
    await page.getByRole("heading", { name: "Add instructors" }).waitFor();
    const { classes, instructors } = await api(supervisor, "/api/sessions/current/" + session.id);
    assert.equal(instructors[0].display_name, "Coach J");
    assert.equal(instructors[0].account_id, instructor.id);
    assert.equal(classes[0].code, "765432");
    assert.equal(classes[0].session_instructor_id, instructors[0].id);
    assertClean();
}
