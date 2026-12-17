// Isolated visual/integration checks: real components, synthetic API and account.
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { createServer as createPortProbe } from "node:net";

const root = resolve(import.meta.dirname, "../..");
const output = resolve(process.argv[2] || "/tmp/activity-library-qa");
const catalog = JSON.parse(await readFile(resolve(root, "src/workflows/swimming/curriculum/activities.json"), "utf8"));
const fixture = "/__activity-library-fixture.tsx";
const session = {
    id: "qa-session",
    session_day: "Monday",
    session_season: "Fall",
    session_year: 2026,
    location: "QA pool",
    start_date: "2026-10-05",
    end_date: "2026-10-26",
    weeks: ["2026-10-05"],
};
const course = {
    id: "qa-class",
    session_id: session.id,
    assignment_id: "qa",
    instructor: "Synthetic Instructor",
    code: "QA",
    level: "Splash Private",
    start_time: "09:00:00",
    end_time: "09:30:00",
};
const port = await new Promise((resolvePort, reject) => {
    const probe = createPortProbe();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
        const selected = probe.address().port;
        probe.close(error => error ? reject(error) : resolvePort(selected));
    });
});
const server = await createServer({
    root,
    server: { host: "127.0.0.1", port, strictPort: true },
    appType: "custom",
    plugins: [{
        name: "activity-library-fixture",
        enforce: "pre",
        resolveId(id) {
            if (id === fixture) return fixture;
        },
        load(id) {
            if (
                id.endsWith("/src/app/providers/AuthContext.tsx")
            ) {
                return `export const useAuth=()=>({user:{id:'qa-only'},loading:false,workflowCapabilities:{instructor:true,supervisor:false},signOut:async()=>{}})`;
            }
            if (id.endsWith("/src/app/providers/PrivateWorkspaceContext.tsx")) {
                return `export const usePrivateWorkspace=()=>({prepareSignOut:()=>({pendingEditsRetained:0})})`;
            }
            if (id.endsWith("/src/lib/serverApi.ts")) {
                return `
      let plan=null;
      export const fetchInstructorSessions=async()=>({sessions:[${
                    JSON.stringify(session)
                }]});
      export const fetchInstructorClasses=async()=>({classes:[${
                    JSON.stringify(course)
                }]});
      export const fetchLessonPlan=async()=>({plan});
      export const fetchFreshLessonPlan=fetchLessonPlan;
      export const saveLessonPlan=async(_s,_c,week,rows,curriculum_level)=>{plan={week,rows:structuredClone(rows),curriculum_level};window.__savedPlan=plan;return {plan}};
    `;
            }
            if (id === fixture) {
                return `
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {Provider} from 'react-redux';
      import {createBrowserRouter,RouterProvider,Outlet} from 'react-router-dom';
      import InstructorLayout from '/src/features/instructor/InstructorLayout/InstructorLayout.component';
      import ActivityLibrary from '/src/features/instructor/ActivityLibrary/ActivityLibrary.component';
      import LessonPlans from '/src/features/instructor/LessonPlans/LessonPlans.component';
      import {readyStore} from '/src/test/readyStore';
      import '/src/styles/index.css';
      createRoot(document.getElementById('root')).render(<React.StrictMode><Provider store={readyStore()}><RouterProvider router={createBrowserRouter([
        {element:<InstructorLayout><Outlet/></InstructorLayout>,children:[
          {path:'/instructor/activity-library',element:<ActivityLibrary/>},
          {path:'/instructor/lesson-plans',element:<LessonPlans/>}
        ]}
      ])}/></Provider></React.StrictMode>);
    `;
            }
        },
        configureServer(vite) {
            return () =>
                vite.middlewares.use(async (request, response, next) => {
                    if (!request.url?.startsWith("/instructor/")) {
                        return next();
                    }
                    response.setHeader("Content-Type", "text/html");
                    response.end(
                        await vite.transformIndexHtml(
                            request.url,
                            `<html><head><meta name="viewport" content="width=device-width, initial-scale=1.0"></head><body><div id="root"></div><script type="module" src="${fixture}"></script></body></html>`,
                        ),
                    );
                });
        },
    }],
});
let browser;
try {
    await mkdir(output, { recursive: true });
    await server.listen();
    const base = `http://127.0.0.1:${server.httpServer.address().port}`;
    browser = await chromium.launch({
        executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
        headless: true,
        args: ["--no-sandbox"],
    });
    const evidence = [];
    for (const [name, viewport] of [["desktop", { width: 1440, height: 1000 }], ["mobile", { width: 390, height: 844 }]]) {
        const context = await browser.newContext({ viewport });
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        await page.goto(base + "/instructor/activity-library");
        await page.getByRole("heading", { name: "Activity Library", exact: true }).waitFor({ timeout: 8000 }).catch(async error => { throw new Error(`Activity Library did not load: ${errors.join("; ")}\n${(await page.locator("body").innerText()).slice(0, 1000)}`, { cause: error }); });
        const isMobile = name === "mobile";
        // On mobile the session label and the nav links live in the menu panel (InstructorWorkspace),
        // which is hidden until the "Open menu" button is pressed.
        const openMenu = async () => {
            if (!isMobile) return;
            await page.getByRole("button", { name: "Open menu", exact: true }).click();
            await page.getByRole("button", { name: "Close menu", exact: true }).waitFor();
        };
        const navigate = async label => {
            await openMenu();
            await page.getByRole("link", { name: label, exact: true }).click();
        };
        if (isMobile) {
            assert.equal(await page.getByText("No session selected", { exact: true }).isVisible(), false);
        }
        await openMenu();
        await page.getByText("No session selected", { exact: true }).waitFor();
        if (isMobile) {
            await page.getByRole("button", { name: "Close menu", exact: true }).click();
            await page.getByRole("button", { name: "Open menu", exact: true }).waitFor();
        }
        assert.equal(await page.getByRole("link", { name: "Choose a session" }).count(), 0);
        assert.equal(await page.getByRole("status").textContent(), `${catalog.length} activities`);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await page.screenshot({ path: resolve(output, `${name}-library.png`), fullPage: true });
        await page.getByRole("button", { name: "Workouts", exact: true }).click();
        await page.getByText("13-18 years: Interval workout 2", { exact: true }).click();
        await page.screenshot({ path: resolve(output, `${name}-workouts.png`), fullPage: true });
        await page.goto(base + "/instructor/lesson-plans?session=qa-session&class=qa-class");
        await page.getByText(/No lesson plan saved/).waitFor();
        await page.getByLabel("Curriculum level").selectOption("Splash1");
        await page.getByRole("button", { name: "Add activity", exact: true }).click();
        await page.getByLabel("Skill 1", { exact: true }).selectOption({ label: "Submerge & exhale ×5" });
        await page.getByRole("button", { name: "Custom activity for row 1" }).click();
        await page.getByLabel("Activity / drill 1", { exact: true }).fill("Existing draft");
        await page.getByLabel("Duration (minutes) 1", { exact: true }).fill("12");
        const trigger = page.getByRole("button", { name: "Browse library for row 1" });
        await trigger.click();
        let dialog = page.getByRole("dialog", { name: "Activity Library" });
        await dialog.waitFor();
        assert.equal(await dialog.evaluate(el => el.matches(":modal")), true);
        await page.keyboard.press("Shift+Tab");
        assert.equal(await dialog.evaluate(el => el.contains(document.activeElement)), true);
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "detached" });
        assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Browse library for row 1");
        assert.equal(await page.getByLabel("Activity / drill 1", { exact: true }).inputValue(), "Existing draft");
        await trigger.click();
        dialog = page.getByRole("dialog", { name: "Activity Library" });
        await dialog.getByRole("checkbox", { name: "Only activities for Submerge & exhale ×5" }).check();
        await dialog.getByRole("searchbox").fill("Five Little Ducks");
        await dialog.getByText("Five Little Ducks", { exact: true }).click();
        assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), true);
        await page.screenshot({ path: resolve(output, `${name}-picker.png`), fullPage: false });
        await dialog.getByRole("button", { name: "Use Five Little Ducks" }).click();
        await dialog.waitFor({ state: "detached" });
        assert.equal(await page.getByLabel("Activity / drill 1", { exact: true }).inputValue(), "Existing draft");
        await page.waitForFunction(() => window.__savedPlan?.rows[0]?.activities?.length === 2);
        assert.match(await page.evaluate(() => window.__savedPlan.rows[0].activities[1].text), /Five Little Ducks/);
        assert.equal(await page.getByLabel("Duration (minutes) 1", { exact: true }).inputValue(), "12");
        await navigate("Activity Library");
        await navigate("Lesson Plans");
        await page.getByLabel("Activity / drill 1", { exact: true }).waitFor();
        assert.equal(await page.getByLabel("Activity / drill 1", { exact: true }).inputValue(), "Existing draft");
        await page.getByLabel("Curriculum level").selectOption("SplashFitness");
        const workoutConfirm = "This skill has a set workout. Choosing it will remove the activities in this row. Continue?";
        const skillSelect = page.getByLabel("Skill 1", { exact: true });
        const activityEntries = page.getByRole("button", { name: /^Remove activity \d+ from row 1$/ });
        const activitiesBefore = await activityEntries.count();
        assert(activitiesBefore >= 2, "Row 1 should hold the draft and the library activity before the workout skill");
        const skillBefore = await skillSelect.inputValue();
        // Path 1: cancel the workout confirmation; the existing activities must stay.
        const choose = async accept => {
            const seen = [];
            const handler = prompt => {
                seen.push({ type: prompt.type(), message: prompt.message() });
                if (prompt.type() === "confirm" && prompt.message() === workoutConfirm) return accept ? prompt.accept() : prompt.dismiss();
                // Unexpected dialog: dismiss to unblock the page, then fail below.
                return prompt.dismiss();
            };
            page.on("dialog", handler);
            await skillSelect.selectOption({ label: "Workout 300m" });
            page.off("dialog", handler);
            assert.deepEqual(seen, [{ type: "confirm", message: workoutConfirm }]);
        };
        await choose(false);
        assert.equal(await skillSelect.inputValue(), skillBefore);
        assert.equal(await activityEntries.count(), activitiesBefore);
        assert.equal(await page.getByLabel("Activity / drill 1", { exact: true }).inputValue(), "Existing draft");
        assert.equal(await page.getByRole("button", { name: "Use custom workout for row 1" }).count(), 0);
        // Path 2: accept it; the activities are cleared and the custom workout step proceeds.
        await choose(true);
        assert.equal(await activityEntries.count(), 0);
        await page.getByRole("button", { name: "Use custom workout for row 1" }).click();
        const workoutDialog = page.getByRole("dialog", { name: "Workout builder" });
        await workoutDialog.waitFor();
        assert.equal(await workoutDialog.evaluate(el => el.matches(":modal")), true);
        for (const section of ["warm-up", "main set", "cool-down"]) {
            const picker = workoutDialog.getByLabel(`Choose ${section} preset`);
            const preset = await picker.locator("option").nth(1).getAttribute("value");
            assert(preset, `No ${section} component preset available`);
            await picker.selectOption(preset);
        }
        await workoutDialog.getByLabel("Main set 1 repetitions", { exact: true }).fill("3");
        await workoutDialog.getByLabel("Main set 1 timing", { exact: true }).selectOption("rest");
        await workoutDialog.getByLabel("Main set 1 timing seconds", { exact: true }).fill("15");
        await workoutDialog.getByLabel("Workout title").fill("Edited PDF workout");
        page.once("dialog", prompt => prompt.dismiss());
        await page.keyboard.press("Escape");
        assert.equal(await workoutDialog.count(), 1);
        assert.equal(await workoutDialog.evaluate(el => el.scrollWidth <= el.clientWidth), true);
        await page.screenshot({ path: resolve(output, `${name}-workout-builder.png`), fullPage: false });
        await workoutDialog.getByRole("button", { name: "Use workout", exact: true }).click();
        await workoutDialog.waitFor({ state: "detached" });
        await page.waitForFunction(() => window.__savedPlan?.rows[0]?.workout?.title === "Edited PDF workout");
        assert.match(await page.getByLabel("Workout summary 1", { exact: true }).textContent(), /rest 15 seconds/);
        await navigate("Activity Library");
        await navigate("Lesson Plans");
        await page.getByLabel("Workout summary 1", { exact: true }).waitFor();
        assert.match(await page.getByLabel("Workout summary 1", { exact: true }).textContent(), /Edited PDF workout/);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        assert.deepEqual(errors, []);
        evidence.push({ viewport: name, noSessionLibrary: true, modalFocusAndEscape: true, multipleActivitiesPreserved: true, autosaveAndReload: true, workoutConfirmCancelKeepsActivities: true, workoutConfirmAcceptClearsActivities: true, structuredWorkoutReloaded: true, noOverflow: true, browserErrors: errors });
        await context.close();
    }
    await writeFile(resolve(output, "results.json"), JSON.stringify(evidence, null, 2));
    console.log(JSON.stringify(evidence, null, 2));
} finally {
    await browser?.close();
    await server.close();
}
