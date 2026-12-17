import { verifyWorkspacePassword } from "../verify-workspace-password.mjs";
// Disposable local environment only: scripts/instructor-qa.sh must be running.
import { chromium } from "playwright-core";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import assert from "node:assert/strict";
const base = "http://127.0.0.1:18082";
const output = resolve(process.argv[2] || "../docs/qa/cycle-2/screenshots");
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
    executablePath: "/usr/bin/chromium",
    headless: true,
});
const evidence = [];
// Responsive navigation: below the md breakpoint the sidebar/menu panel is hidden
// behind the "Open menu" button (Layout.tsx mobile header, InstructorWorkspace.component.tsx).
// On desktop the desktop "Collapse sidebar" control must be present and no menu button shown.
function isMobile(page) {
    return page.viewportSize().width < 768;
}
async function openMenuIfMobile(page) {
    if (!isMobile(page)) return;
    await page.getByRole("button", { name: "Open menu", exact: true }).click();
    await page.getByRole("button", { name: "Close menu", exact: true }).waitFor();
}
async function navLink(page, name) {
    await openMenuIfMobile(page);
    await page.getByRole("link", { name, exact: true }).click();
}
async function login(page, email) {
    await page.goto(base + "/sign-in");
    await page.getByPlaceholder("Email", { exact: true }).fill(email);
    await page.getByPlaceholder("Password", { exact: true }).fill(
        "Synthetic-test-only-42!",
    );
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL(base + "/");
    if (isMobile(page)) {
        assert.equal(
            await page.getByRole("button", { name: "Collapse sidebar", exact: true }).isVisible(),
            false,
        );
    }
    else {
        assert.equal(
            await page.getByRole("button", { name: "Open menu", exact: true }).isVisible(),
            false,
        );
        assert.equal(
            await page.getByRole("button", { name: "Collapse sidebar", exact: true }).isVisible(),
            true,
        );
    }
    await navLink(page, "Instructor View");
    await page.getByRole("heading", { name: "Home", exact: true }).waitFor();
}
try {
    for (
        const [name, viewport] of [["desktop", { width: 1440, height: 1000 }], [
            "mobile",
            { width: 390, height: 844 },
        ]]
    ) {
        const context = await browser.newContext({ viewport });
        const page = await context.newPage();
        await login(page, "instructor-a@example.invalid");
        await page.getByRole("button", { name: /Fall 2026/ }).first().waitFor();
        assert.equal(
            await page.getByRole("combobox", { name: "Session", exact: true })
                .count(),
            0,
        );
        assert.equal(
            await page.evaluate(() =>
                document.documentElement.scrollWidth <= innerWidth
            ),
            true,
        );
        await page.screenshot({
            path: resolve(output, `${name}-home.png`),
            fullPage: true,
        });
        await page.getByRole("button", { name: /Fall 2026/ }).first().click();
        await page.getByRole("link", { name: /Plan Swimmer 1/ }).waitFor();
        assert.equal(
            await page.getByText("Other instructor private class", {
                exact: true,
            })
                .count(),
            0,
        );
        await page.screenshot({
            path: resolve(output, `${name}-my-classes.png`),
            fullPage: true,
        });
        const firstClass = await page.getByRole("link", {
            name: /Plan Swimmer 1/,
        })
            .getAttribute("href");
        await navLink(page, "Home");
        await page.getByRole("button", { name: /Fall 2026/ }).nth(1).click();
        await page.getByRole("link", { name: /Plan Swimmer 1/ }).waitFor();
        const secondClass = await page.getByRole("link", {
            name: /Plan Swimmer 1/,
        })
            .getAttribute("href");
        assert.notEqual(firstClass, secondClass);
        await page.reload();
        await page.getByRole("link", { name: /Plan Swimmer 1/ }).waitFor();
        assert.equal(
            await page.evaluate(() =>
                new URLSearchParams(location.search).get("session")
            ),
            "20000000-0000-0000-0000-000000000005",
        );
        await navLink(page, "Home");
        await page.getByRole("button", { name: /Fall 2026/ }).first().click();
        await page.getByRole("link", { name: /Plan Swimmer 1/ }).click();
        await page.getByRole("button", { name: "Add activity", exact: true })
            .waitFor();
        const old = await page.getByLabel("Skill 1", { exact: true }).count();
        if (!old) {
            await page.getByRole("button", {
                name: "Add activity",
                exact: true,
            })
                .click();
        }
        if (
            await page.getByLabel("Curriculum level", { exact: true }).count()
        ) {
            await page.getByLabel("Curriculum level", { exact: true })
                .selectOption(
                    "Splash1",
                );
        }
        await page.route("**/plans/*", async route => {
            if (route.request().method() === "PUT") await route.abort();
            else await route.continue();
        });
        await page.getByLabel("Skill 1", { exact: true }).selectOption("Float on front 5 sec.");
        if (!await page.getByLabel("Activity / drill 1", { exact: true }).count()) {
            await page.getByLabel("Custom activity for row 1", { exact: true }).click();
        }
        const drill = `Practice supported floats with clear cues. ${name} ${Date.now()}`;
        await page.getByLabel("Activity / drill 1", { exact: true }).fill(drill);
        await page.getByRole("alert").filter({ hasText: "Your draft is retained" }).waitFor();
        assert.equal(await page.getByLabel("Activity / drill 1", { exact: true }).inputValue(), drill);
        page.once("dialog", d => d.dismiss());
        await navLink(page, "Attendance");
        assert.equal(await page.getByLabel("Activity / drill 1", { exact: true }).inputValue(), drill);
        await page.unroute("**/plans/*");
        await Promise.all([
            page.waitForResponse(r => r.url().includes('/plans/') && r.request().method() === 'PUT' && r.status() === 200),
            page.getByLabel("Activity / drill 1", { exact: true }).fill(drill + " Retry."),
        ]);
        await page.reload();
        await page.getByLabel("Skill 1", { exact: true }).waitFor();
        assert.equal(await page.getByLabel("Skill 1", {exact:true}).inputValue(), "Float on front 5 sec.");
        assert.equal(await page.getByLabel("Activity / drill 1", {exact:true}).inputValue(), drill + " Retry.");
        await page.screenshot({
            path: resolve(output, `${name}-saved-plan.png`),
            fullPage: true,
        });
        await page.getByLabel("Previous week", { exact: true }).click();
        await page.getByText(/No lesson plan saved for this week/).waitFor();
        assert.equal(
            await page.getByLabel("Skill 1", { exact: true }).count(),
            0,
        );
        await page.getByLabel("Next week", {exact:true}).click();
        await navLink(page, "Print");
        await page.getByRole("button", {name:"Print PDF",exact:true}).waitFor();
        await page.locator('iframe[title$="preview"]').first().waitFor();
        await page.screenshot({path:resolve(output,`${name}-print.png`),fullPage:true});
        await navLink(page, "Attendance");
        await openMenuIfMobile(page);
        await page.getByRole("button", { name: "Unlock workspace", exact: true }).click();
        await verifyWorkspacePassword(page);
        await page.getByRole("button", { name: "Lock workspace", exact: true }).waitFor();
        if (isMobile(page)) await page.getByRole("button", { name: "Close menu", exact: true }).click();
        await page.getByRole("heading", {name:"Attendance and results",exact:true}).waitFor();
        await openMenuIfMobile(page);
        await page.getByRole("button", { name: "Logout", exact: true }).click();
        await page.waitForURL(base + "/sign-in");
        await page.goto(base + "/instructor");
        await page.getByText("Sign in to Instructor View", { exact: true })
            .waitFor();
        const denied = await context.request.get(
            base + "/api/instructor/sessions",
        );
        assert.equal(denied.status(), 401);
        evidence.push({
            viewport: name,
            sameWeekdaySessionsDistinct: true,
            reloadPreservesSelection: true,
            saveFailurePreservesDraft: true,
            unsavedNavigationCancelled: true,
            saveReloadPersisted: true,
            untouchedWeekNull: true,
            guestApiStatus: denied.status(),
        });
        await context.close();
    }
    const unlinked = await browser.newContext({
        viewport: { width: 390, height: 844 },
    });
    const page = await unlinked.newPage();
    await login(page, "unlinked@example.invalid");
    await page.getByText(/No sessions are linked/).waitFor();
    await page.screenshot({
        path: resolve(output, "mobile-unlinked.png"),
        fullPage: true,
    });
    await unlinked.close();
    const other = await browser.newContext();
    const otherPage = await other.newPage();
    await login(otherPage, "instructor-b@example.invalid");
    await otherPage.getByRole("button", { name: /Fall 2026/ }).first().click();
    await otherPage.getByRole("link", {
        name: /Other instructor private class/,
    })
        .waitFor();
    assert.equal(
        await otherPage.getByRole("link", { name: /Plan Swimmer 1/ }).count(),
        0,
    );
    const response = await other.request.get(
        base +
            "/api/instructor/sessions/20000000-0000-0000-0000-000000000004/classes",
    );
    const classes = (await response.json()).classes;
    const a = await browser.newContext();
    const aPage = await a.newPage();
    await login(aPage, "instructor-a@example.invalid");
    const denied = await a.request.get(
        base +
            `/api/instructor/sessions/20000000-0000-0000-0000-000000000004/classes/${
                classes[0].id
            }/plans/2026-10-05`,
    );
    assert.equal(denied.status(), 403);
    await aPage.goto(
        base +
            `/api/instructor/sessions/20000000-0000-0000-0000-000000000004/classes/${
                classes[0].id
            }/plans/2026-10-05`,
    );
    await aPage.screenshot({
        path: resolve(output, "cross-account-denied.png"),
    });
    evidence.push({
        crossAccountPlanStatus: denied.status(),
        duplicateNamesIsolated: true,
        unlinkedEmpty: true,
    });
    await a.close();
    await other.close();
    await writeFile(
        resolve(output, "results.json"),
        JSON.stringify(evidence, null, 2),
    );
    console.log(JSON.stringify(evidence, null, 2));
} finally {
    await browser.close();
}
