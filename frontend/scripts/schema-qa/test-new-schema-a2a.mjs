// Disposable local environment only: run via `bash scripts/schema-qa.sh node frontend/scripts/schema-qa/test-new-schema-a2a.mjs`.
import assert from "node:assert/strict";
import {
    CAMPS_PROGRAM_ID, CEDAR_CENTRE_ID, SWIMMING_PROGRAM_ID, VITE_URL,
    browserWrite, chooseFixtureSession, launchBrowser, psql, setupStaffAndRole, signInViaUi, signUp,
} from "./new-schema-qa.mjs";

const summary = {};

// 1. Seed world fixtures and synthetic accounts.
const admin = await signUp("a2a-admin@example.test", "Ada", "Admin");
const swimProg = await signUp("a2a-swim-prog@example.test", "Pat", "SwimProg");
const campsProg = await signUp("a2a-camps-prog@example.test", "Casey", "CampsProg");
const supervisor = await signUp("a2a-supervisor@example.test", "Sam", "Supervisor");
const instructor = await signUp("a2a-instructor@example.test", "Jordan", "Instructor");
const teamMember = await signUp("a2a-teammember@example.test", "Taylor", "Member");

psql(`
select public.provision_central_admin('${admin.id}'::uuid, now() + interval '1 minute', 'A2a QA admin');
insert into public.centres (id, name) values ('${CEDAR_CENTRE_ID}'::uuid, 'Cedar Pool');
insert into public.programs (id, code, name) values ('${CAMPS_PROGRAM_ID}'::uuid, 'camps', 'Camps');
insert into public.program_roles (program_id, role_code) values ('${CAMPS_PROGRAM_ID}'::uuid, 'programmer');
`);

const { scopeId: swimScopeId } = await setupStaffAndRole(admin, "A2A-SWIM-FT", "Pat SwimProg", "full_time", swimProg.id, SWIMMING_PROGRAM_ID);
await setupStaffAndRole(admin, "A2A-CAMPS-FT", "Casey CampsProg", "full_time", campsProg.id, CAMPS_PROGRAM_ID);
const { staffId: supStaffId } = await setupStaffAndRole(admin, "A2A-SUP-PT", "Sam Supervisor", "part_time", supervisor.id, null);

assert.equal(
    (await swimProg.client.request("/api/appointments/supervisors", {
        method: "POST",
        body: { staff_id: supStaffId, program_id: SWIMMING_PROGRAM_ID, scope_id: swimScopeId, part_time_confirmed: true },
    })).status,
    200,
);

const teamRes = await swimProg.client.request("/api/teams", {
    method: "POST",
    body: { name: "Cedar Swim Team", program_id: SWIMMING_PROGRAM_ID, centre_ids: [CEDAR_CENTRE_ID] },
});
assert.equal(teamRes.status, 200, teamRes.raw);
const teamId = teamRes.json.team.id;

const memberInvite = await swimProg.client.request(`/api/teams/${teamId}/invites`, {
    method: "POST",
    body: { invitee_id: teamMember.id },
});
assert.equal(memberInvite.status, 200, memberInvite.raw);
assert.equal((await teamMember.client.request(`/api/team-invites/${memberInvite.json.invite.id}/accept`, { method: "POST" })).status, 204);

// Instructor has NO staff record and NO team membership.
assert.equal(
    (await instructor.client.request("/api/sessions", {
        method: "POST",
        body: {
            program_id: SWIMMING_PROGRAM_ID,
            centre_id: CEDAR_CENTRE_ID,
            season: "Winter",
            year: 2040,
            weekday: 6,
            start_date: "2040-01-01",
            end_date: "2040-03-31",
            start_time: "09:00",
            end_time: "12:00",
        },
    })).status,
    403,
);
const instMineEmpty = await instructor.client.request("/api/sessions/mine");
assert.equal(instMineEmpty.status, 200);
assert.deepEqual(instMineEmpty.json, { sessions: [], centres: [] });
assert.equal((await instructor.client.request("/api/sessions/current/00000000-0000-0000-0000-000000009999")).status, 404);

const browser = await launchBrowser();
let sessionId = "";
let firstClassId;
let revision;
const roster = [
    "EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName,Booked",
    "SW101,Swimmer 1,Saturday,10:00 AM - 10:30 AM,From 2040-01-01 to 2040-03-31,Cedar Pool,Synthetic First,1",
    "SW102,Swimmer 2,Saturday,10:00 AM - 10:30 AM,From 2040-01-01 to 2040-03-31,Cedar Pool,Synthetic Second,1",
];

async function loadRoster(page, button, firstClassOnly = false) {
    const [file] = await Promise.all([
        page.waitForEvent("filechooser"),
        page.getByRole("button", { name: button, exact: true }).click(),
    ]);
    const csv = firstClassOnly ? roster.slice(0, 2) : roster;
    await file.setFiles({ name: "synthetic.csv", mimeType: "text/csv", buffer: Buffer.from(csv.join("\n")) });
}

function countSessionLists(page) {
    let reads = 0;
    // Vite development runs React StrictMode, which aborts the first
    // effect on mount. Count completed reads in the actual editor.
    page.on("requestfinished", req => {
        if (new URL(req.url()).pathname === "/api/sessions/mine") reads++;
    });
    return () => reads;
}

try {
    // 2. Plain Instructor lands on `/` -> sees empty state and no supervisor create controls.
    {
        const { context, page, assertClean } = await signInViaUi(browser, instructor.email);
        await page.getByRole("heading", { name: "Home", exact: true }).waitFor();
        await page.getByText(/No active sessions yet\./).waitFor();
        await page.getByRole("link", { name: "Activity Library", exact: true }).waitFor();
        assert.equal(await page.getByRole("link", { name: "New Session" }).count(), 0);
        assert.equal(await page.getByRole("link", { name: /^Manage Sessions?$/ }).count(), 0);
        assert.equal(await page.getByRole("navigation", { name: "Supervisor navigation" }).count(), 0);
        assertClean();
        await context.close();
    }
    summary.plainInstructorDashboard = { emptyState: true, noSupervisorControls: true, postSessions403: true };

    // 3. Supervisor creates a session without a Team, imports a class, adds instructors and links Jordan by email.
    {
        const { context, page, assertClean } = await signInViaUi(browser, supervisor.email);
        await page.getByRole("heading", { name: "Home", exact: true }).waitFor();
        await page.getByText(/No active sessions yet\./).waitFor();
        const lists = countSessionLists(page);
        await page.getByRole("link", { name: "New Session", exact: true }).click();
        await page.waitForURL(/\/manage-sessions\?new=1/);
        await page.getByRole("heading", { name: "Create New Session", exact: true }).waitFor();
        assert.equal(lists(), 1, "the create form needs one session list for centre choices");

        const createForm = page.locator("form").filter({ hasText: "Create New Session" });
        await createForm.getByLabel("Centre").selectOption(CEDAR_CENTRE_ID);
        assert.equal(await createForm.getByLabel("Team (optional)").inputValue(), "");
        await createForm.getByLabel("Season").selectOption("Winter");
        await createForm.getByLabel("Year").fill("2040");
        await createForm.getByLabel("Weekday").selectOption("6");
        await createForm.getByLabel("Start date").fill("2040-01-01");
        await createForm.getByLabel("End date").fill("2040-03-31");
        await createForm.getByLabel("Start time").fill("09:00");
        await createForm.getByLabel("End time").fill("12:00");

        const [createResp] = await Promise.all([
            page.waitForResponse((r) => r.url().endsWith("/api/sessions") && r.request().method() === "POST"),
            createForm.getByRole("button", { name: "Create session", exact: true }).click(),
        ]);
        assert.equal(createResp.status(), 200);
        const createdBody = await createResp.json();
        sessionId = createdBody.session.id;
        assert.equal(createdBody.session.team_id, null);

        // A manual session starts with no private roster. Load SW101 on this
        // device, then use the editor to configure instructors.
        await page.getByRole("heading", { name: "Load this session’s roster" }).waitFor();
        const schedule = await browserWrite(page, "PUT", `/api/sessions/${sessionId}/csv-schedule`,
            () => loadRoster(page, "Upload CSV", true));
        assert.deepEqual(schedule.classes.map(cls => cls.code), ["SW101"]);
        firstClassId = schedule.classes[0].id;
        revision = schedule.revision;
        assert.ok(revision > createdBody.session.revision);
        await page.getByRole("heading", { name: "Edit Session Details", exact: true }).waitFor();
        await page.getByText(`Revision ${revision}`, { exact: true }).waitFor();

        // Replace the unnamed slot with two instructors, Jordan and Other.
        const instForm = page.locator("form").filter({ hasText: "Schedule Instructors" });
        await instForm.getByRole("button", { name: "Remove instructor" }).click();
        await instForm.getByRole("button", { name: "Add instructor" }).click();
        await instForm.getByRole("button", { name: "Add instructor" }).click();
        await instForm.getByLabel("Instructor 1 name").fill("Jordan");
        await instForm.getByLabel("Instructor 2 name").fill("Other");
        await instForm.getByRole("button", { name: "Save instructors" }).click();
        await page.getByText("Instructors saved.", { exact: true }).waitFor();
        revision++;
        await page.getByText(`Revision ${revision}`, { exact: true }).waitFor();

        assert.equal(await page.getByRole("heading", { name: "Classes", exact: true }).count(), 0);
        assert.equal(await page.getByRole("button", { name: /Add class|Save classes/ }).count(), 0);

        // Direct link Jordan to plain instructor by exact email lookup (NO Team, NO staff record).
        const linkSection = page.getByLabel("Direct Instructor Account Links");
        await linkSection.getByLabel("Account email for Jordan").fill(instructor.email);
        const jordanBox = linkSection.locator(".rounded-2xl").filter({ hasText: "Jordan" });
        await jordanBox.getByRole("button", { name: "Find account", exact: true }).click();
        await jordanBox.getByRole("button", { name: "Link instructor", exact: true }).click();
        await page.getByText("Instructor linked.", { exact: true }).waitFor();
        await jordanBox.getByText("Direct link active", { exact: true }).waitFor();

        // The shared Home now links to teaching tools without a workspace switcher.
        await page.getByRole("link", { name: "Switch session on Home", exact: true }).click();
        await page.waitForURL(`${VITE_URL}/`);
        await page.getByText("Responsible", { exact: true }).waitFor();
        await page.getByRole("link", { name: "Activity Library", exact: true }).click();
        await page.waitForURL(`${VITE_URL}/instructor/activity-library`);
        await page.getByRole("heading", { name: "Activity Library", exact: true }).waitFor();
        await page.getByRole("link", { name: "Home", exact: true }).click();
        await page.waitForURL(`${VITE_URL}/`);
        await page.getByRole("button", { name: /Winter 2040.*Supervisor.*Cedar Pool.*Responsible/ }).waitFor();

        assertClean();
        await context.close();
        // Seed two assignments for the instructor visibility checks.
        const current = await supervisor.client.request(`/api/sessions/current/${sessionId}`);
        assert.equal(current.status, 200, current.raw);
        const seeded = await supervisor.client.request(`/api/sessions/${sessionId}/classes`, {
            method: "PUT",
            body: {
                expected_revision: revision,
                classes: ["Jordan", "Other"].map((name, index) => ({
                    code: `SW10${index + 1}`, level: `Swimmer ${index + 1}`,
                    session_instructor_id: current.json.instructors.find(row => row.display_name === name).id,
                    start_time: "10:00", end_time: "10:30",
                })),
            },
        });
        assert.equal(seeded.status, 200, seeded.raw);
        revision = seeded.json.revision;
        summary.supervisorCreateLinkAndSwitch = { sessionWithoutTeam: true, linkedJordan: true, teachingToolsAndHome: true };
    }

    // 4. Plain Instructor sees SW101 (not SW102), declines a Team invite and keeps access.
    const instInvite = await swimProg.client.request(`/api/teams/${teamId}/invites`, {
        method: "POST",
        body: { invitee_id: instructor.id },
    });
    assert.equal(instInvite.status, 200, instInvite.raw);
    const instInviteId = instInvite.json.invite.id;

    {
        const { context, page, assertClean } = await signInViaUi(browser, instructor.email);
        await page.getByRole("heading", { name: "Home", exact: true }).waitFor();
        await page.getByText(/Saturday.*Winter 2040/).first().waitFor();
        await chooseFixtureSession(page, { id: sessionId, season: "Winter" }, "Instructor");
        const matched = await browserWrite(page, "POST", `/api/sessions/${sessionId}/enrolments/match`,
            () => loadRoster(page, "Upload CSV"));
        assert.deepEqual(matched.classes.map(cls => cls.class_id), [firstClassId], "only the linked class can be matched");
        assert.ok(matched.classes[0].enrolment_ids[0], "the instructor must match the registered swimmer");
        await page.getByText("SW101", { exact: true }).waitFor();
        assert.equal(await page.getByText("SW102", { exact: true }).count(), 0);

        // Decline Team invite on /account and confirm SW101 access survives (D21).
        await page.goto(`${VITE_URL}/account`);
        await page.getByText("Cedar Swim Team", { exact: true }).waitFor();
        await page.getByRole("button", { name: "Decline", exact: true }).click();
        await page.getByText("No pending invites.", { exact: true }).waitFor();

        await page.goto(`${VITE_URL}/instructor/my-classes?session=${sessionId}`);
        await page.getByText("SW101", { exact: true }).waitFor();
        assert.equal(await page.getByText("SW102", { exact: true }).count(), 0);

        assertClean();
        await context.close();
        summary.instructorDeclinedTeamKeepsDirectLink = true;
    }

    // Check R029/R031 retired (404), TeamSessions ignores select + grants zero to TeamMember,
    // Cedar Swimming Programmer sees Oversight, Cedar Camps Programmer gets 404/[] across API & DB.
    assert.equal((await swimProg.client.request(`/api/sessions/${sessionId}/instructor-assignments`)).status, 404);
    assert.equal((await swimProg.client.request(`/api/sessions/${sessionId}/linkable-profiles?q=a2a`)).status, 404);

    const teamMemberSess = await teamMember.client.request(`/api/teams/${teamId}/sessions?select=team_id,owner_account_id`);
    assert.equal(teamMemberSess.status, 200);
    assert.deepEqual(teamMemberSess.json.sessions, []);

    const progCurrent = await swimProg.client.request(`/api/sessions/current/${sessionId}`);
    assert.equal(progCurrent.status, 200);
    assert.equal(progCurrent.json.access.mode, "oversight");

    assert.equal((await campsProg.client.request(`/api/sessions/current/${sessionId}`)).status, 404);
    const campsMine = await campsProg.client.request("/api/sessions/mine");
    assert.equal(campsMine.status, 200);
    assert.deepEqual(campsMine.json, { sessions: [], centres: [] });
    const dbCampsVisible = psql(`
    begin;
    set local role authenticated;
    set local request.jwt.claims = '{"sub":"${campsProg.id}","role":"authenticated"}';
    select count(*) from public.sessions where id = '${sessionId}';
    commit;
    `);
    assert.equal(dbCampsVisible, "0");

    {
        const { context, page, assertClean } = await signInViaUi(browser, campsProg.email);
        await page.getByText(/No active sessions yet\./).waitFor();
        assert.equal(await page.getByRole("button", { name: /Cedar Pool/ }).count(), 0);
        assertClean();
        await context.close();
    }
    {
        const { context, page, assertClean } = await signInViaUi(browser, swimProg.email);
        await page.getByText("Oversight", { exact: true }).waitFor();
        const lists = countSessionLists(page);
        await chooseFixtureSession(page, progCurrent.json.session, "Oversight");
        await page.getByRole("heading", { name: "Edit Session Details", exact: true }).waitFor();
        assert.equal(lists(), 1, "oversight navigation and the editor should share one session list");
        assert.equal(await page.getByRole("link", { name: "Rosters", exact: true }).count(), 0);
        assert.equal(await page.getByRole("button", { name: "Upload CSV", exact: true }).count(), 0);
        assertClean();
        await context.close();
    }
    summary.crossScopeAndRetired = { oversightVisible: true, campsBlockedUiApiDb: true, retired404: true, teamMemberEmpty: true };

    // 5. Supervisor UI edits session, triggers 409 stale revision, unlinks Jordan, and archives session.
    {
        const { context, page, assertClean, expectNext409 } = await signInViaUi(browser, supervisor.email);
        await page.getByRole("button", { name: /Winter 2040.*Supervisor.*Cedar Pool.*Responsible/ }).click();
        const registration = await browserWrite(page, "POST", `/api/sessions/${sessionId}/enrolments`,
            () => loadRoster(page, "Upload session CSV"));
        assert.equal(registration.classes.length, 2);
        await page.getByRole("link", { name: "Go to Rosters", exact: true }).click();
        await page.getByText("Synthetic First", { exact: true }).waitFor();
        await page.getByRole("link", { name: "Manage Session", exact: true }).click();
        await page.getByRole("heading", { name: "Edit Session Details", exact: true }).waitFor();
        await page.getByText(`Revision ${revision}`, { exact: true }).waitFor();

        async function readAssignments() {
            const current = await supervisor.client.request(`/api/sessions/current/${sessionId}`);
            assert.equal(current.status, 200, current.raw);
            return new Map(current.json.classes.map(cls => [cls.code, [cls.id, cls.session_instructor_id]]));
        }
        const beforeSave = await readAssignments();
        assert.equal(beforeSave.size, 2);
        assert.equal(beforeSave.get("SW101")[0], firstClassId);
        for (const [classId, instructorId] of beforeSave.values()) assert.ok(classId && instructorId);

        const editForm = page.locator("form").filter({ hasText: "Edit Session Details" });
        await editForm.getByLabel("Season").selectOption("Spring");
        await editForm.getByRole("button", { name: "Save session", exact: true }).click();
        await page.getByText("Session saved.", { exact: true }).waitFor();
        revision++;
        await page.getByText(`Revision ${revision}`, { exact: true }).waitFor();
        assert.deepEqual(await readAssignments(), beforeSave, "saving a season must preserve class IDs and instructor assignments");
        await page.getByRole("link", { name: "Rosters", exact: true }).click();
        await page.getByText("Synthetic First", { exact: true }).waitFor();
        await page.getByRole("link", { name: "Manage Session", exact: true }).click();
        await page.getByText(`Revision ${revision}`, { exact: true }).waitFor();
        assert.equal(await editForm.getByLabel("Season").inputValue(), "Spring");

        // Bump revision behind the scenes via programmer API so the editor is stale.
        const bumpRes = await swimProg.client.request(`/api/sessions/${sessionId}`, {
            method: "PATCH",
            body: { season: "Summer", expected_revision: revision },
        });
        assert.equal(bumpRes.status, 200, bumpRes.raw);
        revision++;
        assert.equal(bumpRes.json.session.revision, revision);

        expectNext409();
        await editForm.getByLabel("Season").selectOption("Fall");
        await browserWrite(page, "PATCH", `/api/sessions/${sessionId}`,
            () => editForm.getByRole("button", { name: "Save session", exact: true }).click(), 409);
        await page.getByText(/Session was updated elsewhere\. Reload to get the latest revision\./).waitFor();
        await page.getByRole("button", { name: "Reload session", exact: true }).click();
        await page.getByText(`Revision ${revision}`, { exact: true }).waitFor();
        assert.equal(await editForm.getByLabel("Season").inputValue(), "Summer");

        // Unlink Jordan directly and verify DB, API, and Instructor UI immediately lose access.
        const linkSection = page.getByLabel("Direct Instructor Account Links");
        const jordanRow = linkSection.locator(".rounded-2xl").filter({ hasText: "Jordan" });
        await jordanRow.getByRole("button", { name: "Unlink", exact: true }).click();
        await page.getByText("Instructor unlinked.", { exact: true }).waitFor();

        const instClassesAfterUnlink = await instructor.client.request(`/api/instructor/sessions/${sessionId}/classes`);
        assert.equal(instClassesAfterUnlink.status, 200);
        assert.deepEqual(instClassesAfterUnlink.json.classes, []);
        const dbInstClassesAfterUnlink = psql(`
        begin;
        set local role authenticated;
        set local request.jwt.claims = '{"sub":"${instructor.id}","role":"authenticated"}';
        select count(*) from public.classes where session_id = '${sessionId}';
        commit;
        `);
        assert.equal(dbInstClassesAfterUnlink, "0");

        // Archive session and confirm it leaves active list and Dashboard.
        await browserWrite(page, "DELETE", `/api/sessions/${sessionId}`,
            () => page.getByRole("button", { name: "Archive session", exact: true }).click(), 204);
        await page.getByRole("heading", { name: "Edit Session Details", exact: true }).waitFor({ state: "hidden" });
        assert.equal(await page.getByLabel("Selected session").count(), 0);
        // Home can finish loading before the archived roster is checked.
        const [denied] = await Promise.all([
            page.waitForResponse(res => res.url() === `${VITE_URL}/api/workspace-keys/rosters` && res.request().method() === "POST"),
            page.goto(`${VITE_URL}/`),
        ]);
        assert.deepEqual(denied.request().postDataJSON(), { account_id: supervisor.id, work_ids: [sessionId] });
        assert.equal(denied.status(), 200);
        const { keys } = await denied.json();
        assert.deepEqual(keys.map(row => [row.work_id, row.key === null]), [[sessionId, true]]);
        await page.getByText(/No active sessions yet\./).waitFor();
        await page.getByRole("link", { name: "View past sessions" }).click();
        await page.getByRole("button", { name: /Summer 2040.*Supervisor.*Cedar Pool.*Archived/ }).waitFor();

        // Confirm no personal markers in storage.
        const storageDump = await page.evaluate(() => ({
            ls: Object.entries(localStorage),
            ss: Object.entries(sessionStorage),
        }));
        for (const marker of ["@example.test", "Synthetic First", "Synthetic Second"]) {
            assert.equal(JSON.stringify(storageDump).includes(marker), false);
        }

        assertClean();
        await context.close();
        summary.editStaleUnlinkArchive = { assignmentsAndRosterPreserved: true, stale409Handled: true, unlinkImmediateDbApi: true, archived: true };
    }

    // Instructor reloading deep link after unlink sees Choose a session and zero SW101 rows.
    {
        const { context, page, assertClean } = await signInViaUi(browser, instructor.email);
        await page.goto(`${VITE_URL}/instructor/my-classes?session=${sessionId}`);
        await page.getByRole("link", { name: "Choose a session", exact: true }).waitFor();
        assert.equal(await page.getByText("SW101", { exact: true }).count(), 0);
        assertClean();
        await context.close();
    }
    summary.instructorLostAccessOnReload = true;
} finally {
    await browser.close();
}

console.log(JSON.stringify(summary, null, 2));
