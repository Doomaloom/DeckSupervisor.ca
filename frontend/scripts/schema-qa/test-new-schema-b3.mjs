// Run via `bash scripts/schema-qa.sh node frontend/scripts/schema-qa/test-new-schema-b3.mjs`.
import assert from "node:assert/strict";
import {
    CEDAR_CENTRE_ID, SWIMMING_PROGRAM_ID, VITE_URL, api, browserWrite, chooseFixtureSession, createSwimmingSession,
    launchBrowser, linkSwimmingClasses, psql, queryAs, seedSwimmingStaff, signInViaUi,
} from "./new-schema-qa.mjs";

const MAPLE_CENTRE = "00000000-0000-0000-0000-000000006002";
const CEDAR_FAMILY = "00000000-0000-0000-0000-000000006003";
const { admin, programmer, programmerRoleId, supervisor, instructor, mapleProgrammer } =
    await seedSwimmingStaff("b3", MAPLE_CENTRE);
psql(`
    insert into public.families (id, name) values ('${CEDAR_FAMILY}', 'Cedar Recreation');
    insert into public.family_centres (family_id, centre_id) values ('${CEDAR_FAMILY}', '${CEDAR_CENTRE_ID}');
`);
await api(admin, "/api/admin/management-scopes", {
    method: "POST", body: { staff_role_id: programmerRoleId, family_id: CEDAR_FAMILY },
});
const times = { start_time: "10:00", end_time: "10:30" };
const session = await createSwimmingSession(supervisor, times);
const otherSession = await createSwimmingSession(supervisor, { ...times, season: "Spring", start_date: "2040-04-01", end_date: "2040-06-30" });
await linkSwimmingClasses(supervisor, session, instructor, [{ code: "NOTE101", ...times }]);
await linkSwimmingClasses(supervisor, otherSession, instructor, [{ code: "NOTE201", ...times }]);

const NOTES = "/api/session-notes";
const TEMPLATES = "/api/report-templates";
const SUBMISSIONS = "/api/report-submissions";
const notesPage = `${VITE_URL}/staff-notes`;
const noteText = "Check synthetic equipment inventory";
const otherNoteText = "Second session synthetic marker";
const title = "Synthetic Shift Summary";
const v2Label = "Next version field";
const savedText = "Synthetic equipment checked";
const amendedText = "Synthetic equipment recounted";
const printText = "<b>Synthetic final count</b>";
const unsavedText = "Unsaved synthetic change";

async function publishedTemplate(account, scope, templateTitle) {
    const { template } = await api(account, TEMPLATES, {
        method: "POST", body: { program_id: SWIMMING_PROGRAM_ID, ...scope, title: templateTitle },
    });
    const path = `${TEMPLATES}/${template.id}`;
    const draft = await api(account, `${path}/draft`);
    const { draft_revision: revision } = await api(account, `${path}/draft`, {
        method: "PUT", body: { expected_revision: draft.revision, fields: [{ id: "check", type: "text", label: "Equipment check" }] },
    });
    assert.equal((await api(account, `${path}/publish`, {
        method: "POST", body: { expected_revision: revision },
    })).version_no, 1);
    return template;
}

const familyTemplate = await publishedTemplate(programmer, { family_id: CEDAR_FAMILY }, "Family equipment log");
const foreignTemplate = await publishedTemplate(mapleProgrammer, { centre_id: MAPLE_CENTRE }, "Maple equipment log");
await api(supervisor, NOTES, { method: "POST", body: { session_id: otherSession.id, note_type: "general", body: otherNoteText } });

async function openNotes(browser, account) {
    const ui = await signInViaUi(browser, account.email);
    const role = account === programmer ? "Oversight" : account === supervisor ? "Supervisor" : "Instructor";
    await selectSession(ui.page, session.id, role);
    return ui;
}

function openReports(page) {
    return page.getByRole("button", { name: "Session Reports", exact: true }).click();
}

async function selectSession(page, id, role = "Supervisor") {
    if (new URL(page.url()).pathname !== "/") await page.goto(VITE_URL);
    const winter = id === session.id;
    await chooseFixtureSession(page, winter ? session : otherSession, role, winter ? "NOTE101" : "NOTE201");
    await page.goto(notesPage);
    if (role === "Instructor") {
        await page.getByRole("link", { name: "Choose a session on Home" }).waitFor();
        return;
    }
    await page.getByRole("heading", { name: "Notes & Reports", exact: true }).waitFor();
}

async function addField(builder, label, type = "text", columns = "") {
    await builder.getByLabel("Field Label", { exact: true }).fill(label);
    await builder.getByLabel(/^Field Type/).selectOption(type);
    if (columns) await builder.getByLabel("Columns (comma-separated)", { exact: true }).fill(columns);
    await builder.getByRole("button", { name: "Add Field", exact: true }).click();
}

async function publishInBrowser(page, builder, templateId, versionNo) {
    const path = `${TEMPLATES}/${templateId}`;
    await browserWrite(page, "PUT", `${path}/draft`, () => builder.getByRole("button", { name: "Save Draft", exact: true }).click());
    const published = await browserWrite(page, "POST", `${path}/publish`, () => builder.getByRole("button", { name: "Publish Version", exact: true }).click());
    assert.equal(published.version_no, versionNo);
    await builder.getByText(`Published version V${versionNo}.`, { exact: true }).waitFor();
}

async function assertStorageClean(page, values) {
    const storage = await page.evaluate(() => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]));
    for (const value of values) assert.ok(!storage.includes(value), `stored synthetic content: ${value}`);
}

const browser = await launchBrowser();
try {
    const supervisorUi = await openNotes(browser, supervisor);
    const supervisorPage = supervisorUi.page;
    await supervisorPage.getByLabel("Note Type", { exact: true }).selectOption("todo");
    const desktop = supervisorPage.viewportSize();
    const noteBody = supervisorPage.getByLabel("Note body", { exact: true });
    await supervisorPage.setViewportSize({ width: 390, height: 844 });
    await noteBody.fill(noteText);
    await supervisorPage.setViewportSize(desktop);
    assert.equal(await noteBody.inputValue(), noteText);
    const { note } = await browserWrite(supervisorPage, "POST", NOTES, () => supervisorPage.getByRole("button", { name: "Add Note", exact: true }).click());
    await supervisorPage.getByText(noteText, { exact: true }).waitFor();
    const todo = supervisorPage.getByRole("checkbox", { name: /Mark todo done/ });
    await browserWrite(supervisorPage, "PATCH", `${NOTES}/${note.id}`, () => todo.click());
    await todo.and(supervisorPage.locator(":checked")).waitFor();
    assert.equal(queryAs(supervisor, `select done from public.session_notes where id = '${note.id}'`), "t");
    for (const reader of [instructor, mapleProgrammer]) {
        assert.equal(queryAs(reader, `select count(*) from public.session_notes where id = '${note.id}'`), "0");
        assert.deepEqual((await api(reader, `${NOTES}?sessionId=${session.id}`)).notes, []);
    }
    await selectSession(supervisorPage, otherSession.id);
    await supervisorPage.getByText(otherNoteText, { exact: true }).waitFor();
    assert.equal(await supervisorPage.getByText(noteText, { exact: true }).count(), 0);
    await selectSession(supervisorPage, session.id);
    await supervisorPage.getByText(noteText, { exact: true }).waitFor();
    assert.equal(await supervisorPage.getByText(otherNoteText, { exact: true }).count(), 0);

    const programmerUi = await openNotes(browser, programmer);
    const programmerPage = programmerUi.page;
    await programmerPage.getByText(noteText, { exact: true }).waitFor();
    assert.equal(await programmerPage.getByRole("button", { name: "Add Note", exact: true }).count(), 0);
    await openReports(programmerPage);
    const builder = programmerPage.getByTestId("report-template-builder");
    await builder.getByLabel("New Template Title", { exact: true }).fill(title);
    await builder.getByLabel(/^Scope Level/).selectOption("centre");
    await builder.getByLabel(/^Centre/).selectOption(CEDAR_CENTRE_ID);
    const { template } = await browserWrite(programmerPage, "POST", TEMPLATES, () => builder.getByRole("button", { name: "Create Template", exact: true }).click());
    await addField(builder, "Equipment summary");
    await addField(builder, "Inventory", "table", "Item, Condition");
    await publishInBrowser(programmerPage, builder, template.id, 1);

    const sessionTemplatePath = `${TEMPLATES}?sessionId=${session.id}`;
    const offered = (await api(supervisor, sessionTemplatePath)).templates;
    assert.deepEqual(new Set(offered.map((row) => row.id)), new Set([familyTemplate.id, template.id]));
    assert.ok(offered.every((row) => row.versions.length === 1 && row.versions[0].version_no === 1));
    assert.ok(!offered.some((row) => row.id === foreignTemplate.id || row.draft));

    await supervisorPage.bringToFront();
    await openReports(supervisorPage);
    const templatePicker = supervisorPage.getByLabel("Report Template", { exact: true });
    await templatePicker.selectOption(template.id);
    assert.equal(await templatePicker.locator(`option[value="${foreignTemplate.id}"]`).count(), 0);
    const newForm = supervisorPage.locator("form").filter({ has: supervisorPage.getByRole("button", { name: "Submit Report", exact: true }) });
    await newForm.getByLabel("Equipment summary", { exact: true }).fill(savedText);
    await newForm.getByRole("button", { name: "Add Row", exact: true }).click();
    await newForm.getByLabel("Item", { exact: true }).fill("Lane marker");
    await newForm.getByLabel("Condition", { exact: true }).fill("Ready");
    const { submission } = await browserWrite(supervisorPage, "POST", SUBMISSIONS, () => newForm.getByRole("button", { name: "Submit Report", exact: true }).click());
    assert.equal(submission.version_no, 1);
    assert.equal(submission.revision, 1);
    const submissionPath = `${SUBMISSIONS}/${submission.id}`;
    const snapshotPath = `${SUBMISSIONS}?sessionId=${session.id}&id=${submission.id}`;
    const reportList = supervisorPage.getByRole("button", { name: `${title} · V1 (Rev 1)`, exact: true });
    await reportList.waitFor();

    await programmerPage.bringToFront();
    await addField(builder, v2Label);
    await publishInBrowser(programmerPage, builder, template.id, 2);
    await api(supervisor, SUBMISSIONS, { method: "POST", body: {
        session_id: session.id, template_id: template.id, expected_version_no: 1, answers: submission.answers,
    } }, 409);
    const exactVersion = await api(programmer, `${TEMPLATES}/${template.id}/versions/1`);
    assert.deepEqual(exactVersion.fields.map((field) => field.label), ["Equipment summary", "Inventory"]);

    await supervisorPage.bringToFront();
    await selectSession(supervisorPage, otherSession.id);
    await openReports(supervisorPage);
    await supervisorPage.getByText("No reports submitted for this session yet.", { exact: true }).waitFor();
    assert.equal(await reportList.count(), 0);
    assert.deepEqual((await api(supervisor, `${SUBMISSIONS}?sessionId=${otherSession.id}&id=${submission.id}`)).submissions, []);
    await selectSession(supervisorPage, session.id);
    await openReports(supervisorPage);
    await reportList.waitFor();
    await templatePicker.selectOption(template.id);
    await newForm.getByLabel(v2Label, { exact: true }).waitFor();
    const existingForm = supervisorPage.locator("form").filter({ has: supervisorPage.getByRole("button", { name: "Save Changes", exact: true }) });
    assert.equal(await existingForm.getByLabel(v2Label, { exact: true }).count(), 0);
    const historicalSummary = existingForm.getByLabel("Equipment summary", { exact: true });
    assert.equal(await historicalSummary.inputValue(), savedText);
    await historicalSummary.fill(amendedText);
    const { submission: amended } = await browserWrite(supervisorPage, "PATCH", submissionPath, () => existingForm.getByRole("button", { name: "Save Changes", exact: true }).click());
    assert.equal(amended.version_no, 1);
    assert.equal(amended.revision, 2);
    await supervisorPage.getByRole("button", { name: `${title} · V1 (Rev 2)`, exact: true }).waitFor();

    // Change the persisted revision after the UI has loaded it. The print action must fetch it again.
    await api(supervisor, submissionPath, { method: "PATCH", body: {
        expected_revision: 2, answers: { ...amended.answers, equipment_summary: printText },
    } });
    await api(supervisor, submissionPath, { method: "PATCH", body: { expected_revision: 2, answers: amended.answers } }, 409);
    await historicalSummary.fill(unsavedText);
    await supervisorPage.evaluate(() => {
        window.print = () => { window.qaPrintedMainPage = true; };
        const append = document.body.append;
        document.body.append = function (...nodes) {
            append.call(this, ...nodes);
            for (const node of nodes) {
                if (!(node instanceof HTMLIFrameElement) || node.title !== "Report print preview") continue;
                const printWindow = node.contentWindow;
                printWindow.print = () => {
                    const doc = printWindow.document;
                    window.qaPrintedReport = {
                        text: doc.body.textContent,
                        cells: [...doc.querySelectorAll("th, td")].map((cell) => cell.textContent),
                        elementCount: doc.querySelectorAll("b").length,
                    };
                    printWindow.dispatchEvent(new printWindow.Event("afterprint"));
                };
            }
        };
    });
    const [printResponse] = await Promise.all([
        supervisorPage.waitForResponse((res) => res.url() === `${VITE_URL}${snapshotPath}` && res.request().method() === "GET"),
        supervisorPage.getByRole("button", { name: "Print Report", exact: true }).click(),
    ]);
    assert.equal(printResponse.status(), 200);
    assert.match(printResponse.headers()["cache-control"], /no-store/);
    const { submissions: printedSnapshot } = await printResponse.json();
    assert.deepEqual(printedSnapshot.map((row) => [row.id, row.session_id, row.template_id, row.version_no, row.revision]),
        [[submission.id, session.id, template.id, 1, 3]]);
    await supervisorPage.waitForFunction(() => Boolean(window.qaPrintedReport));
    const printed = await supervisorPage.evaluate(() => ({ report: window.qaPrintedReport, mainPage: window.qaPrintedMainPage }));
    assert.equal(printed.mainPage, undefined);
    assert.equal(printed.report.elementCount, 0);
    assert.deepEqual(printed.report.cells, ["Item", "Condition", "Lane marker", "Ready"]);
    assert.ok(printed.report.text.includes(printText));
    assert.match(printed.report.text, /Version V1 · Revision 3/);
    for (const excluded of [amendedText, unsavedText, noteText, otherNoteText, v2Label]) {
        assert.ok(!printed.report.text.includes(excluded), `printed unexpected content: ${excluded}`);
    }
    assert.equal(await supervisorPage.locator('iframe[title="Report print preview"]').count(), 0);
    assert.equal(queryAs(supervisor, `select version_no || ':' || revision || ':' || (answers->>'equipment_summary') from public.report_submissions where id = '${submission.id}'`), `1:3:${printText}`);

    for (const denied of [instructor, mapleProgrammer]) {
        assert.deepEqual((await api(denied, snapshotPath)).submissions, []);
        assert.deepEqual((await api(denied, sessionTemplatePath)).templates, []);
        assert.equal(queryAs(denied, `select count(*) from public.report_submissions where id = '${submission.id}'`), "0");
    }
    const instructorUi = await openNotes(browser, instructor);
    assert.equal(await instructorUi.page.getByText(noteText, { exact: true }).count(), 0);
    assert.equal(await instructorUi.page.getByRole("button", { name: "Session Reports", exact: true }).count(), 0);
    assert.equal(await instructorUi.page.getByRole("button", { name: "Print Report", exact: true }).count(), 0);
    await assertStorageClean(supervisorPage, [noteText, title, savedText, amendedText, printText, unsavedText]);
    await assertStorageClean(programmerPage, [noteText, title, v2Label]);
    supervisorUi.assertClean();
    programmerUi.assertClean();
    instructorUi.assertClean();

    console.log(JSON.stringify({
        notes: "Browser added and completed a todo, with session and centre isolation verified through API and RLS",
        templates: "Browser drafted and published V1 and V2, with the session list limited to its centre and family",
        submissions: "Browser submitted and amended V1, stale writes returned 409, and unauthorized reads yielded no records",
        print: "Fresh V1 revision printed in a disposable iframe, including the table and excluding unsaved or unrelated content",
    }, null, 2));
} finally {
    await browser.close();
}
