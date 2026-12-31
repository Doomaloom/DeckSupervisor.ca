// Run via bash scripts/schema-qa.sh node frontend/scripts/schema-qa/test-instructor-rows.mjs
import assert from "node:assert/strict";
import { api, browserWrite, launchBrowser, seedSwimmingStaff, signInViaUi, signUp } from "./new-schema-qa.mjs";

const { supervisor } = await seedSwimmingStaff("rows");
const first = await signUp("alex.one@example.test", "Alex", "Chen");
const second = await signUp("alex.two@example.test", "Alex", "Chen");
await api(supervisor, "/api/profile", {
    method: "PUT", body: { first_name: "Sam", last_name: "Supervisor", instructor_search: true },
});

const browser = await launchBrowser();
try {
    const { page, assertClean } = await signInViaUi(browser, supervisor.email);
    const button = name => page.getByRole("button", { name });
    const [file] = await Promise.all([page.waitForEvent("filechooser"), button("Upload CSV").click()]);
    await file.setFiles({
        name: "rows.csv", mimeType: "text/csv", buffer: Buffer.from([
            "EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName,Booked",
            "SW101,Swimmer 1,Saturday,10:00 AM - 10:30 AM,From 2040-01-01 to 2040-03-31,Cedar Pool,Synthetic First,1",
        ].join("\n")),
    });
    await button(/Prepare new session .*Cedar Pool/i).click();
    await page.getByRole("textbox", { name: "Instructor 1" }).fill("Coach");
    const { session } = await browserWrite(page, "POST", "/api/sessions",
        () => button("Save for later").click());
    const current = () => api(supervisor, "/api/sessions/current/" + session.id);
    await page.getByText(/Progress saved/).waitFor();
    const field = page.getByRole("combobox", { name: "Instructor 1" });
    await field.fill("Alex");
    const matches = page.getByRole("option", { name: /^Alex Chen,/ });
    await matches.nth(1).waitFor();
    assert.equal(await matches.count(), 2);
    assert.ok(await page.getByRole("option", { name: "Alex Chen, al•••e@example.test" }).isVisible());
    assert.ok(await page.getByRole("option", { name: "Alex Chen, al•••o@example.test" }).isVisible());
    await field.press("ArrowDown");
    await field.press("Enter");
    await button(/Edit Alex Chen, al•••e/).waitFor();
    assert.ok((await current()).instructors.every(row => !row.account_id));
    await button("Save and continue").click();
    await page.getByText("Save Schedule", { exact: true }).first().waitFor();
    assert.equal((await current()).instructors[0].account_id, first.id);

    await page.getByRole("link", { name: "Go to Rosters", exact: true }).click();
    await page.getByRole("link", { name: "Manage Session", exact: true }).click();
    await button("Add instructor").click();
    const name = page.getByLabel("Instructor 2 name", { exact: true });
    const remove = button("Remove instructor 2");
    async function checkInlineRow(action) {
        for (const width of [390, 320]) {
            await page.setViewportSize({ width, height: 820 });
            const [input, account, del] = await Promise.all([name, action, remove].map(el => el.boundingBox()));
            assert.ok(input.width >= 80 && input.x + input.width < account.x);
            assert.ok(account.x + account.width < del.x && del.x + del.width <= width);
            assert.ok(Math.abs(input.y - account.y) <= 2 && account.y === del.y);
        }
    }
    await checkInlineRow(button(/^Link account for instructor 2$/));
    const longName = "Alexandria Rivera-Washington";
    await name.fill(longName);
    await name.press("ArrowUp");
    await name.press("Enter");
    await button(`Edit ${longName}, Name only`).click();
    await name.fill("Alex");
    await page.getByRole("option", { name: /Alex Chen, Cedar Pool · Swimmer 1/ }).waitFor();
    await page.getByRole("option", { name: /Alex Chen, al•••o/ }).click();
    await button("Save instructors").click();
    await page.getByText("Instructors saved.", { exact: true }).waitFor();
    assert.deepEqual((await current()).instructors.map(row => row.account_id), [first.id, second.id]);
    const unlink = button("Unlink account for instructor 2");
    await checkInlineRow(unlink);
    assert.ok(await remove.evaluate(el => el.classList.contains("bg-danger")));
    const icon = name.locator("..").locator("input + svg");
    assert.equal(await icon.getAttribute("aria-hidden"), "true");
    assert.equal(await icon.getAttribute("fill"), "none");
    assert.equal(await icon.evaluate(el => getComputedStyle(el).pointerEvents), "none");
    await unlink.click();
    await page.getByText("Instructor unlinked.", { exact: true }).waitFor();
    assert.equal(await icon.count(), 0);
    await checkInlineRow(button(/^Link account for instructor 2$/));
    assertClean();
    console.log("Instructor rows passed in Setup and Manage Session");
} finally {
    await browser.close();
}
